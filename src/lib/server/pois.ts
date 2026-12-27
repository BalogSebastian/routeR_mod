import data from "@/data/pois.json";
import parkData from "@/data/parkings.json";
import type { CamPoi, FuelPoi, ParkPoi, PoiData } from "@/lib/pois";
import { countryAt } from "@/lib/countries";

const CAM_HIDDEN = new Set(["CH", "FR"]);

/**
 * Előre épített európai benzinkút- és traffipax-adatbázis (OpenStreetMap), rács-indexszel:
 * az útvonal menti keresés így azonnali, és nem függ külső szolgáltatástól.
 */
type FuelRow = [number, number, number, number, string];
type CamRow = [number, number, number, number];
const D = data as unknown as { built: string; brands: string[]; fuel: FuelRow[]; cams: CamRow[] };

const CELL = 0.25;
const key = (lat: number, lon: number) => `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`;
function index<T extends [number, number, ...unknown[]]>(rows: T[]) {
  const g = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r[0], r[1]);
    (g.get(k) ?? g.set(k, []).get(k)!).push(r);
  }
  return g;
}
/** [lat, lon, fajta(0 kamion, 1 pihenő, 2 szolgáltató), név, férőhely, díj, őrzött, …] */
type ParkRow = [number, number, number, string, string, string, string, string, string, string];
const PARK_KINDS = ["truck", "rest", "services"] as const;
const parkGrid = index(parkData as unknown as ParkRow[]);
const fuelGrid = index(D.fuel);
const camGrid = index(D.cams);
export const poiCounts = { fuel: D.fuel.length, cams: D.cams.length, built: D.built };

const KM_LAT = 110.57;
const kmLon = (lat: number) => 111.32 * Math.cos((lat * Math.PI) / 180);

/**
 * Az útvonal ([lng,lat] pontok) mentén lévő kutak (fuelKm-en belül) és traffipaxok (camKm-en belül),
 * az útvonal menti km-pozícióval, távolsággal és oldallal.
 */
export function poisAlong(line: [number, number][], fuelKm: number, camKm: number, parkKm = 1.2): PoiData {
  if (line.length < 2) return { fuel: [], cams: [], parks: [], built: D.built };
  // az útvonal km-szelvényezése és a szakaszok finom rácsa (0,05° ≈ 4–5 km): egy ponthoz csak a közeli szakaszokat nézzük
  const cum = new Float64Array(line.length);
  const SEG = 0.05;
  const segs = new Map<string, number[]>();
  const big = new Set<string>();
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1];
    const [bx, by] = line[i];
    cum[i] = cum[i - 1] + Math.hypot((bx - ax) * kmLon((ay + by) / 2), (by - ay) * KM_LAT);
    const x0 = Math.floor(Math.min(ax, bx) / SEG), x1 = Math.floor(Math.max(ax, bx) / SEG);
    const y0 = Math.floor(Math.min(ay, by) / SEG), y1 = Math.floor(Math.max(ay, by) / SEG);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const k = `${y}:${x}`;
      (segs.get(k) ?? segs.set(k, []).get(k)!).push(i);
    }
    const pad = Math.max(fuelKm, camKm, parkKm) / 80;
    for (const la of [ay - pad, ay + pad]) for (const lo of [ax - pad * 1.6, ax + pad * 1.6]) big.add(key(la, lo));
  }
  /** a ponthoz legközelebbi útvonal-hely: távolság (km), km-szelvény, oldal */
  const nearest = (lat: number, lon: number, maxKm: number) => {
    const kx = kmLon(lat);
    const cy = Math.floor(lat / SEG), cx = Math.floor(lon / SEG);
    let best = Infinity, at = 0, side: "l" | "r" = "r";
    const seen = new Set<number>();
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      for (const i of segs.get(`${cy + dy}:${cx + dx}`) ?? []) {
        if (seen.has(i)) continue;
        seen.add(i);
        const ax = (line[i - 1][0] - lon) * kx, ay = (line[i - 1][1] - lat) * KM_LAT;
        const bx = (line[i][0] - lon) * kx, by = (line[i][1] - lat) * KM_LAT;
        const dx2 = bx - ax, dy2 = by - ay, l2 = dx2 * dx2 + dy2 * dy2;
        const t = l2 ? Math.max(0, Math.min(1, -(ax * dx2 + ay * dy2) / l2)) : 0;
        const px = ax + t * dx2, py = ay + t * dy2;
        const d = Math.hypot(px, py);
        if (d < best) {
          best = d;
          at = cum[i - 1] + t * (cum[i] - cum[i - 1]);
          // a pont a szakasz irányához képest: keresztszorzat előjele (a pont az origó)
          side = dx2 * -ay - dy2 * -ax > 0 ? "l" : "r";
        }
      }
    }
    return best <= maxKm ? { d: best, km: at, side } : null;
  };
  const fuel: FuelPoi[] = [];
  const cams: CamPoi[] = [];
  const parks: ParkPoi[] = [];
  for (const k of big) {
    for (const r of parkGrid.get(k) ?? []) {
      const n = nearest(r[0], r[1], parkKm);
      if (n) parks.push({ lat: r[0], lon: r[1], kind: PARK_KINDS[r[2]] ?? "truck", name: r[3], capacity: r[4], fee: r[5], supervised: r[6], km: Math.round(n.km * 10) / 10, d: Math.round(n.d * 1000), side: n.side });
    }
    for (const r of fuelGrid.get(k) ?? []) {
      const n = nearest(r[0], r[1], fuelKm);
      if (n) fuel.push({ lat: r[0], lon: r[1], brand: r[2] >= 0 ? D.brands[r[2]] : "", name: r[4], flags: r[3], km: Math.round(n.km * 10) / 10, d: Math.round(n.d * 1000), side: n.side, cc: countryAt([r[1], r[0]]) ?? "" });
    }
    for (const r of camGrid.get(k) ?? []) {
      const n = nearest(r[0], r[1], camKm);
      // Svájcban és Franciaországban a pontos traffipax-helyek jelzése tilos – ott nem mutatjuk
      if (n && !CAM_HIDDEN.has(countryAt([r[1], r[0]]) ?? "")) cams.push({ lat: r[0], lon: r[1], v: r[2], kind: r[3] === 1 ? 1 : 0, km: Math.round(n.km * 10) / 10 });
    }
  }
  fuel.sort((a, b) => a.km - b.km);
  cams.sort((a, b) => a.km - b.km);
  parks.sort((a, b) => a.km - b.km);
  // a két irány kamerái (ugyanaz a mérőhely, pl. kapu a két pályatest fölött) egy pontként jelenjenek meg
  const merged: CamPoi[] = [];
  for (const c of cams) {
    const last = merged[merged.length - 1];
    if (last && c.km - last.km < 0.35) {
      if (c.kind === 1) last.kind = 1;
      if (c.v && (!last.v || c.v < last.v)) last.v = c.v;
      continue;
    }
    merged.push(c);
  }
  return { fuel, cams: merged, parks, built: D.built };
}

