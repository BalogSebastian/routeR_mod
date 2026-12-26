import { inCity, warnedCityZones } from "./cityzones";
import { locateEdges, type LocatedEdge } from "./valhalla";
import { MAP_GAPS } from "./mapgaps";
import type { LngLat, RouteAlert, RouteOptions, Vehicle } from "./types";

/**
 * Engedélyköteles / korlátozott szakaszok az útvonal mentén. Az útvonalat mindig megtervezzük,
 * de jelezzük, ahol a kamion csak engedéllyel, célforgalomban vagy egyáltalán nem mehet:
 *  1. városi teherforgalmi övezetek (beépített katalógus – cityzones.ts),
 *  2. a routing-szerver élszintű adatai: csak célforgalom, súly- / magasság- / szélesség- /
 *     hossz- / tengelyterhelés-korlát, veszélyes áru tilalom,
 *  3. sűrűn beépített városi szakaszok (ahol a helyi szabály nincs a térképadatban).
 */
export interface ScanEdge {
  km: number;
  ferry?: boolean;
  roadClass?: string;
  use?: string;
  names?: string[];
  wayId?: number;
  density?: number;
  /** az él indexei a teljes geometriában */
  i0: number;
  i1: number;
}

const NEAR_STOP_KM = 8;
const MAX_NEAR = 140;
const MAX_FAR = 60;
/** egy kérésben ennyi pont: a nyilvános szerver másodpercenként egy kérést enged, ezért egy nagy kérés a gyors */
const BATCH = Number(process.env.LOCATE_BATCH) || 200;

const num = (n: number) => n.toLocaleString("hu-HU", { maximumFractionDigits: 1 });
const kmTxt = (km: number) => (km < 1 ? `${Math.max(50, Math.round((km * 1000) / 50) * 50)} m` : `${num(km)} km`);

function streetOf(names?: string[]): string {
  if (!names?.length) return "";
  return names.find((n) => !/^[A-Z]{0,2} ?\d{1,5}[a-z]?$/.test(n)) ?? names[0];
}

function thinEvenly<T>(xs: T[], max: number): T[] {
  if (xs.length <= max) return xs;
  const step = xs.length / max;
  return Array.from({ length: max }, (_, i) => xs[Math.floor(i * step)]);
}

interface Flag { key: string; kind: RouteAlert["kind"]; severity: RouteAlert["severity"]; title: string; text: string }

/** egy él korlátozásai közül azok, amelyek erre a járműre vonatkoznak */
function flagsFor(e: LocatedEdge, v: Vehicle): Flag[] {
  const out: Flag[] = [];
  if (!e.truck) {
    out.push({ key: "noaccess", kind: "noaccess", severity: "danger", title: "Teherautóval tilos behajtani", text: "A térképadat szerint ezen a szakaszon tehergépjármű nem közlekedhet." });
  }
  let destination = e.destOnlyHgv || e.destOnly;
  for (const r of e.restrictions) {
    const val = r.value;
    const exc = r.exceptDestination ? " (kivéve célforgalom)" : "";
    const add = (kind: RouteAlert["kind"], over: boolean, title: string, text: string) => {
      if (!over) return;
      out.push({ key: `${kind}:${val}:${r.exceptDestination}`, kind, severity: r.exceptDestination ? "warn" : "danger", title: `${title}${exc}`, text });
    };
    if (val === undefined && r.type !== "hazmat") { if (/destination/.test(r.type)) destination = true; continue; }
    switch (r.type) {
      case "max_weight": add("weight", v.weight > val!, `Súlykorlátozás ${num(val!)} t`, `A jármű össztömege ${num(v.weight)} t.`); break;
      case "max_axle_load": add("axle", v.axleLoad > val!, `Tengelyterhelés-korlát ${num(val!)} t`, `A jármű tengelyterhelése ${num(v.axleLoad)} t.`); break;
      case "max_height": add("height", v.height > val!, `Magasságkorlátozás ${num(val!)} m`, `A jármű magassága ${num(v.height)} m.`); break;
      case "max_width": add("width", v.width > val!, `Szélességkorlátozás ${num(val!)} m`, `A jármű szélessége ${num(v.width)} m.`); break;
      case "max_length": add("length", v.length > val!, `Hosszkorlátozás ${num(val!)} m`, `A jármű hossza ${num(v.length)} m.`); break;
      case "hazmat": add("hazmat", v.hazmat, "Veszélyes áruval tilos", "A szakaszon ADR-szállítmány nem közlekedhet."); break;
      default: if (/destination/.test(r.type)) destination = true;
    }
  }
  if (destination) {
    out.push({
      key: "destination", kind: "destination", severity: "warn",
      title: "Csak célforgalom",
      text: "Teherautóval átmenő forgalomban tilos: csak akkor hajts be, ha itt van a fel- / lerakás. Lehet, hogy behajtási engedély kell.",
    });
  }
  return out;
}

