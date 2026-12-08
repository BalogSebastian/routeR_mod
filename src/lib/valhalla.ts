import { decodePolyline, encodePolyline } from "./polyline";
import { buildZones, deepRun, exclusionPoints, hav, intrusions, perimeterKm, unavoidableZones, type Intrusion, type Zone } from "./zones";
import { crossingSquare, nearestOnLine, passesKm } from "./crossings";
import { waypointCountries } from "./wpcountry";
import { asZone, inCity, routedCityZones, type CityZone } from "./cityzones";
import type { BorderCrossing, LngLat, RouteOptions, Vehicle, Waypoint } from "./types";

/** Valhalla szerver(ek): VALHALLA_URLS=vesszővel elválasztott lista (failover), vagy VALHALLA_URL */
const HOSTS = (process.env.VALHALLA_URLS ?? process.env.VALHALLA_URL ?? "https://valhalla1.openstreetmap.de")
  .split(",").map((h) => h.trim().replace(/\/$/, "")).filter(Boolean);
export const VALHALLA_URL = HOSTS[0];
/** a kizáró poligonok max. összkerülete (km) a szerveren – a publikus példányon 10 km */
const MAX_EXCLUDE_KM = Number(process.env.VALHALLA_MAX_EXCLUDE_KM) || 10;

/** a szerver kérésenként legfeljebb ennyi pontot fogad (a nyilvános példányon 10) */
const MAX_LOCATIONS = Number(process.env.VALHALLA_MAX_LOCATIONS) || 10;
const MAX_FAR_HINTS = 4;

export interface VManeuver {
  instruction: string;
  type?: number;
  length: number; // km
  time: number; // s
  street_names?: string[];
  toll?: boolean;
  highway?: boolean;
  ferry?: boolean;
  begin_shape_index: number;
  end_shape_index: number;
  sign?: {
    exit_number_elements?: { text: string }[];
    exit_toward_elements?: { text: string }[];
    exit_branch_elements?: { text: string }[];
  };
}
export interface VLeg {
  shape: string;
  maneuvers: VManeuver[];
  summary: { length: number; time: number; has_toll?: boolean; has_highway?: boolean; has_ferry?: boolean };
}
export interface VTrip {
  legs: VLeg[];
  summary: { length: number; time: number; has_toll?: boolean; has_highway?: boolean; has_ferry?: boolean };
}
export interface VEdge {
  toll?: boolean;
  road_class?: string;
  length: number; // km
  begin_shape_index: number;
  end_shape_index: number;
  /** km/h, vagy "unlimited" (pl. német autópálya) */
  speed_limit?: number | "unlimited";
  /** a routing-szerver becsült sebessége (km/h) */
  speed?: number;
  use?: string;
  names?: string[];
  tunnel?: boolean;
  /** OSM út-azonosító (a korlátozások lekérdezéséhez) */
  way_id?: number;
  /** beépítettség 0..15 (a városi szakaszok felismeréséhez) */
  density?: number;
  end_node?: { admin_index?: number };
}

export class ValhallaError extends Error {
  constructor(message: string, public status = 502, public code?: number) {
    super(message);
  }
}

/* ---------- többfelhasználós működés: sorba állítás, cache, újrapróbálás ---------- */

/** egyszerre ennyi kérés megy a routing-szerver felé (a többi sorban áll) – a publikus szerver fair-use korlátja miatt */
const MAX_CONC = Number(process.env.VALHALLA_CONCURRENCY) || 4;
let active = 0;
const waiting: (() => void)[] = [];
async function acquire() {
  if (active < MAX_CONC) { active++; return; }
  await new Promise<void>((r) => waiting.push(r));
  active++;
}
function release() {
  active--;
  waiting.shift()?.();
}

