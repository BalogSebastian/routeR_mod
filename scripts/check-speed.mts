import { planRoutes } from "../src/lib/planner";
import { STATS } from "../src/lib/valhalla";
import { DEFAULT_COSTS } from "../src/lib/presets";
const vehicle = { weight: 40, axleLoad: 11.5, height: 4, width: 2.55, length: 16.5, axles: 5, euro: "euro6", hazmat: false, consumption: 30 };
const CASES: Record<string, [number, number][]> = {
  "Budapest–Győr": [[47.4979, 19.0402], [47.6875, 17.6504]],
  "Budapest–München": [[47.4979, 19.0402], [48.1351, 11.582]],
  "Debrecen–Hamburg": [[47.5316, 21.6273], [53.5511, 9.9937]],
  "Budapest–Madrid": [[47.4979, 19.0402], [40.4168, -3.7038]],
  "München–Budapest (vissza)": [[48.1351, 11.582], [47.4979, 19.0402]],
  "Győr–Bécs": [[47.6875, 17.6504], [48.2082, 16.3738]],
  "Szeged–Milánó": [[46.253, 20.148], [45.4642, 9.19]],
  "Varsó–Lisszabon": [[52.2297, 21.0122], [38.7223, -9.1393]],
  "Kecskemét–Rotterdam–Calais (3 pont)": [[46.9062, 19.6913], [51.9244, 4.4777], [50.9513, 1.8587]],
};
const only = process.argv[2];
for (const [name, pts] of Object.entries(CASES)) {
  if (only && !name.toLowerCase().includes(only.toLowerCase())) continue;
  for (const k of Object.keys(STATS)) delete STATS[k];
  const waypoints = pts.map(([lat, lon], i) => ({ lat, lon, label: `P${i}` }));
  const t = Date.now();
  try {
    const ev: string[] = [];
    const { routes } = await planRoutes({ waypoints, vehicle, costs: DEFAULT_COSTS, options: { avoidTolls: false, avoidHighways: false, departure: "2027-01-12T06:00" } } as never, (e) => ev.push(`${e.type} ${((Date.now() - t) / 1000).toFixed(1)}s${"route" in e ? ` (${e.route.distanceKm.toFixed(0)} km, ${(e.route.drivingMin / 60).toFixed(1)} h, ${e.route.tollTotalEur.toFixed(0)} €)` : ""}`));
    console.log("   ", ev.join(" → "));
    console.log(`### ${name}: ${((Date.now() - t) / 1000).toFixed(1)} s; ${routes.length} útvonal; ${routes.map((r) => `${r.distanceKm.toFixed(0)} km ${(r.drivingMin / 60).toFixed(1)} h ${r.tollTotalEur.toFixed(0)} € ${r.tollAccuracy}`).join(" | ")}`, JSON.stringify(STATS));
  } catch (e) { console.log(`### ${name}: HIBA ${((Date.now() - t) / 1000).toFixed(1)} s`, (e as Error).message); }
}
