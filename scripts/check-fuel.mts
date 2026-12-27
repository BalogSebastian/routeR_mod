/** A tankolási terv önellenőrzése (hálózat nélkül): npx tsx scripts/check-fuel.mts */
import { FUEL_PREF_DEFAULTS, favsAlong, planFuel, stationId, type FuelFav, type FuelPlan, type FuelPrefs } from "../src/lib/fuelprefs";
import { FERRIES, inScandinavia, swedenCrossing, swedenFerryOf, withSwedenFerry } from "../src/lib/ferries";
import { dieselNet } from "../src/lib/pois";
import { cumulative } from "../src/lib/schedule";
import type { LngLat, Waypoint } from "../src/lib/types";

let bad = 0;
const ok = (name: string, cond: boolean, info = "") => { if (!cond) bad++; console.log(`${cond ? "✓" : "✗"} ${name}${info ? `  (${info})` : ""}`); };

// kb. 1300 km-es egyenes: Budapest → Rostock környéke, sűrű pontokkal
const A: LngLat = [19.04, 47.5], B: LngLat = [12.1, 57.5];
const geometry: LngLat[] = Array.from({ length: 1301 }, (_, i) => [A[0] + ((B[0] - A[0]) * i) / 1300, A[1] + ((B[1] - A[1]) * i) / 1300]);
const cum = cumulative(geometry), len = cum[cum.length - 1];
const L30 = 0.3;
const mk = (ferry?: [number, number]) => {
  const fkm = ferry ? (ferry[1] - ferry[0]) * len : 0;
  return { geometry, distanceKm: len, roadKm: len - fkm, fuelLiters: (len - fkm) * L30, ferries: ferry ? [{ f0: ferry[0], f1: ferry[1] }] as never : [] };
};
const at = (km: number, o: Partial<FuelFav> = {}, off = 0): FuelFav => {
  const i = Math.min(1300, Math.round((km / len) * 1300));
  const lon = geometry[i][0] + off, lat = geometry[i][1];
  return { id: stationId(lat, lon), lat, lon, brand: "MOL", name: `${km}. km`, cc: "CZ", flags: 0, ...o };
};
const prefs = (o: Partial<FuelPrefs>): FuelPrefs => ({ ...FUEL_PREF_DEFAULTS, tank: 600, ...o });
type Extra = { ferry?: [number, number]; pins?: string[]; bans?: string[]; level?: number; pois?: Parameters<typeof planFuel>[0]["pois"] };
const run = (p: FuelPrefs, x: Extra = {}) => {
  const route = mk(x.ferry);
  return planFuel({ route, consumption: 30, prefs: p, levelPct: x.level ?? 100, basePrice: 1.45, own: favsAlong(route, p.stations, p.detourKm), pois: x.pois ?? null, pins: x.pins ?? [], bans: x.bans ?? [] });
};
const names = (p: FuelPlan | null) => p?.stops.map((s) => `${s.station.source}@${Math.round(s.station.km)}`).join(" ") ?? "nincs";
/** a tank sehol sem mehet a tartalék alá */
const feasible = (p: FuelPlan, ferry?: [number, number]) => {
  const burn = (km: number) => (ferry ? km - Math.max(0, Math.min(km, ferry[1] * len) - ferry[0] * len) : km);
  let pos = 0, reach = p.rangeKm;
  for (const s of [...p.stops.map((x) => x.station.km), len]) { if (burn(s) - pos > reach + 0.5) return false; pos = burn(s); reach = p.fullKm; }
  return true;
};
const near = (a: number, b: number, e = 0.02) => Math.abs(a - b) <= e;
console.log(`út ${len.toFixed(0)} km, tele tank ${(600 * 0.9 / 0.3).toFixed(0)} km`);

// 600 l, 30 l/100 → 1800 km hatótáv: nincs szükség tankolásra
let p = run(prefs({ stations: [at(500)] }));
ok("tele tankkal elég: nincs megálló", p?.stops.length === 0, names(p));
ok("megálló nélkül az alapár számít", !!p && near(p.avgPrice, 1.45));