/** memóriacache (LRU, 6 óra): több felhasználó ugyanazon útvonalánál nem terheli újra a szervert */
const CACHE_MAX = 400;
const CACHE_TTL = 6 * 3600_000;
const cache = new Map<string, { t: number; v: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

function cacheGet(k: string): unknown | undefined {
  const e = cache.get(k);
  if (!e) return undefined;
  if (Date.now() - e.t > CACHE_TTL) { cache.delete(k); return undefined; }
  cache.delete(k);
  cache.set(k, e);
  return e.v;
}
function cacheSet(k: string, v: unknown) {
  cache.set(k, { t: Date.now(), v });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** kérés-statisztika (ROUTER_DEBUG=1): hány kérés, mennyi idő végpontonként */
export const STATS: Record<string, { n: number; ms: number }> = {};
const DEBUG = process.env.ROUTER_DEBUG === "1";

async function once<T>(host: string, path: string, body: string, timeoutMs: number): Promise<T> {
  if (!DEBUG) return onceRaw<T>(host, path, body, timeoutMs);
  const t0 = Date.now();
  try {
    return await onceRaw<T>(host, path, body, timeoutMs);
  } finally {
    const s = (STATS[path] ??= { n: 0, ms: 0 });
    s.n++;
    s.ms += Date.now() - t0;
  }
}

async function onceRaw<T>(host: string, path: string, body: string, timeoutMs: number): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${host}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "tesotter-truck-planner/1.1" },
      body,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch {
    throw new ValhallaError("Az útvonaltervező szerver nem érhető el (időtúllépés vagy hálózati hiba).", 504);
  }
  const text = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ValhallaError(`Az útvonaltervező szerver hibás választ adott (HTTP ${res.status}).`, res.status === 429 ? 429 : 502);
  }
  if (!res.ok) {
    const e = json as { error?: string; error_code?: number };
    throw new ValhallaError(e.error ?? "Ismeretlen routing hiba", res.status === 400 ? 422 : res.status === 429 ? 429 : 502, e.error_code);
  }
  return json as T;
}

/** POST a routing-szerverre: cache → egyesített párhuzamos kérések → sor → újrapróbálás / failover */
async function post<T>(path: string, payload: unknown, timeoutMs = 60000): Promise<T> {
  const body = JSON.stringify(payload);
  const key = path + body;
  const hit = cacheGet(key);
  if (hit !== undefined) return hit as T;
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const p = (async () => {
    await acquire();
    try {
      let last: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        const host = HOSTS[attempt % HOSTS.length];
        try {
          const v = await once<T>(host, path, body, timeoutMs);
          cacheSet(key, v);
          return v;
        } catch (e) {
          last = e;
          // a „nincs útvonal” jellegű (400) hibát nincs értelme ismételni
          if (e instanceof ValhallaError && e.status === 422) throw e;
          await sleep(attempt === 0 ? 400 : 1500);
        }
      }
      throw last;
    } finally {
      release();
    }
  })();
  inflight.set(key, p);
  try {
    return await p;
  } finally {
    inflight.delete(key);
  }
}

export function truckCosting(v: Vehicle, o: RouteOptions) {
  return {
    truck: {
      weight: v.weight,
      axle_load: v.axleLoad,
      height: v.height,
      width: v.width,
      length: v.length,
      hazmat: v.hazmat,
      use_tolls: o.avoidTolls ? 0 : 1,
      use_highways: o.avoidHighways ? 0 : 1,
      use_truck_route: 0.8,
      use_ferry: 0.3,
    },
  };
}

type VLocation = { lat: number; lon: number; radius?: number; type: "break" | "through"; heading?: number; heading_tolerance?: number; search_filter?: { min_road_class: string } };
export type Excl = { lat: number; lon: number };

/** a kis (pl. városi) saját zónák natívan is kizárhatók, ha a szerver kerület-limitjébe beleférnek */
export interface Avoid { points: Excl[]; polygons: LngLat[][] }

const toLocation = (w: Waypoint): VLocation =>
  w.split !== undefined
    ? { lat: w.lat, lon: w.lon, radius: 500, type: "break", heading: w.split, heading_tolerance: 60, search_filter: { min_road_class: "trunk" } }
    : w.gate ? { lat: w.lat, lon: w.lon, radius: 300, type: "through" }
    : w.via ? { lat: w.lat, lon: w.lon, radius: 80, type: "through" } : { lat: w.lat, lon: w.lon, radius: 600, type: "break" };

/* ---------- városi teherforgalmi övezetek: kivezetés a legközelebbi kapun ---------- */

const crowKm = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => hav([a.lon, a.lat], [b.lon, b.lat]);