/** a routing-szerver élszintű korlátozásai a megállók környékén (teljes) és az út többi részén (mintavétel) */
async function scanEdges(edges: ScanEdge[], coords: LngLat[], startKm: number[], fAt: (i: number) => number, stopKm: number[], v: Vehicle, o: RouteOptions): Promise<RouteAlert[]> {
  type Sample = { ei: number; wayId: number; p: LngLat; near: boolean };
  const seen = new Set<number>();
  const near: Sample[] = [];
  const far: Sample[] = [];
  edges.forEach((e, ei) => {
    if (e.ferry || !e.wayId || e.roadClass === "motorway" || seen.has(e.wayId)) return;
    seen.add(e.wayId);
    const mid = coords[Math.floor((e.i0 + e.i1) / 2)];
    if (!mid) return;
    // ismert térképhiba (tévesen kamion-tiltott szakasz, amit a tervező áthidal): ott nem figyelmeztetünk
    if (MAP_GAPS.some((g) => Math.abs(g.at[0] - mid[0]) < 0.04 && Math.abs(g.at[1] - mid[1]) < 0.03)) return;
    const isNear = stopKm.some((k) => Math.abs(k - startKm[ei]) <= NEAR_STOP_KM);
    (isNear ? near : far).push({ ei, wayId: e.wayId, p: mid, near: isNear });
  });
  const samples = [...thinEvenly(near, MAX_NEAR), ...thinEvenly(far, MAX_FAR)].sort((a, b) => a.ei - b.ei);
  if (!samples.length) return [];

  const batches: Sample[][] = [];
  for (let i = 0; i < samples.length; i += BATCH) batches.push(samples.slice(i, i + BATCH));
  const located = await Promise.all(batches.map((b) => locateEdges(b.map((s) => s.p), v, o).catch(() => b.map(() => [] as LocatedEdge[]))));

  // az út-azonosítónkénti km (egy út több élből áll)
  const kmByWay = new Map<number, number>();
  for (const e of edges) if (e.wayId) kmByWay.set(e.wayId, (kmByWay.get(e.wayId) ?? 0) + e.km);

  interface Run { flag: Flag; ei: number; lastKm: number; km: number; street: string }
  const runs: Run[] = [];
  const open = new Map<string, Run>();
  batches.forEach((b, bi) => b.forEach((s, si) => {
    const hits = (located[bi]?.[si] ?? []).filter((e) => e.wayId === s.wayId);
    if (!hits.length) return;
    const flags = new Map<string, Flag>();
    for (const h of hits) for (const f of flagsFor(h, v)) flags.set(f.key, f);
    const at = startKm[s.ei];
    for (const f of flags.values()) {
      const cur = open.get(f.key);
      const len = kmByWay.get(s.wayId) ?? edges[s.ei].km;
      // az egymást követő (legfeljebb 1,5 km hézaggal) azonos korlátozások egy szakaszt adnak
      if (cur && at - cur.lastKm <= 1.5) { cur.km += len; cur.lastKm = at + len; continue; }
      const run: Run = { flag: f, ei: s.ei, lastKm: at + len, km: len, street: streetOf(edges[s.ei].names) };
      open.set(f.key, run);
      runs.push(run);
    }
  }));

  return runs
    // a rövid „csak célforgalom” szervizút (pl. a hegyeshalmi kamionsáv, benzinkút) nem figyelmeztetés
    .filter((r) => !(r.flag.kind === "destination" && (r.km < 0.25 || edges[r.ei].roadClass === "service_other")))
    .map((r) => {
      const e = edges[r.ei];
      const p = coords[Math.floor((e.i0 + e.i1) / 2)];
      return {
        kind: r.flag.kind, severity: r.flag.severity,
        title: `${r.flag.title}${r.street ? ` – ${r.street}` : ""}`,
        text: `${r.flag.text} Érintett szakasz: kb. ${kmTxt(r.km)}.`,
        lat: p[1], lon: p[0], f: fAt(e.i0), km: r.km,
      } satisfies RouteAlert;
    });
}

