// Térképhiba-kereső: ahol az OSM a határon átmenő autópályán / gyorsúton tiltja a kamiont (hgv=no), ott összeveti
// a kamionos és az autós távot. A ⚠ sorokat ellenőrzés után a src/lib/mapgaps.ts-be kell felvenni.
// Futtatás: előbb töltsd le Overpassról a way[highway~"^(motorway|trunk)$"][hgv=no] elemeket (out geom tags) egy json-ba,
// majd: npx tsx scripts/gap-scan.mts <fájl.json>   (kb. 3 perc, a nyilvános Valhalla 1 kérés/mp korlátja miatt)
import { readFileSync } from "node:fs";
import { countryAt } from "../src/lib/countries";
type G = { lat: number; lon: number };
const els = JSON.parse(readFileSync(process.argv[2], "utf8")).elements as { id: number; geometry: G[]; tags: Record<string, string> }[];
const R = Math.PI / 180;
const off = (p: [number, number], h: number, km: number): [number, number] => [p[0] + (Math.sin(h * R) * km) / (111.32 * Math.cos(p[1] * R)), p[1] + (Math.cos(h * R) * km) / 110.57];
const dist = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * 111.32 * Math.cos(a[1] * R), (a[1] - b[1]) * 110.57);
const ways = els.filter((e) => e.tags.oneway === "yes" || e.tags.highway === "motorway").map((e) => {
  const g = e.geometry, a = g[0], b = g[g.length - 1], m = g[g.length >> 1];
  const h = (Math.atan2((b.lon - a.lon) * Math.cos(a.lat * R), b.lat - a.lat) / R + 360) % 360;
  return { id: e.id, ref: e.tags.ref ?? "", m: [m.lon, m.lat] as [number, number], h };
});
const clusters: { ways: typeof ways; m: [number, number]; h: number }[] = [];
for (const w of ways) {
  const c = clusters.find((c) => dist(c.m, w.m) < 2.5 && Math.abs(((c.h - w.h + 540) % 360) - 180) < 60);
  if (c) c.ways.push(w); else clusters.push({ ways: [w], m: w.m, h: w.h });
}
const border = clusters.map((c) => ({ c, a: countryAt(off(c.m, c.h, -8)), b: countryAt(off(c.m, c.h, 8)) })).filter((x) => x.a && x.b && x.a !== x.b);
console.log(`${ways.length} pályadarab, ${clusters.length} csoport, ebből határon ${border.length}`);
const route = async (costing: string, p1: [number, number], p2: [number, number]) => {
  const body = { locations: [p1, p2].map(([lon, lat]) => ({ lat, lon, radius: 300 })), costing, units: "kilometers", directions_type: "none", costing_options: { truck: { weight: 40, axle_load: 11.5, height: 4, width: 2.55, length: 16.5, axle_count: 5 } } };
  for (let k = 0; k < 4; k++) {
    const r = await fetch("https://valhalla1.openstreetmap.de/route", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    await new Promise((r) => setTimeout(r, 1100));
    if (r.status === 429) { await new Promise((r) => setTimeout(r, 4000)); continue; }
    const j = await r.json();
    return j.trip ? (j.trip.summary.length as number) : -1;
  }
  return -2;
};
for (const { c, a, b } of border) {
  const p1 = off(c.m, c.h, -6), p2 = off(c.m, c.h, 6);
  const car = await route("auto", p1, p2);
  if (car < 0 || car > 25) { console.log(`?  ${a}>${b} ${c.ways[0].ref} autó ${car.toFixed(0)} – kihagyva [${c.m.map((x) => x.toFixed(4))}]`); continue; }
  const truck = await route("truck", p1, p2);
  console.log(`${truck < 0 || truck > car + 12 ? "⚠ " : "ok"} ${a}>${b} ${c.ways[0].ref.padEnd(8)} autó ${car.toFixed(0)} kamion ${truck.toFixed(0)}  at [${c.ways[c.ways.length >> 1].m.map((x) => x.toFixed(5))}] irány ${c.h.toFixed(0)} (${c.ways.length} db)`);
}