/** kamionos út-távolság (km) a pont és az övezet kapui között; hiba esetén légvonal × 1,3 */
async function gateDistances(w: Waypoint, z: CityZone, v: Vehicle, o: RouteOptions, outbound: boolean): Promise<number[]> {
  const here = [{ lat: w.lat, lon: w.lon, radius: 300 }];
  const gates = z.gates.map((g) => ({ lat: g.lat, lon: g.lon, radius: 300 }));
  try {
    const r = await post<{ sources_to_targets?: { distance?: number | null }[][] }>(
      "/sources_to_targets",
      { sources: outbound ? here : gates, targets: outbound ? gates : here, costing: "truck", costing_options: truckCosting(v, o), units: "kilometers" },
      20000,
    );
    const m = r.sources_to_targets;
    if (!m) throw new Error("nincs mátrix");
    return z.gates.map((g, i) => {
      const d = outbound ? m[0]?.[i]?.distance : m[i]?.[0]?.distance;
      return typeof d === "number" && d > 0 ? d : crowKm(w, g) * 1.3;
    });
  } catch {
    return z.gates.map((g) => crowKm(w, g) * 1.3);
  }
}

/**
 * Ha egy megálló városi teherforgalmi övezetben van, a szomszédos (övezeten kívüli) pont felé a
 * legrövidebb városi szakaszt adó kivezetésen megy ki / be: rejtett áthaladási pont kerül az útvonalba.
 * A választás: városi km × 3 + a kaputól a következő pontig mért légvonal × 0,15 (irány szerinti döntés).
 */
export async function withCityGates(wps: Waypoint[], v: Vehicle, o: RouteOptions): Promise<Waypoint[]> {
  const zones = routedCityZones(v);
  if (!zones.length || wps.length < 2) return wps;
  let out = wps;
  for (const z of zones) {
    const inside = out.map((w) => !w.ferry && !w.gate && inCity(z, [w.lon, w.lat]));
    if (!inside.some(Boolean) || inside.every(Boolean)) continue;
    const next: Waypoint[] = [];
    for (let i = 0; i < out.length; i++) {
      const w = out[i];
      const stop = inside[i] && !w.via && w.split === undefined;
      const pick = async (other: Waypoint, outbound: boolean): Promise<Waypoint> => {
        const d = await gateDistances(w, z, v, o, outbound);
        let best = 0;
        let bestCost = Infinity;
        z.gates.forEach((g, k) => {
          const c = d[k] * 3 + crowKm(g, other) * 0.15;
          if (c < bestCost) { bestCost = c; best = k; }
        });
        const g = z.gates[best];
        return { lat: g.lat, lon: g.lon, label: `↪ ${z.city}: ${g.name}`, via: true, gate: z.id };
      };
      if (stop && i > 0 && !inside[i - 1] && !out[i - 1].ferry) next.push(await pick(out[i - 1], false));
      next.push(w);
      if (stop && i < out.length - 1 && !inside[i + 1] && !out[i + 1].ferry) next.push(await pick(out[i + 1], true));
    }
    out = next;
  }
  return out;
}

/* ---------- korlátozások: a routing-szerver élszintű adatai (/locate) ---------- */

export interface LocatedEdge {
  wayId?: number;
  truck: boolean;
  destOnly: boolean;
  destOnlyHgv: boolean;
  restrictions: { type: string; value?: number; exceptDestination: boolean }[];
}

/** a megadott pontokhoz legközelebbi élek kamionos korlátozásai (pontonként több él: mindkét irány, kereszteződés) */
export async function locateEdges(points: LngLat[], v: Vehicle, o: RouteOptions): Promise<LocatedEdge[][]> {
  if (!points.length) return [];
  type Raw = { edges?: { edge_info?: { way_id?: number }; edge?: { destination_only?: boolean; destination_only_hgv?: boolean; access?: { truck?: boolean } }; access_restrictions?: { type?: string; value?: number; truck?: boolean; except_destination?: boolean }[] }[] };
  const r = await post<Raw[]>(
    "/locate",
    { locations: points.map(([lon, lat]) => ({ lat, lon })), costing: "truck", costing_options: truckCosting(v, o), verbose: true },
    20000,
  );
  if (!Array.isArray(r)) return points.map(() => []);
  return r.map((x) => (x.edges ?? []).map((e) => ({
    wayId: e.edge_info?.way_id,
    truck: e.edge?.access?.truck !== false,
    destOnly: !!e.edge?.destination_only,
    destOnlyHgv: !!e.edge?.destination_only_hgv,
    restrictions: (e.access_restrictions ?? []).filter((a) => a.truck !== false && a.type).map((a) => ({ type: a.type!, value: a.value, exceptDestination: !!a.except_destination })),
  })));
}

