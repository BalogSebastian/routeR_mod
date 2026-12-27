/** A gázolajmodell és az indulásiidő-kereső önellenőrzése (hálózat nélkül): npx tsx scripts/check-energy.mts */
import { adviseDeparture, departureOptions, isoMs } from "../src/lib/departure";
import type { ElevationProfile } from "../src/lib/elevation";
import { defaultTare, estimateFuel, levelStructures, maxCargo, roadHeights } from "../src/lib/energy";
import { DEFAULT_COSTS, VEHICLE_PRESETS } from "../src/lib/presets";
import type { LngLat, RouteResult } from "../src/lib/types";
import type { WxStop } from "../src/lib/weather";

let bad = 0;
const ok = (name: string, cond: boolean, info = "") => { if (!cond) bad++; console.log(`${cond ? "✓" : "✗"} ${name}${info ? `  (${info})` : ""}`); };
const v = VEHICLE_PRESETS[0].v;
const KM = 1000;
// kelet felé tartó, 1000 km-es egyenes 78 km/h-val
const geometry: LngLat[] = Array.from({ length: 1001 }, (_, i) => [10 + (i / 1000) * 13.4, 48]);
const mk = (speed = 78, ferry?: [number, number]) => {
  const roadKm = KM * (1 - (ferry ? ferry[1] - ferry[0] : 0));
  return {
    geometry, distanceKm: KM, roadKm, drivingMin: (roadKm / speed) * 60, profile: ferry ? [[0, 0], [ferry[0], (ferry[0] * KM) / speed], [ferry[1], (ferry[0] * KM) / speed], [1, roadKm / speed]] : [[0, 0], [1, KM / speed]],
    ferries: ferry ? [{ f0: ferry[0], f1: ferry[1], durationH: 6, checkInH: 1, berth: true }] : [], countries: [{ country: "DE", startKm: 0, km: KM, tollKm: 0, toll: 0, enter: "", leave: "" }],
    sections: [], tollTotalEur: 300, ferryTotalEur: 0, fuelCostEur: 400, fuelLiters: 300, visits: [], stops: [], warnings: [],
  } as unknown as RouteResult;
};
const prof = (fn: (km: number) => number): ElevationProfile => {
  const km = Array.from({ length: 1001 }, (_, i) => i);
  return { km, h: km.map(fn), pts: geometry, stepKm: 1 };
};
const flat = prof(() => 200), hills = prof((k) => 300 + 60 * Math.sin((2 * Math.PI * k) / 16)), alps = prof((k) => 600 + 500 * Math.sin((2 * Math.PI * k) / 60));
const est = (x: Partial<Parameters<typeof estimateFuel>[0]> = {}) => estimateFuel({ route: mk(), vehicle: v, ...x });
const s = (x: { per100: number }) => x.per100.toFixed(1);

