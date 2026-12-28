import { decodePolyline, encodePolyline } from "./polyline";
import { buildZones, deepRun, exclusionPoints, hav, intrusions, inZone, perimeterKm, unavoidableZones, type Intrusion, type Zone } from "./zones";
import { countryAt } from "./countries";
import { crossingSquare, nearestOnLine, passesKm } from "./crossings";
import { waypointCountries } from "./wpcountry";
import { asZone, inCity, routedCityZones, type CityZone } from "./cityzones";
import { coarsePath, pathLegs } from "./longroute";
import { MAP_GAPS } from "./mapgaps";
import type { BorderCrossing, LngLat, RouteOptions, Vehicle, Waypoint } from "./types";

/** Valhalla szerver(ek): VALHALLA_URLS=vesszővel elválasztott lista (failover), vagy VALHALLA_URL */
const HOSTS = (process.env.VALHALLA_URLS ?? process.env.VALHALLA_URL ?? "https://valhalla1.openstreetmap.de")
  .split(",").map((h) => h.trim().replace(/\/$/, "")).filter(Boolean);
export const VALHALLA_URL = HOSTS[0];
/** a kizáró poligonok max. összkerülete (km) a szerveren – a publikus példányon 10 km */
const MAX_EXCLUDE_KM = Number(process.env.VALHALLA_MAX_EXCLUDE_KM) || 10;

/** a szerver kérésenként legfeljebb ennyi pontot fogad (a nyilvános példányon 10) */
const MAX_LOCATIONS = Number(process.env.VALHALLA_MAX_LOCATIONS) || 10;
/** megálló (break) pont: ekkora körben (m) kereshet utat a szerver. Nagy érték mellett a közeli autópályára „ugrana” az indulás. */
const BREAK_RADIUS = Number(process.env.VALHALLA_BREAK_RADIUS) || 600;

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
  /** technikai illesztés a szakasz végén (nem megálló): az „megérkezett” utasítás nem kell */
  join?: boolean;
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
  bridge?: boolean;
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

/** közös, tartós gyorsítótár (adatbázis) – a szerver kapcsolja be (lib/server/routecache.ts), a scriptek nélküle futnak */
export interface SharedCache { get: (k: string) => Promise<unknown | undefined>; set: (k: string, v: unknown) => Promise<void> }
let shared: SharedCache | null = null;
export function setSharedCache(c: SharedCache | null) { shared = c; }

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
    if (shared) {
      const tC = Date.now();
      const v = await shared.get(key);
      if (v !== undefined) {
        if (DEBUG) console.log(`[req] ${path} közös gyorsítótárból ${Date.now() - tC} ms`);
        cacheSet(key, v);
        return v as T;
      }
    }
    await acquire();
    try {
      let last: unknown;
      for (let attempt = 0; attempt < 4; attempt++) {
        const host = HOSTS[attempt % HOSTS.length];
        const tReq = Date.now();
        try {
          const v = await once<T>(host, path, body, timeoutMs);
          if (DEBUG) console.log(`[req] ${path} ok ${Date.now() - tReq} ms (${(body.length / 1024).toFixed(0)} kB kérés, ${attempt + 1}. próba)`);
          cacheSet(key, v);
          void shared?.set(key, v);
          return v;
        } catch (e) {
          if (DEBUG) console.log(`[req] ${path} HIBA ${Date.now() - tReq} ms: ${(e as ValhallaError).status} ${(e as Error).message.slice(0, 70)}`);
          last = e;
          // a „nincs útvonal” jellegű (400) hibát nincs értelme ismételni
          if (e instanceof ValhallaError && e.status === 422) throw e;
          if (attempt === 3) break;
          // 429: a nyilvános szerver másodpercenként egy kérést enged – ilyenkor kicsit tovább várunk
          const busy = e instanceof ValhallaError && e.status === 429;
          await sleep(busy ? 1100 * (attempt + 1) : attempt === 0 ? 400 : 1500);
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
      // tengelyszám: a tengelyszámhoz kötött tiltásokhoz (maxaxles). A `top_speed`-et szándékosan nem adjuk meg:
      // mérés szerint 90-re állítva a szerver a gyorsabb utakat (autópályát) kerülné, 15–20%-kal hosszabb úton.
      axle_count: Math.min(20, Math.max(2, Math.round(v.axles || 5))),
      hazmat: v.hazmat,
      use_tolls: o.avoidTolls ? 0 : 1,
      use_highways: o.avoidHighways ? 0 : 1,
      use_truck_route: 0.8,
      use_ferry: 0.3,
    },
  };
}

type VLocation = { lat: number; lon: number; radius?: number; type: "break" | "through"; heading?: number; heading_tolerance?: number; search_cutoff?: number; search_filter?: { min_road_class: string; exclude_ramp?: boolean } };
export type Excl = { lat: number; lon: number };

/** a kis (pl. városi) saját zónák natívan is kizárhatók, ha a szerver kerület-limitjébe beleférnek */
export interface Avoid { points: Excl[]; polygons: LngLat[][] }

