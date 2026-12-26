/**
 * Kapcsolat a #CROSS TMS-sel („Teljes routeR” gomb a CROSS fuvarában).
 *
 * 1. A CROSS új ablakban megnyitja a tervezőt: /planner?cross=<base64url JSON>. A csomagban a fuvar
 *    megállói (a CROSS-azonosítóval: `ref`), a CROSS ablak eredete (`o`), egy egyszeri azonosító (`n`),
 *    a fuvar címe és a kamion rendszáma / Euro-osztálya.
 * 2. A tervező a megállókkal indul (minden szokásos funkció megy: húzható vonal, köztes pontok, jármű,
 *    No-Go zóna, feltételes átkelők).
 * 3. „Mentés a CROSS-ba”: a kiszámolt útvonal `window.opener.postMessage`-dzsel visszamegy, CSAK az
 *    engedélyezett CROSS-eredetre (targetOrigin), az egyszeri azonosítóval. A CROSS ellenőrzi a küldő
 *    eredetét, az ablakot és az azonosítót.
 *
 * Csak böngészőben fut. Nincs szerveroldali adatcsere, a routeR nem tárol semmit a CROSS-ból.
 */
import { cumulative, hoursAt, snapToRoute } from "./schedule";
import type { CargoKind, EuroClass, LngLat, RouteResult, Vehicle, Waypoint } from "./types";

/** Az engedélyezett CROSS-eredetek (a NEXT_PUBLIC_CROSS_ORIGINS vesszővel bővíthető). */
const CROSS_ORIGINS = ["https://cross-by-tesotter.vercel.app", ...(process.env.NEXT_PUBLIC_CROSS_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean)];

export function isCrossOrigin(o: string): boolean {
  if (CROSS_ORIGINS.includes(o)) return true;
  try {
    const u = new URL(o);
    return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1") && u.origin === o;
  } catch {
    return false;
  }
}

export interface CrossStop { ref: string; lat: number; lon: number; label: string; cargo?: CargoKind }
export interface CrossPayload {
  v: 1;
  /** egyszeri azonosító (a CROSS ezzel párosítja a választ) */
  n: string;
  /** a CROSS ablak eredete */
  o: string;
  /** a fuvar megnevezése (pl. „CR-8004 · Győr → Nürnberg”) */
  t?: string;
  /** a megállók sorrendben */
  w: CrossStop[];
  /** a kamion rendszáma (a routeR-flottában név szerint keresve) */
  plate?: string;
  euro?: EuroClass;
}

const fromB64url = (s: string) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0)));
};

/** A ?cross= csomag a címsorból (érvénytelen / nem engedélyezett eredetnél null). */
export function readCrossPayload(): CrossPayload | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("cross");
  if (!raw || raw.length > 12000) return null;
  try {
    const p = JSON.parse(fromB64url(raw)) as CrossPayload;
    if (p?.v !== 1 || typeof p.n !== "string" || p.n.length < 8 || p.n.length > 80 || typeof p.o !== "string" || !isCrossOrigin(p.o)) return null;
    if (!Array.isArray(p.w) || p.w.length < 2 || p.w.length > 14) return null;
    const ok = p.w.every((w) => w && typeof w.ref === "string" && Number.isFinite(w.lat) && Number.isFinite(w.lon) && Math.abs(w.lat) <= 90 && Math.abs(w.lon) <= 180);
    if (!ok) return null;
    return {
      v: 1, n: p.n, o: p.o,
      t: typeof p.t === "string" ? p.t.slice(0, 160) : undefined,
      w: p.w.map((w) => ({ ref: w.ref.slice(0, 80), lat: w.lat, lon: w.lon, label: String(w.label ?? "").slice(0, 200) || `${w.lat.toFixed(5)}, ${w.lon.toFixed(5)}`, ...(w.cargo && ["load", "unload", "both", "none"].includes(w.cargo) ? { cargo: w.cargo } : {}) })),
      plate: typeof p.plate === "string" ? p.plate.slice(0, 20) : undefined,
      euro: p.euro && ["euro6", "euro5", "euro4", "older"].includes(p.euro) ? p.euro : undefined,
    };
  } catch {
    return null;
  }
}

