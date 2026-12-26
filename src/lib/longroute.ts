import type { LngLat, Waypoint } from "./types";
import { hav } from "./zones";
import { decodePolyline } from "./polyline";

/**
 * Hosszú fuvarok darabolása. A routing-szerver kérésenként legfeljebb 1500 km (a pontok közti
 * légvonal összege) hosszú útvonalat tervez, ezért a hosszabb fuvart ~1100 km-es darabokban kérjük le.
 * A vágópontokat egy könnyű autós nyomvonal mentén választjuk (így nem eshetnek tengerbe, hegyre),
 * és a szerver csak autópályára / gyorsútra illesztheti őket, menetiránnyal – így nincs kitérő.
 */
export const SERVER_LIMIT_KM = 1350;
const STEP_KM = 1300;
const OSRM = process.env.COARSE_ROUTER_URL ?? "https://router.project-osrm.org";

const ll = (w: Waypoint): LngLat => [w.lon, w.lat];
export const crowSum = (wps: Waypoint[]) => wps.slice(1).reduce((s, w, i) => s + hav(ll(wps[i]), ll(w)), 0);

function bearing(a: LngLat, b: LngLat): number {
  const r = Math.PI / 180;
  const y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r);
  const x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r);
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

/** durva autós nyomvonal a pontokon át (OSRM) – a hosszú fuvarok darabolásához és a kamionos tervezés iránytűjéhez */
export async function coarsePath(wps: Waypoint[], timeoutMs = 12000): Promise<LngLat[] | null> {
  const pts = wps.map((w) => `${w.lon.toFixed(5)},${w.lat.toFixed(5)}`).join(";");
  try {
    // polyline6: a GeoJSON-válasz ötöde – egy 3000 km-es útnál ~0,5 mp-cel gyorsabb
    const res = await fetch(`${OSRM}/route/v1/driving/${pts}?overview=full&geometries=polyline6&steps=false&continue_straight=true`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const j = (await res.json()) as { code: string; routes?: { geometry: string }[] };
    const g = j.code === "Ok" ? j.routes?.[0]?.geometry : undefined;
    const c = g ? decodePolyline(g) : undefined;
    return c && c.length > 1 ? c : null;
  } catch {
    return null;
  }
}

/** a nyomvonal megállótól megállóig vett szakaszai (az áthaladási pontok a szakaszon belül maradnak) */
export function pathLegs(path: LngLat[], wps: Waypoint[]): LngLat[][] | null {
  const at: number[] = [];
  let from = 0;
  for (const w of wps) {
    let best = from;
    let bd = Infinity;
    for (let i = from; i < path.length; i++) {
      const d = (path[i][0] - w.lon) ** 2 + (path[i][1] - w.lat) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    at.push(best);
    from = best;
  }
  const stops = wps.map((w, i) => ({ w, i })).filter(({ w, i }) => i === 0 || i === wps.length - 1 || !w.via);
  const legs = stops.slice(1).map((s, k) => path.slice(at[stops[k].i], at[s.i] + 1));
  return legs.every((l) => l.length > 1) ? legs : null;
}

export interface LongChunk {
  wps: Waypoint[];
  /** a darab megállótól megállóig vett szakaszai a durva autós nyomvonalon (iránytű a kamionos tervezéshez) */
  legs?: LngLat[][];
}

/** a pontsor darabokra bontva (a darabok határán a pont mindkét darabban szerepel) */
export async function chunkLong(wps: Waypoint[]): Promise<LongChunk[]> {
  if (wps.length < 2 || crowSum(wps) <= SERVER_LIMIT_KM) return [{ wps }];
  const path = await coarsePath(wps);
  if (!path) return [{ wps }];
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + hav(path[i - 1], path[i]));
  // a felhasználói pontok helye a nyomvonalon (előre haladva)
  const idx: number[] = [];
  let from = 0;
  for (const w of wps) {
    let best = from;
    let bd = Infinity;
    for (let i = from; i < path.length; i++) {
      const d = (path[i][0] - w.lon) ** 2 + (path[i][1] - w.lat) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    idx.push(best);
    from = best;
  }
  /** a pontok helye (index) a nyomvonalon – a vágópontoké is */
  const at = new Map<Waypoint, number>(wps.map((w, k) => [w, idx[k]]));
  const cutAt = (km: number): Waypoint => {
    let i = cum.findIndex((c) => c >= km);
    if (i < 1) i = 1;
    if (i >= path.length - 1) i = path.length - 2;
    const p: Waypoint = { lat: path[i][1], lon: path[i][0], label: "", split: bearing(path[i], path[i + 1]) };
    at.set(p, i);
    return p;
  };
  const chunks: Waypoint[][] = [];
  let cur: Waypoint[] = [wps[0]];
  let startKm = 0;
  let lastBreak = 0; // a darab utolsó nem-via pontja (ott is vághatunk)
  for (let k = 1; k < wps.length; k++) {
    const here = cum[idx[k]];
    if (here - startKm > STEP_KM && lastBreak > 0 && cur.length > 1 && !wps[lastBreak].via && cum[idx[lastBreak]] > startKm) {
      // inkább a felhasználó saját megállójánál vágunk
      const keep = cur.indexOf(wps[lastBreak]);
      if (keep > 0) {
        chunks.push(cur.slice(0, keep + 1));
        cur = cur.slice(keep);
        startKm = cum[idx[lastBreak]];
      }
    }
    while (here - startKm > STEP_KM) {
      const p = cutAt(startKm + STEP_KM);
      cur.push(p);
      chunks.push(cur);
      cur = [p];
      startKm += STEP_KM;
    }
    cur.push(wps[k]);
    if (!wps[k].via) lastBreak = k;
  }
  if (cur.length > 1) chunks.push(cur);
  return chunks.map((c) => {
    const stops = c.filter((w, i) => i === 0 || i === c.length - 1 || !w.via);
    const legs = stops.slice(1).map((w, i) => path.slice(at.get(stops[i])!, at.get(w)! + 1));
    return { wps: c, legs: legs.every((l) => l.length > 1) ? legs : undefined };
  });
}