const toLocation = (w: Waypoint): VLocation =>
  w.split !== undefined
    ? { lat: w.lat, lon: w.lon, radius: 500, type: "break", heading: w.split, heading_tolerance: 60, search_filter: { min_road_class: "trunk" } }
    : w.gate ? { lat: w.lat, lon: w.lon, radius: 300, type: "through" }
    : w.via ? { lat: w.lat, lon: w.lon, radius: 80, type: "through" } : { lat: w.lat, lon: w.lon, radius: BREAK_RADIUS, type: "break" };

/* ---------- városi teherforgalmi övezetek: kivezetés a legközelebbi kapun ---------- */

const crowKm = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => hav([a.lon, a.lat], [b.lon, b.lat]);

const OSRM = process.env.COARSE_ROUTER_URL ?? "https://router.project-osrm.org";

/** út-távolság (km) a pont és a kapuk között az OSRM táblázat-szolgáltatásával (külön szerver: nem fogyasztja a routing-keretet) */
async function gateDistancesFast(w: Waypoint, z: CityZone, outbound: boolean): Promise<number[] | null> {
  const pts = [w, ...z.gates].map((p) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(";");
  try {
    const res = await fetch(`${OSRM}/table/v1/driving/${pts}?${outbound ? "sources" : "destinations"}=0&annotations=distance`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    const j = (await res.json()) as { code: string; distances?: (number | null)[][] };
    if (j.code !== "Ok" || !j.distances) return null;
    const d = z.gates.map((_, i) => (outbound ? j.distances![0]?.[i + 1] : j.distances![i + 1]?.[0]));
    return d.every((x) => typeof x === "number" && x > 0) ? d.map((x) => (x as number) / 1000) : null;
  } catch {
    return null;
  }
}

/** út-távolság (km) a pont és az övezet kapui között; hiba esetén légvonal × 1,3 */
async function gateDistances(w: Waypoint, z: CityZone, v: Vehicle, o: RouteOptions, outbound: boolean): Promise<number[]> {
  const fast = await gateDistancesFast(w, z, outbound);
  if (fast) return fast;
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
 * Menetidő (perc) és távolság (km) minden pontpár között. Forrás, sorrendben:
 *  - "truck": a routing-szerver kamionos mátrixa (a nyilvános szerver csak ~150 km-ig adja);
 *  - "car": közúti hálózaton mért távolság személyautós profillal, a menetidő kamionos tempóra (× 1,3) átszámolva;
 *  - "crow": légvonal × 1,3, 65 km/h.
 */
export async function travelMatrix(pts: { lat: number; lon: number }[], v: Vehicle, o: RouteOptions): Promise<{ min: number[][]; km: number[][]; source: "truck" | "car" | "crow" }> {
  const n = pts.length;
  const far = pts.some((a) => pts.some((b) => crowKm(a, b) > 110));
  if (!far) {
    try {
      const locs = pts.map((p) => ({ lat: p.lat, lon: p.lon, radius: 300 }));
      const r = await post<{ sources_to_targets?: { distance?: number | null; time?: number | null }[][] }>(
        "/sources_to_targets", { sources: locs, targets: locs, costing: "truck", costing_options: truckCosting(v, o), units: "kilometers" }, 25000,
      );
      const m = r.sources_to_targets;
      if (m && m.length === n && m.every((row, i) => row.length === n && row.every((c, j) => i === j || (typeof c?.time === "number" && typeof c?.distance === "number" && c.time > 0)))) {
        return { min: m.map((row, i) => row.map((c, j) => (i === j ? 0 : (c.time as number) / 60))), km: m.map((row, i) => row.map((c, j) => (i === j ? 0 : (c.distance as number)))), source: "truck" };
      }
    } catch { /* a következő forrás jön */ }
  }
  try {
    const res = await fetch(`${OSRM}/table/v1/driving/${pts.map((p) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(";")}?annotations=duration,distance`, { signal: AbortSignal.timeout(8000) });
    const j = res.ok ? ((await res.json()) as { code?: string; durations?: (number | null)[][]; distances?: (number | null)[][] }) : null;
    const good = (m?: (number | null)[][]) => !!m && m.length === n && m.every((row, i) => row.length === n && row.every((x, k) => i === k || (typeof x === "number" && x > 0)));
    if (j?.code === "Ok" && good(j.durations) && good(j.distances)) {
      return { min: j.durations!.map((row) => row.map((x) => ((x as number) / 60) * 1.3)), km: j.distances!.map((row) => row.map((x) => (x as number) / 1000)), source: "car" };
    }
  } catch { /* marad a légvonal */ }
  const km = pts.map((a) => pts.map((b) => crowKm(a, b) * 1.3));
  return { km, min: km.map((r) => r.map((x) => (x / 65) * 60)), source: "crow" };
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
    const cur = out;
    const groups = await Promise.all(cur.map(async (w, i): Promise<Waypoint[]> => {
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
      const [before, after] = await Promise.all([
        stop && i > 0 && !inside[i - 1] && !cur[i - 1].ferry ? pick(cur[i - 1], false) : null,
        stop && i < cur.length - 1 && !inside[i + 1] && !cur[i + 1].ferry ? pick(cur[i + 1], true) : null,
      ]);
      return [...(before ? [before] : []), w, ...(after ? [after] : [])];
    }));
    out = groups.flat();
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

async function truckRoute(locations: VLocation[], v: Vehicle, o: RouteOptions, alternates: number, avoid?: Avoid, light = false, ignoreAccess = false) {
  const costing = truckCosting(v, o);
  const body = {
    locations,
    costing: "truck",
    costing_options: ignoreAccess ? { truck: { ...costing.truck, ignore_access: true } } : costing,
    directions_options: light ? { directions_type: "none", units: "kilometers" } : { language: "hu-HU", units: "kilometers" },
    ...(alternates ? { alternates } : {}),
    ...(avoid?.points.length ? { exclude_locations: avoid.points.slice(0, 50) } : {}),
    ...(avoid?.polygons.length ? { exclude_polygons: avoid.polygons } : {}),
  };
  const r = await post<{ trip: VTrip; alternates?: { trip: VTrip }[] }>("/route", body);
  return [r.trip, ...(r.alternates ?? []).map((a) => a.trip)];
}

/** a szerver kérésenként legfeljebb 1500 km-t fogad (a pontok közti légvonalak összege) */
const MAX_CROW_KM = Number(process.env.VALHALLA_MAX_CROW_KM) || 1450;

/**
 * Kamion-útvonal irányító pontokon át. Ha a pontok száma vagy a köztük lévő légvonalak összege túllépné a szerver korlátját, az utat
 * egy középső irányító pontnál két kérésre bontjuk, és összefűzzük (a kérés különben hibával térne vissza, és
 * az irányítás nélküli, kerülős út maradna meg).
 */
async function truckRouteVia(locations: VLocation[], v: Vehicle, o: RouteOptions, avoid?: Avoid, light = false): Promise<VTrip> {
  const cum = [0];
  for (let i = 1; i < locations.length; i++) cum.push(cum[i - 1] + crowKm(locations[i - 1], locations[i]));
  const total = cum[cum.length - 1];
  if (total <= MAX_CROW_KM && locations.length <= MAX_LOCATIONS) return (await truckRoute(locations, v, o, 0, avoid, light))[0];
  let cut = -1;
  locations.forEach((l, i) => {
    if (l.type !== "through" || l.heading === undefined) return;
    if (cut < 0 || Math.abs(cum[i] - total / 2) < Math.abs(cum[cut] - total / 2)) cut = i;
  });
  if (cut < 0) return (await truckRoute(locations, v, o, 0, avoid, light))[0];
  const mid: VLocation = { ...locations[cut], type: "break" };
  const [a, b] = await Promise.all([
    truckRouteVia([...locations.slice(0, cut), mid], v, o, avoid, light),
    truckRouteVia([mid, ...locations.slice(cut + 1)], v, o, avoid, light),
  ]);
  return {
    legs: [...a.legs.map((l, i) => (i === a.legs.length - 1 ? { ...l, join: true } : l)), ...b.legs],
    summary: {
      length: a.summary.length + b.summary.length, time: a.summary.time + b.summary.time,
      has_toll: a.summary.has_toll || b.summary.has_toll, has_highway: a.summary.has_highway || b.summary.has_highway, has_ferry: a.summary.has_ferry || b.summary.has_ferry,
    },
  };
}

/**
 * Fölösleges le- és visszahajtások: az út elhagyja az autópályát, majd pár km-en belül ugyanarra tér vissza.
 * Ezt jellemzően egy közeli irányító pont okozza: elágazásnál a párhuzamos pályatestek közül a rosszra illeszkedett
 * (pl. A10 / A24, Dreieck Havelland), és a kamion a megelőző csomópontban le- és visszahajtva jut át rá.
 */
function spurs(t: VTrip): LngLat[][] {
  const out: LngLat[][] = [];
  for (const leg of t.legs) {
    const ms = leg.maneuvers ?? [];
    let coords: LngLat[] | null = null;
    for (let i = 0; i < ms.length; i++) {
      // az E-út száma nem azonosít pályát (több autópályán át folytatódik)
      const names = ms[i].highway ? (ms[i].street_names ?? []).filter((n) => !/^E ?\d/.test(n)) : [];
      if (!names.length) continue;
      let km = 0;
      let off = false;
      for (let k = i + 1; k < ms.length && km < 6; k++) {
        if (ms[k].highway && ms[k].street_names?.some((n) => names.includes(n))) {
          if (off) out.push((coords ??= decodePolyline(leg.shape)).slice(ms[i + 1].begin_shape_index, ms[k].begin_shape_index + 1));
          break;
        }
        // név szerinti, nem autópályás út a kettő között (a puszta fel- / lehajtó, csomóponti ág nem letérés)
        if (!ms[k].highway && ms[k].street_names?.length) off = true;
        km += ms[k].length;
      }
    }
  }
  return out;
}

function bearing(a: [number, number], b: [number, number]): number {
  const toR = Math.PI / 180;
  const y = Math.sin((b[0] - a[0]) * toR) * Math.cos(b[1] * toR);
  const x = Math.cos(a[1] * toR) * Math.sin(b[1] * toR) - Math.sin(a[1] * toR) * Math.cos(b[1] * toR) * Math.cos((b[0] - a[0]) * toR);
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

/**
 * „Iránytű” a kamionos tervezéshez: egy személyautós nyomvonal ugyanazokon a pontokon (megállótól
 * megállóig szakaszokra bontva), és hogy mely pontjaira tehető irányító pont.
 */
export interface GuideLeg { coords: LngLat[]; ok: (i: number) => boolean }
export interface Guide { legs: GuideLeg[]; km: number }

/** irányító pont csak hosszabb autópályás manőver belsejébe kerülhet (a végeitől legalább 1,5 km-re) */
function guideFromTrip(t: VTrip): Guide {
  return {
    km: t.summary.length,
    legs: t.legs.map((leg) => {
      const coords = decodePolyline(leg.shape);
      const ok = new Uint8Array(coords.length);
      for (const m of leg.maneuvers ?? []) {
        if (!m.highway || m.length < 4) continue;
        let d = 0;
        for (let i = m.begin_shape_index; i < m.end_shape_index; i++) {
          d += hav(coords[i], coords[i + 1]);
          if (d > 1.5 && d < m.length - 1.5) ok[i] = 1;
        }
      }
      return { coords, ok: (i: number) => ok[i] === 1 };
    }),
  };
}

/**
 * Iránytű egy kész nyomvonalból (pl. a hosszú fuvarok durva autós útvonala), manőver-adatok nélkül:
 * irányító pont oda kerülhet, ahol a nyomvonal ±1,5 km-en belül alig kanyarodik (autópálya-jelleg).
 */
export function guideFromPath(legs: LngLat[][]): Guide {
  let km = 0;
  const out = legs.map((coords) => {
    const cum = [0];
    for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + hav(coords[i - 1], coords[i]));
    km += cum[cum.length - 1] ?? 0;
    const ok = (i: number) => {
      if (i < 1 || i >= coords.length - 1) return false;
      let a = i;
      while (a > 0 && cum[i] - cum[a] < 1.5) a--;
      let b = i;
      while (b < coords.length - 1 && cum[b] - cum[i] < 1.5) b++;
      if (cum[i] - cum[a] < 1.5 || cum[b] - cum[i] < 1.5) return false;
      const turn = Math.abs(((bearing(coords[a], coords[i]) - bearing(coords[i], coords[b]) + 540) % 360) - 180);
      return turn < 10;
    };
    return { coords, ok };
  });
  return { legs: out, km };
}

/** könnyű autós útvonal ugyanazokon a pontokon: a kamionos tervezés „iránytűje” (hol megy a fő folyosó) */
async function autoGuide(waypoints: Waypoint[], o: RouteOptions, avoid?: Avoid): Promise<Guide | null> {
  if (o.avoidHighways) return null;
  // elsőként a külön (OSRM) szerver nyomvonala: ez adja a legjobb iránytűt, és nem terheli a routing-szerver
  // kérés-keretét. Útdíjmentes tervezésnél nem jó (díjas utakon vezetne) – ott a routing-szerver autós útvonala kell.
  if (!o.avoidTolls) {
    const path = await coarsePath(waypoints, 2500);
    const legs = path && pathLegs(path, waypoints);
    if (legs) return guideFromPath(legs);
  }
  const body = {
    locations: waypoints.map((w) => ({ lat: w.lat, lon: w.lon, radius: w.gate ? 300 : w.via ? 80 : BREAK_RADIUS, type: w.via ? "through" : "break" })),
    costing: "auto",
    costing_options: { auto: { use_tolls: o.avoidTolls ? 0 : 1 } },
    directions_options: { units: "kilometers" },
    ...(avoid?.points.length ? { exclude_locations: avoid.points.slice(0, 50) } : {}),
    ...(avoid?.polygons.length ? { exclude_polygons: avoid.polygons } : {}),
  };
  try {
    return guideFromTrip((await post<{ trip: VTrip }>("/route", body, 12000)).trip);
  } catch {
    return null;
  }
}

/**
 * Irányított kamion-útvonal. A Valhalla hosszú útnál hierarchia-szűrést használ, ezért kihagyhat olyan
 * autópálya-folyosót, ahol a kamionoknak rövid, alacsonyabb rendű sávot kell használniuk (pl. a
 * hegyeshalmi kamionsáv, M1 → A4) – ilyenkor akár 100+ km-es kerülőt ad. Ahol a kamionos és az autós
 * nyomvonal eltér, az autós útvonal autópálya-szakaszaira „through” pontokat teszünk (az eltérő szakasz
 * elejére, végére és közé), és a kamion-útvonalat ezeken át is kiszámoljuk. Csak akkor nyer, ha a
 * routing-szerver szerint is gyorsabb vagy rövidebb.
 */
async function guidedCandidate(waypoints: Waypoint[], v: Vehicle, o: RouteOptions, primary: VTrip, auto: Guide | null, avoid?: Avoid, light = false, forbid?: (p: LngLat) => boolean): Promise<VTrip | null> {
  if (!auto) return null;
  const autoCoords = auto.legs.flatMap((l, i) => (i ? l.coords.slice(1) : l.coords));
  const primaryCoords = tripCoords(primary);
  const shorter = auto.km <= primary.summary.length * 0.985;
  if (!shorter && !diverges(autoCoords, primaryCoords, 6)) return null;
  const primaryThin = thinBy(primaryCoords, 1.5);
  const farFrom = (p: LngLat) => !primaryThin.some((q) => Math.abs(q[1] - p[1]) < 0.2 && Math.abs(q[0] - p[0]) < 0.3 && hav(p, q) < 5);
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

  type Item = { i: number; loc: VLocation; hint?: boolean };
  type Cand = { li: number; i: number; km: number };
  /** az iránytű alkalmas pontjai (~2 km-enként) és az eltérő szakaszok [tól, ig] km-ben, az iránytű mentén */
  const cands: Cand[] = [];
  const runs: { k0: number; k1: number }[] = [];
  const perLeg: Item[][] = [];
  let offset = 0;
  auto.legs.forEach((leg, li) => {
    const coords = leg.coords;
    const items: Item[] = [];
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
    perLeg.push(items);
    let km = 0;
    let since = 2;
    // (ahol az autós nyomvonal No-Go zónán / városi övezeten megy át, az eltérés szándékos: oda nem kerül pont)
    let run: { k0: number; k1: number; zone: boolean } | null = null;
    const close = () => { if (run && !run.zone && run.k1 - run.k0 >= 8) runs.push(run); run = null; };
    for (let i = 0; i < coords.length - 1; i++) {
      const seg = hav(coords[i], coords[i + 1]);
      km += seg;
      since += seg;
      if (since < 2) continue;
      since = 0;
      const a = coords[i];
      const b = coords[i + 1];
      const at = offset + km;
      // irányító pont csak az iránytű szerint alkalmas helyre (autópálya belseje) kerülhet, a felhasználó pontjaitól távol;
      // No-Go zónába / városi teherforgalmi övezetbe nem (az autós nyomvonal átmehet rajta, a kamion nem)
      const nearVia = segs[li].vias.some((w) => Math.abs(w.lat - a[1]) < 0.05 && Math.abs(w.lon - a[0]) < 0.07);
      if (leg.ok(i) && !nearVia && (a[0] !== b[0] || a[1] !== b[1]) && !forbid?.(a)) cands.push({ li, i, km: at });
      if (farFrom(a)) {
        if (run && at - run.k1 <= 6) run.k1 = at;
        else { close(); run = { k0: at, k1: at, zone: false }; }
        if (forbid?.(a)) run.zone = true;
      }
    }
    close();
    offset += km;
  });
  if (!runs.length || !cands.length) return null;

  /**
   * Pontok szakaszonként: egy közvetlenül a szakasz ELŐTT és egy UTÁN (a közös nyomvonalon), belül pedig
   * ~60 km-enként, a két végéhez közel kezdve. Az akadály (pl. határ menti kamionsáv) jellemzően a szakasz
   * elején vagy végén van – ott tér le a kamionos tervezés –, így két közeli pont fogja közre, és a köztük
   * lévő rövid keresés megtalálja az átjárót.
   */
  let room = MAX_LOCATIONS - waypoints.length;
  if (room < 1) return null;
  const nearest = (target: number, lo: number, hi: number): Cand | null => {
    let best: Cand | null = null;
    for (const c of cands) {
      if (c.km < lo || c.km > hi) continue;
      if (!best || Math.abs(c.km - target) < Math.abs(best.km - target)) best = c;
    }
    return best;
  };
  const picks: Cand[] = [];
  const add = (c: Cand | null) => { if (c && picks.length < room && !picks.some((x) => Math.abs(x.km - c.km) < 4)) picks.push(c); };
  const order = [...runs].sort((a, b) => b.k1 - b.k0 - (a.k1 - a.k0));
  // 1. kör: minden szakasz kap elő-, közép- és utópontot (a leghosszabb szakasztól)
  for (const r of order) {
    const len = r.k1 - r.k0;
    add(nearest(r.k0 - 4, r.k0 - 14, r.k0 - 1.5));
    add(nearest(r.k1 + 4, r.k1 + 1.5, r.k1 + 14));
    add(nearest(r.k0 + Math.min(20, len / 2), r.k0, r.k1));
    if (len > 45) add(nearest(r.k1 - 20, r.k0, r.k1));
  }
  // 2. kör: a maradék keret a hosszú szakaszok belsejébe, egyenletesen (legfeljebb ~60 km-es közök)
  // (ha a rövid szakaszok már elvitték a keretet, legfeljebb 4 pont ráadás: a kérést ilyenkor kettébontjuk – a hosszú
  // szakasz közepe különben irányítás nélkül maradna, pl. Prága és Lipcse között)
  if (order[0].k1 - order[0].k0 > 100) room = Math.max(room, Math.min(room + 4, picks.length + 3));
  for (const r of order) {
    const len = r.k1 - r.k0 - 40;
    if (len <= 60) continue;
    const n = Math.min(room - picks.length, Math.ceil(len / 60) - 1);
    for (let j = 1; j <= n; j++) add(nearest(r.k0 + 20 + (len * j) / (n + 1), r.k0, r.k1));
  }
  if (!picks.length) return null;
  const legCoords = auto.legs.map((l) => l.coords);
  const pointOf = (c: Cand) => legCoords[c.li][c.i];
  const build = (use: Cand[], strict = true): VLocation[] => {
    const lists = perLeg.map((items) => [...items]);
    for (const c of use) {
      const a = pointOf(c);
      const b = legCoords[c.li][c.i + 1];
      // szigorú módban csak főbb útra illeszthető (nem a mellette futó szervizútra, nem le- / felhajtóra), legfeljebb 80 m-en belül
      lists[c.li].push({ i: c.i, hint: true, loc: { lat: a[1], lon: a[0], radius: 25, type: "through", heading: bearing(a, b), heading_tolerance: 40, ...(strict ? { search_cutoff: 80, search_filter: { min_road_class: "secondary", exclude_ramp: true } } : {}) } });
    }
    const locations: VLocation[] = [toLocation(waypoints[0])];
    lists.forEach((items, li) => {
      items.sort((x, y) => x.i - y.i);
      locations.push(...items.map((x) => x.loc), toLocation(segs[li].to));
    });
    return locations;
  };
  const locations = build(picks);
  if (DEBUG) console.log("[guided] szakaszok", runs.map((r) => `${r.k0.toFixed(0)}–${r.k1.toFixed(0)} km`).join(", "), "| pontok", picks.map((c) => `${pointOf(c)[1].toFixed(3)},${pointOf(c)[0].toFixed(3)}`).join(" "));
  let trip: VTrip;
  let strict = true;
  try {
    trip = await truckRouteVia(locations, v, o, avoid, light);
  } catch (e) {
    if (DEBUG) console.log("[guided] hiba", String((e as Error).message));
    // valamelyik pont nem illeszthető szigorúan (pl. alsóbbrendű úton van): még egyszer, kötetlen illesztéssel
    if (!/No suitable edges/i.test(String((e as Error).message))) return null;
    strict = false;
    try {
      trip = await truckRouteVia(build(picks, false), v, o, avoid, light);
    } catch {
      return null;
    }
  }
  if (DEBUG) console.log("[guided] ok", trip.summary.length.toFixed(0), "km", (trip.summary.time / 3600).toFixed(2), "h; alap", primary.summary.length.toFixed(0), (primary.summary.time / 3600).toFixed(2), "; autós", auto.km.toFixed(0));
  // rosszul eső irányító pont: ahol a kamion a pont körül kerülőt tesz (le- és visszahajt, visszafordul), mert ott
  // nem követheti az autós nyomvonalat. Ezeket a pontokat elhagyva újratervezünk, és a gyorsabb marad.
  const tc = tripCoords(trip);
  const sp = spurs(trip);
  const bad = picks.filter((c) => localDetour(tc, pointOf(c)) > 1.3 || sp.some((line) => line.some((q) => hav(q, pointOf(c)) < 15)));
  if (DEBUG && bad.length) console.log("[guided] kerülőt okozó pontok:", bad.map((c) => `${pointOf(c)[1].toFixed(3)},${pointOf(c)[0].toFixed(3)}`).join(" "));
  if (bad.length) {
    const rest = picks.filter((c) => !bad.includes(c));
    if (!rest.length) return null;
    try {
      const again = await truckRouteVia(build(rest, strict), v, o, avoid, light);
      if (DEBUG) console.log("[guided] a rossz pontok nélkül", again.summary.length.toFixed(0), "km", (again.summary.time / 3600).toFixed(2), "h");
      if (again.summary.time < trip.summary.time) trip = again;
    } catch { /* marad az első */ }
  }
  return trip;
}

/**
 * Mekkora kerülőt tesz az útvonal a `p` pont (amin áthalad) ±4 km-es környezetében: megtett út / légvonal.
 * Autópályán ~1,0; ha a pont miatt le- és visszahajt vagy megfordul, jóval nagyobb.
 */
function localDetour(coords: LngLat[], p: LngLat): number {
  let j = 0;
  let bd = Infinity;
  for (let i = 0; i < coords.length; i++) {
    const d = (coords[i][0] - p[0]) ** 2 + (coords[i][1] - p[1]) ** 2;
    if (d < bd) { bd = d; j = i; }
  }
  const side = (step: 1 | -1) => {
    let path = 0;
    for (let i = j; i + step >= 0 && i + step < coords.length; i += step) {
      path += hav(coords[i], coords[i + step]);
      const crow = hav(coords[j], coords[i + step]);
      if (crow >= 4) return path / crow;
      if (path > 20) return path / Math.max(crow, 0.5);
    }
    return 1;
  };
  return Math.max(side(1), side(-1));
}

/**
 * Ismert térképhiba áthidalása (mapgaps.ts): ha az autós nyomvonal áthalad egy tévesen kamion-tiltottnak
 * jelölt rövid szakaszon, a kamionos útvonal viszont elkerüli, az utat három részből rakjuk össze:
 * kamionos út a szakasz elé → a rövid szakasz a tiltás figyelmen kívül hagyásával → kamionos út tovább.
 */
async function bridgedCandidate(waypoints: Waypoint[], v: Vehicle, o: RouteOptions, best: VTrip, auto: Guide | null, avoid?: Avoid, light = false): Promise<VTrip | null> {
  if (!auto) return null;
  // a megállók (nem áthaladási pontok) sorszáma a pontlistában: az iránytű li. szakasza a stops[li] és stops[li + 1] között fut
  const stops = waypoints.map((w, i) => ({ w, i })).filter(({ w }) => !w.via).map(({ i }) => i);
  if (stops.length !== auto.legs.length + 1) return null;
  const bestCoords = tripCoords(best);
  for (let li = 0; li < auto.legs.length; li++) {
    const coords = auto.legs[li].coords;
    // a szakaszon lévő összes ismert térképhiba, az iránytű mentén sorban (egy úton több is lehet, pl. Isztambul – Budapest)
    const hits: { gap: (typeof MAP_GAPS)[number]; n: number; a: number; b: number }[] = [];
    for (const gap of MAP_GAPS) {
      const n = nearestOnLine(coords, gap.at);
      if (n.km > 0.15 || n.i < 1 || n.i >= coords.length - 1) continue;
      const turn = Math.abs(((bearing(coords[n.i - 1], coords[n.i + 1]) - gap.heading + 540) % 360) - 180);
      if (turn > 60) continue;
      // a szakasz előtt / után ~3 km-rel, az autós nyomvonalon
      let a = n.i;
      for (let d = 0; a > 1 && d < 3; a--) d += hav(coords[a - 1], coords[a]);
      let b = n.i;
      for (let d = 0; b < coords.length - 2 && d < 3; b++) d += hav(coords[b], coords[b + 1]);
      // a kamionos útvonal a hiba után is az iránytűn halad: átjutott, nincs teendő
      if (nearestOnLine(bestCoords, coords[b]).km < 0.1) continue;
      hits.push({ gap, n: n.i, a, b });
    }
    if (!hits.length) continue;
    hits.sort((x, y) => x.n - y.n);
    // egymásba érő hibák (ugyanaz az átkelő kétszer) közül csak az első marad
    const gaps = hits.filter((h, k) => k === 0 || h.a > hits[k - 1].b);
    const cut = (i: number): Waypoint => ({ lat: coords[i][1], lon: coords[i][0], label: "", split: bearing(coords[i], coords[i + 1]) });
    // a szakasz áthaladási pontjai abba a darabba kerülnek, amelyikbe az iránytűn esnek
    const vias = [] as { w: Waypoint; i: number }[];
    for (let k = stops[li] + 1; k < stops[li + 1]; k++) vias.push({ w: waypoints[k], i: nearestOnLine(coords, [waypoints[k].lon, waypoints[k].lat]).i });
    const pieces: { pts: Waypoint[]; bridge: boolean }[] = [];
    let from: Waypoint[] = waypoints.slice(0, stops[li] + 1);
    let lo = -1;
    for (const g of gaps) {
      const A = cut(g.a);
      const B = cut(g.b);
      pieces.push({ pts: [...from, ...vias.filter((x) => x.i > lo && x.i < g.n).map((x) => x.w), A], bridge: false });
      pieces.push({ pts: [A, B], bridge: true });
      from = [B];
      lo = g.n - 1;
    }
    pieces.push({ pts: [...from, ...vias.filter((x) => x.i > lo).map((x) => x.w), ...waypoints.slice(stops[li + 1])], bridge: false });
    try {
      const parts = (await Promise.all(pieces.map((pc) => (pc.bridge
        ? truckRoute(pc.pts.map(toLocation), v, o, 0, undefined, light, true)
        : truckRoute(pc.pts.map(toLocation), v, o, 0, avoid, light))))).map(([t]) => t);
      const trip: VTrip = {
        legs: parts.flatMap((p, k) => p.legs.map((l, i) => (k < parts.length - 1 && i === p.legs.length - 1 ? { ...l, join: true } : l))),
        summary: { ...parts[0].summary, length: parts.reduce((s, p) => s + p.summary.length, 0), time: parts.reduce((s, p) => s + p.summary.time, 0), has_toll: parts.some((p) => p.summary.has_toll), has_highway: parts.some((p) => p.summary.has_highway), has_ferry: parts.some((p) => p.summary.has_ferry) },
      };
      if (DEBUG) console.log(`[bridge] ${gaps.map((g) => g.gap.name).join(" + ")}: ${trip.summary.length.toFixed(0)} km ${(trip.summary.time / 3600).toFixed(2)} h (${parts.map((p) => p.summary.length.toFixed(0)).join(" + ")}); eddig ${best.summary.length.toFixed(0)} km ${(best.summary.time / 3600).toFixed(2)} h`);
      // a rövid áthidaló rész nem lehet kerülő (ha az, a hely mégsem járható így)
      if (parts.some((p, k) => pieces[k].bridge && p.summary.length > 12)) return null;
      return trip;
    } catch (e) {
      if (DEBUG) console.log("[bridge] hiba", String((e as Error).message));
      return null;
    }
  }
  return null;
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
  opts: { alternates?: boolean; light?: boolean; blocked?: BorderCrossing[]; guide?: Guide | null } = {},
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

  // az autós „iránytű” a kamionos tervezéssel párhuzamosan fut
  // (a városi kapukkal bővített pontsorhoz a kész iránytű szakaszai nem illeszkednének: ilyenkor is újat kérünk)
  // (húzás közbeni előnézetnél nincs iránytű: ott a gyors válasz számít, a végleges számítás úgyis pontosít)
  const autoP = opts.light ? Promise.resolve(null) : opts.guide !== undefined && waypoints === userWps
    ? Promise.resolve(opts.guide)
    : autoGuide(waypoints, o, { points: [...avoid.points], polygons: avoid.polygons });
  const tR = Date.now();
  let trips = await truckRoute(locs, v, o, alternates, avoid, opts.light);
  if (DEBUG) console.log(`[route] kamion ${Date.now() - tR} ms`);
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
  {
    const auto = await autoP;
    const tG = Date.now();
    if (DEBUG) console.log(`[route] autós iránytű megvan ${tG - tR} ms`);
    const forbid = (p: LngLat) => cityZ.some((x) => inCity(x.c, p)) || zones.some((z) => !skip.has(z.id) && (z.country ? countryAt(p) === z.country : inZone(z, p)));
    // sorrend: menetidő + 30 mp / km. A routing-szerver ideje a kamion valós (lassabb) autópálya-tempójánál
    // optimistább, így a pár perccel „gyorsabb”, de tíz km-ekkel hosszabb út a valóságban lassabb és drágább is.
    const score = (t: VTrip) => t.summary.time + t.summary.length * 30;
    const byTime = () => { trips = trips.map((t, i) => ({ t, i })).sort((a, b) => score(a.t) - score(b.t) || a.i - b.i).map((x) => x.t); };
    // ismert térképhiba az iránytűn: az áthidalás az első (ha sikerül, az irányított tervezés már nem kell)
    const bridged = await bridgedCandidate(waypoints, v, o, trips[0], auto, avoid, opts.light);
    const bridgedOk = !!bridged && score(bridged) < score(trips[0]) && (!guarded || (await clean(bridged)));
    if (bridged && bridgedOk) { trips.push(bridged); byTime(); }
    const extra = bridgedOk ? null : await guidedCandidate(waypoints, v, o, trips[0], auto, avoid, opts.light, forbid);
    if (DEBUG) console.log(`[route] irányított ${Date.now() - tG} ms`);
    // csak akkor nyer, ha a routing-szerver szerint is gyorsabb, vagy érdemben rövidebb az alapútvonalnál
    const better = !!extra && (extra.summary.time < trips[0].summary.time || extra.summary.length < trips[0].summary.length * 0.985);
    if (extra && better && !trips.some((t) => similar(t, extra))) {
      const ok = !guarded || (await clean(extra));
      if (ok) trips.push(extra);
      else if (DEBUG) console.log("[guided] elvetve: No-Go zónát / lezárt átkelőt érint");
    }
    // a leggyorsabb elöl (ez lesz a fő útvonal)
    byTime();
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
        "edge.bridge",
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

/**
 * Magasságprofil: a megadott pontok ([lng,lat]) tengerszint feletti magassága (m). Egyetlen kérés.
 * A null azt jelenti, hogy az adott ponton nincs magasságadat.
 */
export async function heights(points: LngLat[]): Promise<(number | null)[]> {
  const res = await post<{ height?: (number | null)[] }>("/height", { shape: points.map(([lon, lat]) => ({ lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5 })) }, 15000);
  return res.height ?? [];
}