/** A csomag megállói a tervező útpontjaiként (a `ref` megmarad, ebből tudjuk, melyik a CROSS-megálló). */
export const crossWaypoints = (p: CrossPayload): Waypoint[] => p.w.map((w) => ({ lat: w.lat, lon: w.lon, label: w.label, ref: w.ref, ...(w.cargo ? { cargo: w.cargo } : {}) }));

/** A rendszám a flottában (a név szóköz / kötőjel nélkül, kisbetűvel egyezik). */
export const samePlate = (a: string, b: string) => a.replace(/[\s-]/g, "").toLowerCase() === b.replace(/[\s-]/g, "").toLowerCase();

/** A CROSS-nak visszaküldött útvonal (1. változat). */
export interface CrossRouteMessage {
  type: "tesotter-router/route";
  v: 1;
  n: string;
  /** a CROSS-megállók sorrendje, ahogy a routeR-ben maradtak */
  refs: string[];
  /** szakaszonként km és nyers vezetési idő (perc) a CROSS-megállók között */
  legs: { km: number; min: number }[];
  distanceKm: number;
  drivingMin: number;
  /** [lng, lat], egyszerűsítve */
  shape: LngLat[];
  /** a nem CROSS-megálló útpontok (húzott köztes pontok, a routeR-ben felvett megállók); `after`: hányadik CROSS-megálló után */
  via: { lat: number; lon: number; after: number; label?: string }[];
  countries: { cc: string; km: number; tollKm: number; tollEur: number }[];
  tollEur: number;
  /** országváltások a vonalon */
  crossings: { lat: number; lon: number; from: string; to: string }[];
  vehicle: Pick<Vehicle, "weight" | "height" | "length" | "axles" | "euro" | "hazmat">;
}

/** Vonal ritkítása legfeljebb ~max pontra (a végpontok maradnak). */
function thin(g: LngLat[], max = 1500): LngLat[] {
  if (g.length <= max) return g;
  const step = g.length / max;
  const out: LngLat[] = [];
  for (let i = 0; i < max; i++) out.push(g[Math.floor(i * step)]);
  out.push(g[g.length - 1]);
  return out.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]);
}