/** a beépített városi teherforgalmi övezetek érintett km-ei */
function cityAlerts(edges: ScanEdge[], coords: LngLat[], fAt: (i: number) => number, stops: { p: LngLat; label: string }[], v: Vehicle): { alerts: RouteAlert[]; covered: (ei: number) => boolean } {
  const zones = warnedCityZones(v);
  const alerts: RouteAlert[] = [];
  const inZone: boolean[] = edges.map(() => false);
  for (const z of zones) {
    let km = 0;
    let first = -1;
    edges.forEach((e, ei) => {
      if (e.ferry) return;
      const mid = coords[Math.floor((e.i0 + e.i1) / 2)];
      if (!mid || !inCity(z, mid)) return;
      inZone[ei] = true;
      km += e.km;
      if (first < 0) first = ei;
    });
    if (km < 0.3 || first < 0) continue;
    const here = stops.filter((s) => inCity(z, s.p));
    const p = coords[edges[first].i0];
    const heavy = v.weight > z.minWeight;
    alerts.push(here.length
      ? {
        kind: "city", severity: heavy ? "warn" : "info",
        title: `${z.city}: teherforgalmi övezet – ${kmTxt(km)} engedélyköteles lehet`,
        text: `${z.rule} A megálló (${here.map((s) => s.label).join(", ")}) az övezetben van: az útvonal a legközelebbi kivezetésen megy ki / be, hogy a városi szakasz a lehető legrövidebb legyen. ${z.permit}`,
        lat: p[1], lon: p[0], f: fAt(edges[first].i0), km,
      }
      : {
        kind: "city", severity: heavy ? "danger" : "info",
        title: `${z.city}: átmenő szakasz a teherforgalmi övezetben – ${kmTxt(km)}`,
        text: `${z.rule} ${heavy ? "Ezt a szakaszt nem sikerült elkerülni (egy áthaladási pont az övezetben van, vagy nincs más út) – tedd át az útvonalat a körgyűrűre." : ""} ${z.permit}`,
        lat: p[1], lon: p[0], f: fAt(edges[first].i0), km,
      });
  }
  return { alerts, covered: (ei) => inZone[ei] };
}

const URBAN_DENSITY = 9;
const URBAN_MIN_KM = 2;

/**
 * Sűrűn beépített városi szakaszok alacsonyabb rendű úton (a katalógusban nem szereplő városokban):
 * a helyi súly- / behajtási szabály gyakran nincs a térképadatban, ezért általános figyelmeztetést adunk.
 */
