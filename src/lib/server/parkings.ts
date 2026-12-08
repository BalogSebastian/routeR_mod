import data from "@/data/parkings.json";

/** [lat, lon, fajta(0 kamion, 1 pihenő, 2 szolgáltató), név, férőhely, díj, őrzött, üzemeltető, wc, diesel] */
type Row = [number, number, number, string, string, string, string, string, string, string];
const ROWS = data as unknown as Row[];
const KINDS = ["truck", "rest", "services"] as const;
const NAMES = ["Kamionparkoló", "Pihenőhely", "Szolgáltató terület"];

/** egyszerű rács-index (0,5°-os cellák): a körzetkeresés így mikroszekundumos */
const CELL = 0.5;
const grid = new Map<string, Row[]>();
for (const r of ROWS) {
  const k = `${Math.floor(r[0] / CELL)}:${Math.floor(r[1] / CELL)}`;
  (grid.get(k) ?? grid.set(k, []).get(k)!).push(r);
}

export const parkingCount = ROWS.length;

/** a dataset lefedi-e a pontot (van-e a közelében – ~100 km – bármilyen adat) */
export function hasCoverage(lat: number, lon: number): boolean {
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (grid.get(`${Math.floor(lat / CELL) + dy}:${Math.floor(lon / CELL) + dx}`)?.length) return true;
  }
  return false;
}

export function parkingsNear(lat: number, lon: number, radiusKm: number) {
  const k = Math.cos((lat * Math.PI) / 180);
  const dLat = radiusKm / 110.57, dLon = radiusKm / (111.32 * k);
  const out: GeoJSON.Feature[] = [];
  for (let cy = Math.floor((lat - dLat) / CELL); cy <= Math.floor((lat + dLat) / CELL); cy++) {
    for (let cx = Math.floor((lon - dLon) / CELL); cx <= Math.floor((lon + dLon) / CELL); cx++) {
      for (const r of grid.get(`${cy}:${cx}`) ?? []) {
        const distKm = Math.hypot((r[1] - lon) * 111.32 * k, (r[0] - lat) * 110.57);
        if (distKm > radiusKm) continue;
        out.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: [r[1], r[0]] },
          properties: {
            kind: KINDS[r[2]], distKm: Math.round(distKm * 10) / 10, name: r[3] || NAMES[r[2]],
            capacity: r[4] || null, fee: r[5] || null, supervised: r[6] || null, operator: r[7] || null, toilets: r[8] || null, fuel: r[9] || null,
          },
        });
      }
    }
  }
  return out.sort((a, b) => (a.properties!.distKm as number) - (b.properties!.distKm as number));
}

export interface ParkingRow { lat: number; lon: number; kind: (typeof KINDS)[number]; name: string; capacity: string | null; fee: string | null; supervised: string | null; operator: string | null }
const toRow = (r: Row): ParkingRow => ({ lat: r[0], lon: r[1], kind: KINDS[r[2]], name: r[3] || NAMES[r[2]], capacity: r[4] || null, fee: r[5] || null, supervised: r[6] || null, operator: r[7] || null });

/** a téglalapba eső helyek (a térkép parkoló-rétegéhez) */
export function parkingsInBox(s: number, w: number, n: number, e: number, limit = 800): ParkingRow[] {
  const out: ParkingRow[] = [];
  for (let cy = Math.floor(s / CELL); cy <= Math.floor(n / CELL); cy++) {
    for (let cx = Math.floor(w / CELL); cx <= Math.floor(e / CELL); cx++) {
      for (const r of grid.get(`${cy}:${cx}`) ?? []) {
        if (r[0] < s || r[0] > n || r[1] < w || r[1] > e) continue;
        out.push(toRow(r));
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

/** egy útvonal-szakasz ([lng,lat] pontok) mentén, legfeljebb radiusKm távolságra lévő helyek */
export function parkingsAlong(line: [number, number][], radiusKm: number): ParkingRow[] {
  if (line.length < 2) return [];
  const k = Math.cos((line[0][1] * Math.PI) / 180);
  const X = (lon: number) => lon * 111.32 * k, Y = (lat: number) => lat * 110.57;
  // ritkítás: ~250 m-nél sűrűbb pontok nem kellenek
  const pts: [number, number][] = [[X(line[0][0]), Y(line[0][1])]];
  for (let i = 1; i < line.length; i++) {
    const p: [number, number] = [X(line[i][0]), Y(line[i][1])], q = pts[pts.length - 1];
    if (i === line.length - 1 || Math.hypot(p[0] - q[0], p[1] - q[1]) >= 0.25) pts.push(p);
  }
  const cells = new Set<string>();
  const dLat = radiusKm / 110.57, dLon = radiusKm / (111.32 * k);
  for (const [lon, lat] of line) {
    for (const la of [lat - dLat, lat + dLat]) for (const lo of [lon - dLon, lon + dLon]) cells.add(`${Math.floor(la / CELL)}:${Math.floor(lo / CELL)}`);
  }
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const out: ParkingRow[] = [];
  for (const c of cells) {
    for (const r of grid.get(c) ?? []) {
      const px = X(r[1]), py = Y(r[0]);
      if (px < x0 - radiusKm || px > x1 + radiusKm || py < y0 - radiusKm || py > y1 + radiusKm) continue;
      for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
        const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
        if (Math.hypot(px - ax - t * dx, py - ay - t * dy) <= radiusKm) { out.push(toRow(r)); break; }
      }
    }
  }
  return out;
}