/** Pont a vonalon a megtett arány (0..1) szerint. */
function pointAt(g: LngLat[], cum: number[], f: number): LngLat {
  const total = cum[cum.length - 1] || 1;
  const d = Math.max(0, Math.min(1, f)) * total;
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const a = g[i - 1];
  const b = g[i] ?? a;
  const seg = cum[i] - cum[i - 1];
  const t = seg > 0 ? (d - cum[i - 1]) / seg : 0;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/**
 * Az üzenet a kiszámolt útvonalból. Hiba (szöveg), ha a CROSS-megállók közül valamelyik hiányzik,
 * vagy a sorrendjük megváltozott – a CROSS a megállók sorrendjét a fuvarban kezeli.
 */
export function buildCrossMessage(p: CrossPayload, route: RouteResult, wps: Waypoint[], vehicle: Vehicle): CrossRouteMessage | string {
  const refs = wps.map((w) => w.ref).filter((r): r is string => Boolean(r));
  const want = p.w.map((w) => w.ref);
  if (refs.length !== want.length || refs.some((r, i) => r !== want[i])) {
    return "A fuvar megállói megváltoztak (hiányzik, cserélődött vagy más sorrendben van egy CROSS-megálló). A routeR-ben csak köztes pontot adj hozzá, a megállók sorrendjét a CROSS-ban állítsd.";
  }
  for (const w of wps) {
    const o = w.ref ? p.w.find((x) => x.ref === w.ref) : undefined;
    if (o && Math.hypot((w.lat - o.lat) * 111, (w.lon - o.lon) * 111 * Math.cos((o.lat * Math.PI) / 180)) > 2) {
      return `A(z) „${o.label}” megálló helye elmozdult a routeR-ben. A megálló címét a CROSS-ban módosítsd; itt csak köztes pontot adj hozzá.`;
    }
  }
  const g = route.geometry;
  if (g.length < 2) return "Nincs kiszámolt útvonal.";
  const cum = cumulative(g);
  // a CROSS-megállók helye a vonalon (arány), monoton növekvő
  const fs: number[] = [];
  let last = 0;
  wps.forEach((w, i) => {
    if (!w.ref) return;
    const f = i === 0 ? 0 : i === wps.length - 1 ? 1 : snapToRoute(g, cum, [w.lon, w.lat]).f;
    last = Math.max(last, f);
    fs.push(last);
  });
  const total = route.distanceKm;
  const legs = fs.slice(1).map((f, i) => ({
    km: Math.round((f - fs[i]) * total),
    min: Math.max(0, Math.round((hoursAt(route, f) - hoursAt(route, fs[i])) * 60)),
  }));
  const via: CrossRouteMessage["via"] = [];
  let seen = -1;
  for (const w of wps) {
    if (w.ref) seen++;
    else if (!w.ferry) via.push({ lat: w.lat, lon: w.lon, after: Math.max(0, seen), ...(w.label ? { label: w.label.slice(0, 120) } : {}) });
  }
  const tollBy = new Map<string, number>();
  for (const t of route.tollBreakdown) tollBy.set(t.country, (tollBy.get(t.country) ?? 0) + t.total);
  const agg = new Map<string, { km: number; tollKm: number }>();
  for (const c of route.countries) {
    const a = agg.get(c.country) ?? { km: 0, tollKm: 0 };
    a.km += c.km;
    a.tollKm += c.tollKm;
    agg.set(c.country, a);
  }
  const countries = [...agg].map(([cc, a]) => ({ cc, km: Math.round(a.km), tollKm: Math.round(a.tollKm), tollEur: Math.round(tollBy.get(cc) ?? 0) }));
  const crossings: CrossRouteMessage["crossings"] = [];
  for (let i = 1; i < route.countries.length; i++) {
    const a = route.countries[i - 1];
    const b = route.countries[i];
    if (a.country === b.country) continue;
    const [lon, lat] = pointAt(g, cum, total > 0 ? b.startKm / total : 0);
    crossings.push({ lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, from: a.country, to: b.country });
  }
  return {
    type: "tesotter-router/route", v: 1, n: p.n, refs,
    legs, distanceKm: Math.round(total), drivingMin: Math.round(route.drivingMin),
    shape: thin(g), via, countries, tollEur: Math.round(route.tollTotalEur), crossings,
    vehicle: { weight: vehicle.weight, height: vehicle.height, length: vehicle.length, axles: vehicle.axles, euro: vehicle.euro, hazmat: vehicle.hazmat },
  };
}

/** Küldés a CROSS ablaknak (csak az engedélyezett eredetre). */
export function sendToCross(p: CrossPayload, msg: CrossRouteMessage): string | null {
  const target = window.opener as Window | null;
  if (!target || target.closed) return "A CROSS ablaka már nincs nyitva. Nyisd meg újra a fuvarból a „Teljes routeR” gombbal.";
  if (!isCrossOrigin(p.o)) return "Nem engedélyezett CROSS-cím.";
  target.postMessage(msg, p.o);
  return null;
}

/** A CROSS visszaigazolása (`tesotter-cross/saved` vagy `tesotter-cross/error`), csak a megnyitó ablakból és eredetről. */
export function onCrossReply(p: CrossPayload, cb: (r: { ok: boolean; text?: string }) => void): () => void {
  const h = (e: MessageEvent) => {
    if (e.origin !== p.o || e.source !== window.opener) return;
    const d = e.data as { type?: string; n?: string; text?: string } | null;
    if (!d || d.n !== p.n) return;
    if (d.type === "tesotter-cross/saved") cb({ ok: true, text: typeof d.text === "string" ? d.text.slice(0, 300) : undefined });
    else if (d.type === "tesotter-cross/error") cb({ ok: false, text: typeof d.text === "string" ? d.text.slice(0, 300) : undefined });
  };
  window.addEventListener("message", h);
  return () => window.removeEventListener("message", h);
}