async function truckRoute(locations: VLocation[], v: Vehicle, o: RouteOptions, alternates: number, avoid?: Avoid, light = false) {
  const body = {
    locations,
    costing: "truck",
    costing_options: truckCosting(v, o),
    directions_options: light ? { directions_type: "none", units: "kilometers" } : { language: "hu-HU", units: "kilometers" },
    ...(alternates ? { alternates } : {}),
    ...(avoid?.points.length ? { exclude_locations: avoid.points.slice(0, 50) } : {}),
    ...(avoid?.polygons.length ? { exclude_polygons: avoid.polygons } : {}),
  };
  const r = await post<{ trip: VTrip; alternates?: { trip: VTrip }[] }>("/route", body);
  return [r.trip, ...(r.alternates ?? []).map((a) => a.trip)];
}

function bearing(a: [number, number], b: [number, number]): number {
  const toR = Math.PI / 180;
  const y = Math.sin((b[0] - a[0]) * toR) * Math.cos(b[1] * toR);
  const x = Math.cos(a[1] * toR) * Math.sin(b[1] * toR) - Math.sin(a[1] * toR) * Math.cos(b[1] * toR) * Math.cos((b[0] - a[0]) * toR);
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

/**
 * Autópálya-javaslat: a Valhalla hosszú útnál hierarchia-szűrést használ, ezért kihagyhat olyan
 * autópálya-folyosót, ahol a kamionoknak rövid, alacsonyabb rendű kerülőt kell tenniük
 * (pl. a hegyeshalmi kamionsáv M1 → A4). Az autós útvonal autópálya-szakaszainak közepére
 * „through” pontokat teszünk, és a kamion-útvonalat ezeken át is kiszámoljuk.
 */
async function corridorCandidate(waypoints: Waypoint[], v: Vehicle, o: RouteOptions, primary: VTrip, avoid?: Avoid): Promise<VTrip | null> {
  if (o.avoidHighways) return null;
  const body = {
    locations: waypoints.map((w) => ({ lat: w.lat, lon: w.lon, radius: w.gate ? 300 : w.via ? 80 : 600, type: w.via ? "through" : "break" })),
    costing: "auto",
    costing_options: { auto: { use_tolls: o.avoidTolls ? 0 : 1 } },
    directions_options: { units: "kilometers" },
    ...(avoid?.points.length ? { exclude_locations: avoid.points.slice(0, 50) } : {}),
    ...(avoid?.polygons.length ? { exclude_polygons: avoid.polygons } : {}),
  };
  let auto: VTrip;
  try {
    auto = (await post<{ trip: VTrip }>("/route", body, 30000)).trip;
  } catch {
    return null;
  }
  // csak ha az autós útvonal érdemben rövidebb, vagy máshol halad (pl. a kamionos út letért az autópályáról
  // egy „csak célforgalom” kamionsáv miatt – Hegyeshalom), különben a kamionos útvonal már jó
  const primaryThin = thinBy(tripCoords(primary), 1.5);
  const farFrom = (p: LngLat) => !primaryThin.some((q) => Math.abs(q[1] - p[1]) < 0.2 && Math.abs(q[0] - p[0]) < 0.3 && hav(p, q) < 6);
  const shorter = auto.summary.length <= primary.summary.length * 0.985;
  if (!shorter && !diverges(tripCoords(auto), tripCoords(primary), 6)) return null;
  // a pontok szakaszokra bontva: minden „break” pont új szakaszt kezd, a „via” pontok a szakaszon belül vannak
  const segs: { from: Waypoint; vias: Waypoint[]; to: Waypoint }[] = [];
  let from = waypoints[0];
  let vias: Waypoint[] = [];
  for (const w of waypoints.slice(1)) {
    if (w.via) { vias.push(w); continue; }
    segs.push({ from, vias, to: w });
    from = w;
    vias = [];
  }
  if (segs.length !== auto.legs.length) return null;
  const locations: VLocation[] = [toLocation(waypoints[0])];
  const perLeg: { i: number; loc: VLocation; far?: boolean }[][] = [];
  let hints = 0;
  auto.legs.forEach((leg, li) => {
    const coords = decodePolyline(leg.shape);
    const items: { i: number; loc: VLocation; far?: boolean }[] = [];
    // a felhasználó áthaladási pontjai a helyükön maradnak
    let searchFrom = 0;
    for (const w of segs[li].vias) {
      let best = searchFrom;
      let bd = Infinity;
      for (let i = searchFrom; i < coords.length; i++) {
        const d = (coords[i][0] - w.lon) ** 2 + (coords[i][1] - w.lat) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      searchFrom = best;
      items.push({ i: best, loc: toLocation(w) });
    }
    const step = Math.max(60, leg.summary.length / 8);
    let acc = step / 2;
    let km = 0;
    // ahol az autós (autópályás) nyomvonal eltér a kamionostól: sűrűbb irányító pontok (~14 km-enként, legfeljebb 4),
    // hogy a kamionos tervezés ott is megtalálja az autópálya melletti rövid kamionsávot (pl. Hegyeshalom)
    let sinceFar = 14;
    let farHints = 0;
    for (const m of leg.maneuvers) {
      if (!m.highway || m.length < 3 || farHints >= MAX_FAR_HINTS) continue;
      let d = 0;
      for (let i = m.begin_shape_index; i < m.end_shape_index; i++) {
        const seg = hav(coords[i], coords[i + 1]);
        d += seg;
        sinceFar += seg;
        if (sinceFar < 14 || d < 1.2 || d > m.length - 1.2 || farHints >= MAX_FAR_HINTS) continue;
        const a = coords[i];
        const b = coords[i + 1];
        if ((a[0] === b[0] && a[1] === b[1]) || !farFrom(a)) continue;
        items.push({ i, far: true, loc: { lat: a[1], lon: a[0], radius: 25, type: "through", heading: bearing(a, b), heading_tolerance: 40 } });
        hints++;
        farHints++;
        sinceFar = 0;
      }
    }
    for (const m of leg.maneuvers) {
      const start = km;
      km += m.length;
      if (!m.highway || m.length < 8) continue;
      while (acc < km) {
        if (acc > start + 2 && acc < km - 2) {
          const t = (acc - start) / m.length;
          const i = Math.min(m.end_shape_index - 1, Math.max(m.begin_shape_index, Math.round(m.begin_shape_index + t * (m.end_shape_index - m.begin_shape_index))));
          const a = coords[i];
          const b = coords[Math.min(i + 1, coords.length - 1)];
          // ne kerüljön túl közel egy felhasználói ponthoz
          const nearVia = segs[li].vias.some((w) => Math.abs(w.lat - a[1]) < 0.05 && Math.abs(w.lon - a[0]) < 0.07);
          const dup = items.some((x) => Math.abs(x.i - i) < 40 && hav(coords[x.i], a) < 8);
          // ahol a kamionos útvonal amúgy is ugyanott halad, nem kell irányító pont (egy rosszul illeszkedő pont fölösleges le- és felhajtást okozna)
          if (a && b && (a[0] !== b[0] || a[1] !== b[1]) && !nearVia && !dup && farFrom(a)) {
            items.push({ i, loc: { lat: a[1], lon: a[0], radius: 25, type: "through", heading: bearing(a, b), heading_tolerance: 40 } });
            hints++;
          }
        }
        acc += step;
      }
      if (acc < km) acc = km;
    }
    items.sort((x, y) => x.i - y.i);
    perLeg.push(items);
  });
  // a szerver kérésenként legfeljebb MAX_LOCATIONS pontot fogad: a felhasználó pontjai és az eltérés-célzott
  // pontok maradnak, az általános (ritka) autópálya-pontokból annyi, amennyi belefér – egyenletesen ritkítva
  const fixed = waypoints.length + perLeg.flat().filter((x) => x.far || x.loc.heading === undefined).length;
  const coarse = perLeg.flat().filter((x) => !x.far && x.loc.heading !== undefined);
  const room = Math.max(0, MAX_LOCATIONS - fixed);
  const keep = new Set(coarse.length <= room ? coarse : Array.from({ length: room }, (_, k) => coarse[Math.floor(((k + 0.5) * coarse.length) / room)]));
  perLeg.forEach((items, li) => {
    locations.push(...items.filter((x) => x.far || x.loc.heading === undefined || keep.has(x)).map((x) => x.loc), toLocation(segs[li].to));
  });
  hints = locations.filter((l) => l.heading !== undefined && l.type === "through").length;
  if (DEBUG) console.log("[corridor] hints", hints, "locations", locations.length, locations.filter((l) => l.type === "through").map((l) => `${l.lat.toFixed(3)},${l.lon.toFixed(3)}`).join(" "));
  if (!hints || locations.length > MAX_LOCATIONS) return null;
  try {
    const [trip] = await truckRoute(locations, v, o, 0, avoid);
    if (DEBUG) console.log("[corridor] ok", trip.summary.length.toFixed(0), "km", (trip.summary.time / 3600).toFixed(2), "h; primary", primary.summary.length.toFixed(0), (primary.summary.time / 3600).toFixed(2));
    return trip;
  } catch (e) {
    if (DEBUG) console.log("[corridor] hiba", String((e as Error).message));
    return null;
  }
}

const similar = (a: VTrip, b: VTrip) =>
  Math.abs(a.summary.length - b.summary.length) < Math.max(0.5, a.summary.length * 0.004) &&
  Math.abs(a.summary.time - b.summary.time) < Math.max(30, a.summary.time * 0.004);

const tripCoords = (t: VTrip): LngLat[] => t.legs.flatMap((l, i) => (i ? decodePolyline(l.shape).slice(1) : decodePolyline(l.shape)));

function thinBy(g: LngLat[], stepKm: number): LngLat[] {
  const out: LngLat[] = [g[0]];
  let acc = 0;
  for (let i = 1; i < g.length; i++) {
    acc += hav(g[i - 1], g[i]);
    if (acc >= stepKm) { out.push(g[i]); acc = 0; }
  }
  return out;
}

/** az `a` nyomvonal valahol legalább `km`-rel eltér a `b`-től (ritkított mintán, legalább 15 km hosszan) */
function diverges(a: LngLat[], b: LngLat[], km: number): boolean {
  const A = thinBy(a, 5);
  const B = thinBy(b, 1.5);
  let run = 0;
  for (const p of A) {
    let best = Infinity;
    for (const q of B) {
      if (Math.abs(q[1] - p[1]) > 0.2 || Math.abs(q[0] - p[0]) > 0.3) continue;
      const d = hav(p, q);
      if (d < best) { best = d; if (best < km) break; }
    }
    run = best >= km ? run + 1 : 0;
    if (run >= 3) return true;
  }
  return false;
}

/**
 * Natív kizáró poligonok a szerver kerület-limitjéig: először a lezárt határátkelők
 * (kis négyzetek, a útpontok közötti folyosóhoz legközelebbiek elöl), utána a kis saját zónák.
 */
function nativePolygons(zones: Zone[], skip: Set<string>, blocked: BorderCrossing[], waypoints: Waypoint[]): LngLat[][] {
  const out: LngLat[][] = [];
  let budget = MAX_EXCLUDE_KM * 0.95;
  const line: LngLat[] = waypoints.map((w) => [w.lon, w.lat]);
  const ranked = blocked
    .map((c) => ({ c, d: line.length > 1 ? nearestOnLine(line, [c.lon, c.lat]).km : 0 }))
    .filter((x) => x.d < 250)
    .sort((a, b) => a.d - b.d);
  for (const { c } of ranked) {
    const sq = crossingSquare(c);
    const per = perimeterKm(sq);
    if (per > budget) break;
    budget -= per;
    out.push(sq);
  }
  for (const z of zones) {
    if (skip.has(z.id)) continue;
    for (const poly of z.polys) {
      const ring = poly[0] as LngLat[];
      const per = perimeterKm(ring);
      if (per > budget) continue;
      budget -= per;
      out.push(ring);
    }
  }
  return out;
}

/**
 * A durva (1:50m) határral talált rövid ország-behatolásokat a routing-szerver pontos
 * közigazgatási adataival ellenőrizzük: a határ menti „álbehatolás” kiesik, a valódi
 * szakasz pontos kezdete / vége marad.
 */
async function preciseRuns(coords: LngLat[], runs: Intrusion[], v: Vehicle, o: RouteOptions): Promise<Intrusion[]> {
  const out: Intrusion[] = [];
  for (const r of runs) {
    if (!r.zone.country || r.km >= 40) { out.push(r); continue; }
    const a = Math.max(0, r.a - 3);
    const b = Math.min(coords.length - 1, r.b + 3);
    try {
      const t = await post<{ shape: string; edges?: { length: number; begin_shape_index: number; end_shape_index: number; end_node?: { admin_index?: number } }[]; admins?: { country_code?: string }[] }>(
        "/trace_attributes",
        {
          encoded_polyline: encodePolyline(coords.slice(a, b + 1)),
          costing: "truck",
          costing_options: truckCosting(v, o),
          shape_match: "edge_walk",
          filters: { attributes: ["shape", "edge.length", "edge.begin_shape_index", "edge.end_shape_index", "node.admin_index", "admin.country_code"], action: "include" },
        },
        30000,
      );
      const sh = decodePolyline(t.shape);
      let km = 0;
      let first: LngLat | null = null;
      let last: LngLat | null = null;
      for (const e of t.edges ?? []) {
        const cc = e.end_node?.admin_index !== undefined ? t.admins?.[e.end_node.admin_index]?.country_code : undefined;
        if (cc !== r.zone.country) continue;
        km += e.length;
        first ??= sh[e.begin_shape_index];
        last = sh[e.end_shape_index];
      }
      if (km < 0.3 || !first || !last) continue;
      const near = (p: LngLat) => {
        let bi = a, bd = Infinity;
        for (let i = a; i <= b; i++) { const d = hav(coords[i], p); if (d < bd) { bd = d; bi = i; } }
        return bi;
      };
      const ia = near(first);
      const ib = Math.max(ia, near(last));
      out.push({ zone: r.zone, a: ia, b: ib, km });
    } catch {
      // ellenőrzés nélkül: a durva határ szerinti szakasz
      if (deepRun(coords, r.zone, r.a, r.b)) out.push(r);
    }
  }
  return out;
}

/** a lezárt átkelőkön áthaladó pontok: a kizáráshoz az útvonal saját pontjai (a használt pályatest) */
function crossingHits(coords: LngLat[], blocked: BorderCrossing[]): { c: BorderCrossing; i: number }[] {
  const out: { c: BorderCrossing; i: number }[] = [];
  for (const c of blocked) {
    const n = nearestOnLine(coords, [c.lon, c.lat]);
    if (n.km <= passesKm(c)) out.push({ c, i: n.i });
  }
  return out;
}

export interface RouteSet {
  trips: VTrip[];
  /** a No-Go zónák / lezárt átkelők elkerüléséhez kizárt pontok */
  exclude: Excl[];
  /** zónák, amelyeket nem sikerült / nem lehet elkerülni */
  unavoidable: string[];
  /** lezárt átkelők, amelyeket nem sikerült elkerülni */
  crossingsFailed: string[];
}

/**
 * Kamion-útvonal(ak) a No-Go zónák és a lezárt (feltételes) határátkelők elkerülésével: ha az
 * útvonal belép egy zónába / áthalad egy lezárt átkelőn, a behatoló szakasz útjait kizárjuk, és
 * újratervezünk (legfeljebb 10 kör / 50 kizárt pont).
 */
export async function routeRequest(
  waypoints: Waypoint[],
  v: Vehicle,
  o: RouteOptions,
  opts: { alternates?: boolean; light?: boolean; blocked?: BorderCrossing[] } = {},
): Promise<RouteSet> {
  const zones = buildZones(o.noGo);
  const blocked = opts.blocked ?? [];
  const wpCc = zones.some((z) => z.country) ? await waypointCountries(waypoints) : undefined;
  const skip = unavoidableZones(zones, waypoints, wpCc);
  // városi teherforgalmi övezetek: kivezetés a legközelebbi kapun, átmenő forgalom kizárva
  const userWps = waypoints;
  waypoints = await withCityGates(userWps, v, o);
  const cityZ = routedCityZones(v).map((c) => ({ c, z: asZone(c), inside: userWps.filter((w) => !w.ferry && inCity(c, [w.lon, w.lat])) }));
  /** az övezet átmenő szakaszai: azok, amelyekben nincs a felhasználó egyik pontja sem (a rakodáshoz vezető szakasz megengedett) */
  const cityRuns = (coords: LngLat[]): Intrusion[] => {
    const out: Intrusion[] = [];
    for (const { z, inside } of cityZ) {
      const runs = intrusions(coords, [z]);
      if (!runs.length) continue;
      const at = inside.map((w) => nearestOnLine(coords, [w.lon, w.lat]).i);
      for (const r of runs) {
        if (at.some((i) => i >= r.a - 3 && i <= r.b + 3)) continue;
        if (r.km < 0.4) continue;
        out.push(r);
      }
    }
    return out;
  };
  const avoid: Avoid = { points: [...(o.exclude ?? [])].slice(0, 50), polygons: nativePolygons(zones, skip, blocked, waypoints) };
  const breaks = waypoints.filter((w) => !w.via).length;
  const alternates = opts.alternates !== false && breaks === 2 && waypoints.length === 2 ? 2 : 0;
  const locs = waypoints.map(toLocation);

  let trips = await truckRoute(locs, v, o, alternates, avoid, opts.light);
  const failed = new Set<string>();
  const failedX = new Set<string>();
  const violations = async (t: VTrip) => {
    const coords = tripCoords(t);
    const runs = zones.length ? await preciseRuns(coords, intrusions(coords, zones, skip), v, o) : [];
    if (cityZ.length) runs.push(...cityRuns(coords));
    return { coords, runs, hits: crossingHits(coords, blocked) };
  };
  const clean = async (t: VTrip) => { const x = await violations(t); return !x.runs.length && !x.hits.length; };

  const guarded = zones.length > 0 || blocked.length > 0 || cityZ.length > 0;
  if (guarded) {
    for (let it = 0; it < 10; it++) {
      const { coords, runs, hits } = await violations(trips[0]);
      if (!runs.length && !hits.length) break;
      const before = avoid.points.length;
      const add = (p: LngLat) => {
        if (avoid.points.length >= 50) return;
        if (!avoid.points.some((q) => Math.abs(q.lat - p[1]) < 1e-4 && Math.abs(q.lon - p[0]) < 1e-4)) avoid.points.push({ lat: p[1], lon: p[0] });
      };
      // a lezárt átkelő: az útvonal saját pontja az átkelőnél (és egy szomszédos pont), így a használt pályatest zárul le
      for (const h of hits) { add(coords[h.i]); if (coords[h.i + 1]) add(coords[h.i + 1]); }
      for (const r of runs) for (const p of exclusionPoints(coords, r)) add(p);
      if (avoid.points.length === before) {
        runs.forEach((r) => failed.add(r.zone.id));
        hits.forEach((h) => failedX.add(h.c.id));
        break;
      }
      try {
        trips = await truckRoute(locs, v, o, alternates, avoid, opts.light);
      } catch (e) {
        // a kizárások után nincs út: marad az utolsó (zónát / átkelőt érintő) útvonal
        if (e instanceof ValhallaError && e.status === 422) {
          avoid.points.splice(before);
          runs.forEach((r) => failed.add(r.zone.id));
          hits.forEach((h) => failedX.add(h.c.id));
          break;
        }
        throw e;
      }
      if (it === 9) {
        const x = await violations(trips[0]);
        x.runs.forEach((r) => failed.add(r.zone.id));
        x.hits.forEach((h) => failedX.add(h.c.id));
      }
    }
    // a zónát / lezárt átkelőt érintő alternatívák kiesnek (a fő útvonal marad)
    const keep = await Promise.all(trips.map((t, i) => (i === 0 ? true : clean(t))));
    trips = trips.filter((_, i) => keep[i]);
  }
  if (!opts.light) {
    const extra = await corridorCandidate(waypoints, v, o, trips[0], avoid);
    // csak akkor ajánljuk, ha a routing-szerver szerint is gyorsabb vagy rövidebb az alapútvonalnál
    const better = !!extra && (extra.summary.time < trips[0].summary.time || extra.summary.length < trips[0].summary.length * 0.985);
    if (extra && better && !trips.some((t) => similar(t, extra)) && (!guarded || (await clean(extra)))) trips.push(extra);
  }
  const names = new Map([...zones, ...cityZ.map((x) => x.z)].map((z) => [z.id, z.name]));
  return {
    trips,
    exclude: avoid.points,
    unavoidable: [...new Set([...skip, ...failed])].map((id) => names.get(id) ?? id),
    crossingsFailed: [...failedX],
  };
}

export async function traceEdges(
  leg: VLeg,
  v: Vehicle,
  o: RouteOptions,
  mode: "edge_walk" | "walk_or_snap" = "edge_walk",
): Promise<{ shape: string; edges: VEdge[]; admins?: { country_code?: string }[] }> {
  const body = {
    encoded_polyline: leg.shape,
    costing: "truck",
    costing_options: truckCosting(v, o),
    shape_match: mode,
    filters: {
      attributes: [
        "shape",
        "edge.length",
        "edge.toll",
        "edge.road_class",
        "edge.use",
        "edge.names",
        "edge.speed",
        "edge.speed_limit",
        "edge.tunnel",
        "edge.way_id",
        "edge.density",
        "edge.begin_shape_index",
        "edge.end_shape_index",
        "node.admin_index",
        "admin.country_code",
      ],
      action: "include",
    },
  };
  return post("/trace_attributes", body, 90000);
}