// 300 l → 900 km
const S = [at(300, { price: 1.2 }), at(700, { price: 1.3 }), at(860, { price: 1.6 })];
p = run(prefs({ tank: 300, stations: S }));
ok("egy megálló, saját kútnál", p?.stops.length === 1 && p.stops[0].station.source === "own", names(p));
ok("a tank végig elég", !!p && feasible(p));
{
  const s = p!.stops[0];
  const want = s.station.burn * L30 * 1.45 + (len - s.station.burn) * L30 * ((s.liters * s.price + (300 - s.liters) * 1.45) / 300);
  ok("a költség a kevert literárral áll össze", near(p!.costEur, want, 1), `${p!.costEur.toFixed(1)} ~ ${want.toFixed(1)}`);
  ok("betöltött liter = az addig elégetett", near(s.liters, s.station.burn * L30, 0.5), s.liters.toFixed(0));
}
const swap = run(prefs({ tank: 300, stations: S }), { pins: [S[2].id] });
ok("rögzített kút bekerül", !!swap?.stops.some((x) => x.station.id === S[2].id && x.pinned), names(swap));
const banned = run(prefs({ tank: 300, stations: S }), { bans: [p!.stops[0].station.id] });
ok("kizárt kút kimarad", !!banned && banned.stops.every((x) => x.station.id !== p!.stops[0].station.id) && feasible(banned), names(banned));
ok("cserélhető kutak felsorolva", p!.stops[0].options.length === 2);

// a saját kút túl messze van az úttól
p = run(prefs({ tank: 300, detourKm: 5, stations: [at(700, {}, 0.4)] }));
ok("a letérési korláton túli kút nem számít", p?.stops[0]?.station.source === "gap", names(p));

// idegen kút csak akkor, ha a sajáttal nem ér el odáig; az olcsó idegen sem előzi meg a sajátot
const poi = (km: number, brand: string, cc: string) => { const f = at(km, { brand, cc }); return { lat: f.lat, lon: f.lon, brand, name: "", flags: 1, km, d: 100, side: "r" as const, cc }; };
p = run(prefs({ tank: 300, stations: [at(700, { cc: "DE", price: 1.9 })] }), { pois: [poi(690, "Orlen", "PL"), poi(400, "Orlen", "PL")] });
ok("a megszokott kút megelőzi az olcsóbb idegent", p?.stops.length === 1 && p.stops[0].station.source === "own", names(p));
p = run(prefs({ tank: 150, stations: [at(300)] }), { pois: [200, 420, 600, 640, 700, 950, 1000, 1100].map((k) => poi(k, "Orlen", "PL")) });
ok("ahová a saját kút nem elég, ott pótkút", !!p && p.stops.some((x) => x.station.source === "own") && p.stops.some((x) => x.station.source === "other") && feasible(p) && !p.stops.some((x) => x.station.source === "gap"), names(p));

p = run(prefs({ tank: 600 }), { level: 60, pois: [90, 300, 500, 700, 850].map((k) => poi(k, "Orlen", "PL")) });
ok("nem áll meg fölöslegesen korán, kevés literért", !!p && p.stops.length === 1 && p.stops[0].station.km > 280, names(p));

// kútlánc, kedvezménnyel
p = run(prefs({ tank: 300, brands: [{ name: "Shell", cents: 10 }] }), { pois: [poi(650, "Orlen", "PL"), poi(720, "Shell", "PL")] });
ok("a kedvelt lánc kútja nyer", p?.stops[0]?.station.source === "brand", names(p));
ok("a lánc ára: átlag − kedvezmény", !!p && near(p.stops[0].price, dieselNet("PL")! - 0.1, 1e-6), p?.stops[0].price.toFixed(3));

// a kompon nem fogy gázolaj: 300 l + 500 km komp mellett nem kell tankolni
p = run(prefs({ tank: 300, stations: [at(700)] }), { ferry: [0.4, 0.8] });
ok("a kompszakasz nem fogyaszt", p?.stops.length === 0, names(p));
p = run(prefs({ tank: 150, stations: [at(300), at(1000), at(400)] }), { ferry: [0.4, 0.6] });
ok("kompos út terve tartható", !!p && feasible(p, [0.4, 0.6]), names(p));