export interface StationQuery { w: number; s: number; e: number; n: number; zoom: number; brands: string[]; mask: number }
/** a térképnézetben lévő kutak: ha kevés van, egyenként; ha sok, rácsba összevonva (darabszám) */
export function stationsIn(q: StationQuery, max = 600): { points: Omit<FuelPoi, "km" | "d" | "side">[]; clusters: [number, number, number][]; total: number } {
  const want = q.brands.length ? new Set(q.brands.map((b) => D.brands.indexOf(b))) : null;
  const cell = (62 * 360) / (512 * 2 ** q.zoom);
  const hits: FuelRow[] = [];
  const cl = new Map<string, [number, number, number]>();
  let total = 0;
  const visit = (r: FuelRow) => {
    if (r[0] < q.s || r[0] > q.n || r[1] < q.w || r[1] > q.e) return;
    if (want && !want.has(r[2])) return;
    if ((r[3] & q.mask) !== q.mask) return;
    total++;
    if (hits.length < max) hits.push(r);
    const k = `${Math.floor(r[0] / (cell * 0.65))}:${Math.floor(r[1] / cell)}`;
    const c = cl.get(k);
    if (c) { c[0] += r[0]; c[1] += r[1]; c[2]++; } else cl.set(k, [r[0], r[1], 1]);
  };
  const y0 = Math.floor(q.s / CELL), y1 = Math.floor(q.n / CELL), x0 = Math.floor(q.w / CELL), x1 = Math.floor(q.e / CELL);
  if ((y1 - y0 + 1) * (x1 - x0 + 1) < fuelGrid.size) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) fuelGrid.get(`${y}:${x}`)?.forEach(visit);
  } else D.fuel.forEach(visit);
  if (total > max) return { points: [], clusters: [...cl.values()].map(([a, b, n]) => [a / n, b / n, n]), total };
  return { total, clusters: [], points: hits.map((r) => ({ lat: r[0], lon: r[1], brand: r[2] >= 0 ? D.brands[r[2]] : "", name: r[4], flags: r[3], cc: countryAt([r[1], r[0]]) ?? "" })) };
}

/** a kútláncok az állomásaik számával (a legnagyobbtól) */
export const brandList: [string, number][] = (() => {
  const n = new Array<number>(D.brands.length).fill(0);
  for (const r of D.fuel) if (r[2] >= 0) n[r[2]]++;
  return D.brands.map((b, i) => [b, n[i]] as [string, number]).sort((a, b) => b[1] - a[1]);
})();