const none = est();
ok("adat nélkül a saját átlag közelében marad", Math.abs(none.per100 / v.consumption - 1) < 0.06, s(none));
ok("sík út kevesebb, dombos több, hegyi a legtöbb", est({ elev: flat }).per100 < est({ elev: hills }).per100 && est({ elev: hills }).per100 < est({ elev: alps }).per100, [flat, hills, alps].map((e) => s(est({ elev: e }))).join(" < "));
const empty = est({ elev: hills, cargoT: 0 }), half = est({ elev: hills, cargoT: 12 }), full = est({ elev: hills });
ok("üres < félig < tele", empty.per100 < half.per100 && half.per100 < full.per100, [empty, half, full].map(s).join(" < "));
ok("üresen a tele fogyasztás 55–78%-a", empty.per100 / full.per100 > 0.55 && empty.per100 / full.per100 < 0.78, (empty.per100 / full.per100).toFixed(2));
ok("tele rakomány = nincs megadva", Math.abs(est({ cargoT: maxCargo(v) }).liters - est().liters) < 0.01);
ok("a túl nagy rakomány nem lépi túl az össztömeget", est({ cargoT: 90 }).mass === v.weight);
ok("városi tempó drágább az autópályánál", est({ route: mk(35), elev: flat }).per100 > est({ elev: flat }).per100 * 1.15, s(est({ route: mk(35), elev: flat })));
ok("lassabb autópálya-tempó spórol", est({ route: mk(72), elev: flat }).per100 < est({ route: mk(85), elev: flat }).per100);
const wx = (dir: number, temp = 10): WxStop[] => [0, 500, 1000].map((km) => ({ km, lat: 48, lon: 10, time: "", eta: "", label: "", temp, wind: 10, dir, gust: null, precip: 0, symbol: "" }));
ok("kelet felé a keleti szél szembe fúj, a nyugati segít", est({ elev: flat, wx: wx(90) }).per100 > est({ elev: flat }).per100 && est({ elev: flat, wx: wx(270) }).per100 < est({ elev: flat }).per100, `${s(est({ elev: flat, wx: wx(90) }))} / ${s(est({ elev: flat, wx: wx(270) }))}`);
ok("oldalszél alig számít", Math.abs(est({ elev: flat, wx: wx(0) }).per100 / est({ elev: flat }).per100 - 1) < 0.01);
ok("hideg levegő kicsit többe kerül", est({ elev: flat, wx: wx(0, -10) }).per100 > est({ elev: flat, wx: wx(0, 25) }).per100);
const p = est({ elev: hills, wx: wx(90), cargoT: 8 }), sum = Object.values(p.parts).reduce((a, b) => a + b, 0);
ok("a részletezés összege kiadja a litert", Math.abs(sum - p.liters) < 1e-6, `${sum.toFixed(1)} = ${p.liters.toFixed(1)}`);
const fe = est({ route: mk(78, [0.4, 0.6]), elev: flat }), noFe = est({ elev: flat });
ok("a kompon nem fogy gázolaj", Math.abs(fe.liters / noFe.liters - 0.8) < 0.01, (fe.liters / noFe.liters).toFixed(3));
const climb = prof((k) => k * 0.8);
ok("visszafelé a lejtőn kevesebb fogy", est({ elev: climb, reverse: true }).liters < est({ elev: climb }).liters * 0.9);
// 16 km-es hegy, alatta alagút: a domborzat 1800 m-t mutat, az út szintben megy
const tunnel = prof((k) => (Math.abs(k - 500) < 8 ? 800 + 1800 * (1 - Math.abs(k - 500) / 8) : 800));
ok("ismert alagút: az út szintben marad", Math.max(...levelStructures(tunnel, [[0.492, 0.508]]).h) <= 800, `${Math.max(...levelStructures(tunnel, [[0.492, 0.508]]).h)} m a 2600 helyett`);
ok("ismeretlen alagútnál sem számít az egész hegy", Math.max(...roadHeights(tunnel)) < 800 + 460, `${Math.max(...roadHeights(tunnel)).toFixed(0)} m`);
ok("alagút nélkül a profil változatlan", levelStructures(alps, []) === alps);
ok("valódi (5% alatti) emelkedő megmarad", Math.abs(Math.max(...roadHeights(alps)) - Math.max(...alps.h)) < 12);
ok("üres tömeg becslése", defaultTare(40) === 14.5 && defaultTare(3.5) < 3 && defaultTare(33) > 11 && defaultTare(33) < 14.5, `40 t → ${defaultTare(40)}, 33 t → ${defaultTare(33)}`);
for (const x of VEHICLE_PRESETS) { const e = estimateFuel({ route: mk(), vehicle: x.v, cargoT: 0 }); if (!(e.per100 > x.v.consumption * 0.5 && e.per100 < x.v.consumption)) ok(`${x.name} üresen`, false, s(e)); }

// --- mikor induljon ---
const t1 = Date.now();
const list = departureOptions(mk(), { departure: "2027-01-12T06:00", flexRules: true, waitBans: true, stopMins: [0, 0] }, 40, DEFAULT_COSTS, "2027-01-11T05:20", 168);
const ms = Date.now() - t1;
ok("egy hét, óránként", list.length === 168 && list[0].departure === "2027-01-11T06:00", `${ms} ms`);
ok("érkezés az indulás után, a vezetési időnél később", list.every((x) => x.totalH >= KM / 78));
ok("a vasárnapi német tilalom meghosszabbítja a szombati indulást", list.find((x) => x.departure === "2027-01-16T20:00")!.totalH > list.find((x) => x.departure === "2027-01-12T06:00")!.totalH + 5,
  `${list.find((x) => x.departure === "2027-01-16T20:00")!.totalH.toFixed(1)} / ${list.find((x) => x.departure === "2027-01-12T06:00")!.totalH.toFixed(1)} ó`);
const a = adviseDeparture(list, "2027-01-14T12:00");
ok("a legkésőbbi indulással még határidőre ér", !!a.latest && isoMs(a.latest.arrival) <= isoMs("2027-01-14T12:00"), `${a.latest?.departure} → ${a.latest?.arrival}`);
ok("egy órával később már nem", !!a.latest && list.filter((x) => x.departure > a.latest!.departure).every((x) => isoMs(x.arrival) > isoMs("2027-01-14T12:00")));
ok("a legkorábbi érkezés tényleg a legkorábbi", list.every((x) => x.danger || x.arrival >= adviseDeparture(list).earliest!.arrival), adviseDeparture(list).earliest?.departure);
{ const e = adviseDeparture(list).earliest!; ok("azonos érkezésnél a rövidebb utat ajánlja", !list.some((x) => !x.danger && x.arrival === e.arrival && x.totalH < e.totalH - 0.3)); }
ok("lehetetlen határidőnél nincs javaslat", adviseDeparture(list, "2027-01-11T08:00").latest === null);
console.log(bad ? `\n${bad} HIBA` : "\nminden rendben"); process.exit(bad ? 1 : 0);