// szélső esetek
p = run(prefs({ tank: 300, stations: S }), { level: 10 });
ok("üres tankkal indulva sem dől el", !!p && p.stops.length > 0, names(p));
ok("tank nélkül nincs terv", run(prefs({ tank: 0, stations: S })) === null);
p = run(prefs({ tank: 300 }), { pois: [] });
ok("kút nélkül jelzi a hiányt", !!p?.stops.length && p.stops.every((x) => x.station.source === "gap"), names(p));
{
  const many = prefs({ tank: 250, stations: Array.from({ length: 300 }, (_, i) => at(20 + i * 3.8, {}, (i % 7) * 0.01)) });
  const t = performance.now();
  for (let i = 0; i < 10; i++) run(many, { pois: Array.from({ length: 2500 }, (_, k) => poi(1 + (k * (len - 5)) / 2500, k % 3 ? "Orlen" : "Shell", "PL")) });
  const ms = (performance.now() - t) / 10;
  ok("300 saját + 2500 út menti kúttal is gyors", ms < 120, `${ms.toFixed(0)} ms`);
}

// svéd átkelés
const W = (lat: number, lon: number): Waypoint => ({ lat, lon, label: "x" });
const PTS: [string, number, number, boolean][] = [["Stockholm", 59.33, 18.07, true], ["Malmö", 55.605, 13.004, true], ["Helsingborg", 56.046, 12.694, true], ["Trelleborg", 55.3695, 13.1625, true], ["Göteborg", 57.709, 11.975, true], ["Oslo", 59.914, 10.752, true], ["Bergen", 60.39, 5.32, true], ["Umeå", 63.826, 20.263, true], ["Luleå", 65.584, 22.155, true], ["Visby", 57.64, 18.3, true],
  ["Koppenhága", 55.676, 12.568, false], ["Helsingør", 56.036, 12.613, false], ["Aalborg", 57.048, 9.919, false], ["Skagen", 57.72, 10.58, false], ["Rønne", 55.1, 14.7, false], ["Helsinki", 60.17, 24.94, false], ["Turku", 60.45, 22.27, false], ["Vaasa", 63.1, 21.62, false], ["Oulu", 65.01, 25.47, false], ["Budapest", 47.5, 19.04, false], ["London", 51.5, -0.13, false], ["Edinburgh", 55.95, -3.19, false], ["Klaipėda", 55.71, 21.13, false], ["Riga", 56.95, 24.1, false], ["Tallinn", 59.44, 24.75, false]];
const wrong = PTS.filter(([, la, lo, e]) => inScandinavia({ lat: la, lon: lo }) !== e).map((x) => x[0]);
ok("Skandinávia felismerése", !wrong.length, wrong.join(", "));
const bud = W(47.5, 19.04), sto = W(59.33, 18.07), mal = W(55.605, 13.004), pra = W(50.08, 14.44);
let w = withSwedenFerry([bud, pra, sto], "swinoujscie-trelleborg");
ok("a komp a kontinens és Svédország közé kerül", w.length === 4 && w[2]?.ferry === "swinoujscie-trelleborg");
w = withSwedenFerry(w, "rostock-trelleborg");
ok("átváltáskor csere, nem második komp", w.length === 4 && swedenFerryOf(w) === "rostock-trelleborg");
ok("híd: a komp kikerül", withSwedenFerry(w, null).length === 3);
ok("Svédországon belül nincs átkelés", swedenCrossing([sto, mal]) === -1);
ok("visszaúton is", withSwedenFerry([sto, bud], "rostock-trelleborg")[1]?.ferry === "rostock-trelleborg");
ok("Anglia: nincs svéd átkelés", swedenCrossing([bud, W(51.5, -0.13)]) === -1);
ok("minden járat azonosítója egyedi", new Set(FERRIES.map((f) => f.id)).size === FERRIES.length);

console.log(bad ? `\n${bad} HIBA` : "\nminden rendben");
process.exit(bad ? 1 : 0);