function urbanAlerts(edges: ScanEdge[], coords: LngLat[], startKm: number[], fAt: (i: number) => number, stops: { km: number; label: string }[], v: Vehicle, covered: (ei: number) => boolean): RouteAlert[] {
  if (v.weight <= 7.5) return [];
  const urban = (e: ScanEdge, ei: number) => !e.ferry && !covered(ei) && (e.density ?? 0) >= URBAN_DENSITY && e.roadClass !== "motorway" && e.roadClass !== "trunk";
  const out: RouteAlert[] = [];
  let run: { a: number; b: number; km: number } | null = null;
  let gap = 0;
  const close = () => {
    if (!run) return;
    const r = run;
    run = null;
    if (r.km < URBAN_MIN_KM) return;
    const k0 = startKm[r.a];
    const k1 = startKm[r.b] + edges[r.b].km;
    const stop = stops.find((s) => s.km >= k0 - 1 && s.km <= k1 + 1);
    const streets = new Map<string, number>();
    for (let i = r.a; i <= r.b; i++) { const n = streetOf(edges[i].names); if (n) streets.set(n, (streets.get(n) ?? 0) + edges[i].km); }
    const main = [...streets.entries()].sort((x, y) => y[1] - x[1]).slice(0, 2).map((x) => x[0]).join(", ");
    const e = edges[r.a];
    const p = coords[e.i0];
    out.push(stop
      ? {
        kind: "urban", severity: "info",
        title: `Városi szakasz ${kmTxt(r.km)} – ${stop.label}`,
        text: `A megálló sűrűn beépített területen van${main ? ` (${main})` : ""}. Nagyobb városokban 7,5–12 t felett gyakran behajtási engedély vagy időbeli korlátozás érvényes – a helyi szabályt ellenőrizd a rakodóhellyel.`,
        lat: p[1], lon: p[0], f: fAt(e.i0), km: r.km,
      }
      : {
        kind: "urban", severity: "warn",
        title: `Városon áthaladó szakasz – ${kmTxt(r.km)}${main ? ` (${main})` : ""}`,
        text: "Az útvonal itt megálló nélkül halad át sűrűn beépített területen. Sok városban tilos kamionnal átmenő forgalomban behajtani – ha van elkerülő, húzd át rá az útvonalat a térképen.",
        lat: p[1], lon: p[0], f: fAt(e.i0), km: r.km,
      });
  };
  edges.forEach((e, ei) => {
    if (urban(e, ei)) {
      if (!run) run = { a: ei, b: ei, km: 0 };
      run.b = ei;
      run.km += e.km;
      gap = 0;
    } else if (run) {
      gap += e.km;
      if (gap > 0.6 || e.ferry) close();
    }
  });
  close();
  return out;
}

export async function routeAlerts(
  edges: ScanEdge[], coords: LngLat[], fAt: (i: number) => number,
  stops: { p: LngLat; label: string; i: number }[], v: Vehicle, o: RouteOptions,
): Promise<RouteAlert[]> {
  const startKm: number[] = [];
  let acc = 0;
  for (const e of edges) { startKm.push(acc); acc += e.km; }
  // a megállók út menti km-e: az őket tartalmazó él kezdete
  const kmAtIndex = (i: number) => {
    let best = 0;
    for (let k = 0; k < edges.length; k++) { if (edges[k].i0 <= i) best = k; else break; }
    return startKm[best] ?? 0;
  };
  const stopsKm = stops.map((s) => ({ ...s, km: kmAtIndex(s.i) }));
  const city = cityAlerts(edges, coords, fAt, stops, v);
  const [scanned] = await Promise.all([
    scanEdges(edges, coords, startKm, fAt, stopsKm.map((s) => s.km), v, o).catch(() => [] as RouteAlert[]),
  ]);
  const urban = urbanAlerts(edges, coords, startKm, fAt, stopsKm, v, city.covered);
  const rank = { danger: 0, warn: 1, info: 2 } as const;
  return [...city.alerts, ...scanned, ...urban].sort((a, b) => rank[a.severity] - rank[b.severity] || a.f - b.f).slice(0, 40);
}
