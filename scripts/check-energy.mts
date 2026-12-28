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

// --- két sofőr ---
{
  const { applyPlan, autoPlan } = await import("../src/lib/schedule");
  const long = (km: number) => ({ ...mk(), distanceKm: km, roadKm: km, drivingMin: (km / 78) * 60, profile: [[0, 0], [1, km / 78]], countries: [{ country: "PL", startKm: 0, km, tollKm: 0, toll: 0, enter: "", leave: "" }] }) as unknown as RouteResult;
  const go = (km: number, crew?: 1 | 2, flexRules = true) => { const s = { departure: "2027-01-12T06:00", flexRules, waitBans: false, stopMins: [0, 0], crew }; const r = long(km); return applyPlan(r, autoPlan(r, s, 40), s, 40, DEFAULT_COSTS); };
  const one = go(2000), two = go(2000, 2);
  ok("két sofőrrel hamarabb odaér", two.schedule.totalH < one.schedule.totalH - 10, `${one.schedule.totalH.toFixed(1)} → ${two.schedule.totalH.toFixed(1)} ó`);
  ok("két sofőrrel nincs 45 perces szünet", two.schedule.breaks45 === 0 && one.schedule.breaks45 > 0);
  ok("2000 km (25,6 ó): egy 9 órás pihenő", two.schedule.dailyRests === 1 && two.stops.filter((x) => x.kind === "rest").every((x) => x.durH === 9), `${two.schedule.dailyRests}`);
  ok("pihenőtől pihenőig legfeljebb 20 óra vezetés", two.stops.filter((x) => x.kind === "rest")[0].atH <= 20.01, two.stops.filter((x) => x.kind === "rest")[0].atH.toFixed(1));
  ok("rugalmasság nélkül 18 óra", go(2000, 2, false).stops.filter((x) => x.kind === "rest")[0].atH <= 18.01);
  ok("1400 km (17,9 ó) pihenő nélkül megvan", go(1400, 2).schedule.dailyRests === 0 && Math.abs(go(1400, 2).schedule.totalH - 1400 / 78) < 0.01);
  ok("a két sofőr bére duplán számít", Math.abs(go(1400, 2).driverCostEur - 2 * ((1400 / 78) * DEFAULT_COSTS.driverHourly + DEFAULT_COSTS.driverDaily)) < 0.5, go(1400, 2).driverCostEur.toFixed(0));
  ok("nincs szabálysértés a tervben", two.warnings.every((w) => w.severity !== "danger") && go(5000, 2).warnings.every((w) => w.severity !== "danger"));
  ok("egy sofőrnél semmi nem változott", one.schedule.breaks45 === 3 && one.stops.filter((x) => x.kind === "rest").every((x) => x.durH === 11 || x.durH === 9) && go(2000, 1).schedule.totalH === one.schedule.totalH);
}

// --- megállók sorrendje ---
{
  const { bestOrder } = await import("../src/lib/order");
  const P = [[0, 0], [9, 0], [1, 0], [8, 0], [2, 0], [10, 0]];
  const d = P.map((a) => P.map((b) => Math.hypot(a[0] - b[0], a[1] - b[1])));
  const r = bestOrder(d);
  ok("egyenes mentén sorba rakja", r.order.join() === "0,2,4,3,1,5" && Math.abs(r.cost - 10) < 1e-9 && r.before > 30, `${r.order} · ${r.before} → ${r.cost}`);
  ok("jó sorrendhez nem nyúl", bestOrder([0, 2, 4, 3, 1, 5].map((i) => [0, 2, 4, 3, 1, 5].map((j) => d[i][j]))).order.join() === "0,1,2,3,4,5");
  ok("egy megállónál nincs mit rendezni", bestOrder([[0, 1, 2], [1, 0, 1], [2, 1, 0]]).order.join() === "0,1,2");
  // irányfüggő költség + véletlen mátrix: a teljes kipróbálással egyezik
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const n = 8, m = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 0 : 10 + rnd() * 90)));
  let brute = Infinity; const perm = (a: number[], k: number) => { if (k === a.length) { const o = [0, ...a, n - 1]; brute = Math.min(brute, o.slice(1).reduce((s, x, i) => s + m[o[i]][x], 0)); return; } for (let i = k; i < a.length; i++) { [a[k], a[i]] = [a[i], a[k]]; perm(a, k + 1); [a[k], a[i]] = [a[i], a[k]]; } };
  perm([1, 2, 3, 4, 5, 6], 0);
  const b = bestOrder(m);
  ok("a pontos legjobbat adja (6 megálló, 720 sorrend)", Math.abs(b.cost - brute) < 1e-9 && new Set(b.order).size === n && b.order[0] === 0 && b.order[n - 1] === n - 1, `${brute.toFixed(1)}`);
  const big = Array.from({ length: 14 }, (_, i) => Array.from({ length: 14 }, (_, j) => (i === j ? 0 : 10 + rnd() * 90)));
  const t0 = Date.now(); const bb = bestOrder(big);
  ok("12 megálló is gyors", Date.now() - t0 < 1500 && new Set(bb.order).size === 14 && bb.cost <= bb.before, `${Date.now() - t0} ms`);
}

// --- nyitvatartás és heti pihenő ---
{
  const { applyPlan, autoPlan, stopWindow, hhmm } = await import("../src/lib/schedule");
  const { parseHours } = await import("../src/components/WaypointInput");
  const road = (km: number, cc = "PL") => ({ ...mk(), distanceKm: km, roadKm: km, drivingMin: (km / 78) * 60, profile: [[0, 0], [1, km / 78]], countries: [{ country: cc, startKm: 0, km, tollKm: 0, toll: 0, enter: "", leave: "" }], visits: [{ n: 0, f: 0, label: "A", cargo: "load" }, { n: 1, f: 1, label: "B", cargo: "unload" }] }) as unknown as RouteResult;
  const go = (km: number, o: object = {}, cc = "PL") => { const s = { departure: "2027-01-12T06:00", flexRules: true, waitBans: false, stopMins: [0, 0], ...o }; const r = road(km, cc); return applyPlan(r, autoPlan(r, s, 40), s, 40, DEFAULT_COSTS); };
  const base = go(600);
  ok("nyitvatartáson belül érkezve nincs várakozás", go(600, { stopWindows: [null, [480, 960, 1]] }).schedule.totalH === base.schedule.totalH);
  const early = go(600, { departure: "2027-01-12T20:00", stopWindows: [null, [480, 960, 0]], stopMins: [0, 60] });
  ok("zárás után érkezve reggel 8-ig vár, utána rakodik", early.schedule.finish === "2027-01-13T09:00", `${early.schedule.arrival} → ${early.schedule.finish}`);
  const fri = go(600, { departure: "2027-01-15T06:00", stopWindows: [null, [480, 720, 1]] });
  ok("péntek délután, hétvégén zárva: hétfő 8:00", fri.schedule.finish === "2027-01-18T08:00", String(fri.schedule.finish));
  ok("ugyanez hétvégi nyitvatartással: szombat 8:00", go(600, { departure: "2027-01-15T06:00", stopWindows: [null, [480, 720, 0]] }).schedule.finish === "2027-01-16T08:00");
  const ro = go(600, { departure: "2027-01-12T20:00", stopWindows: [null, [480, 960, 0]] }, "RO");
  ok("Romániában a helyi 8:00 a mi időnk szerint 7:00", ro.schedule.finish === "2027-01-13T07:00", String(ro.schedule.finish));
  ok("ha a felrakó csak 10-kor nyit, a 6 órás indulás 4 órát vár", Math.abs(go(600, { stopWindows: [[600, 960, 0], null] }).schedule.totalH - base.schedule.totalH - 4) < 0.02);
  ok("nyitvatartás beolvasása", stopWindow({ open: { from: "08:00", to: "16:30" } })?.join() === "480,990,0" && stopWindow({ open: { from: "16:00", to: "08:00" } }) === null && hhmm("7:5") === null);
  ok("Helyeim szövegből", JSON.stringify(parseHours("H–P 8–16")) === '{"from":"08:00","to":"16:00","wd":true}' && parseHours("06:00-14:30")?.to === "14:30" && parseHours("előre egyeztetve") === undefined, JSON.stringify(parseHours("H–P 8–16")));
  {
    const sch = { departure: "2027-01-11T00:00", flexRules: true, waitBans: false, stopMins: [0, 60], stopWindows: [null, [480, 960, 1]] as ([number, number, number] | null)[] };
    const opts = departureOptions(road(600), sch, 40, DEFAULT_COSTS, "2027-01-11T00:00", 168);
    const adv = adviseDeparture(opts);
    ok("a tanácsadó a nyitást nézi: minden „odaérés” nyitvatartásban van, hétköznap", opts.every((x) => { const d = new Date(isoMs(x.arrival)); const m = d.getUTCHours() * 60 + d.getUTCMinutes(); return m >= 480 && m <= 960 && d.getUTCDay() % 6 !== 0; }));
    ok("a legrövidebb út nem vár nyitásra", !!adv.shortest && adv.shortest.waitH < 0.02 && Math.abs(adv.shortest.totalH - base.schedule.totalH) < 0.02, `${adv.shortest?.departure} → ${adv.shortest?.arrival}`);
    ok("péntek esti indulás hétfő reggelre ér oda", opts.find((x) => x.departure === "2027-01-15T18:00")?.arrival === "2027-01-18T08:00");
  }
  const w0 = go(4200), w1 = go(6000), w2 = go(9000, { crew: 2 });
  ok("4200 km (53,8 ó): nem kell heti pihenő", !w0.schedule.weeklyRests && !w0.warnings.some((x) => /heti/i.test(x.text)));
  const wk = w1.stops.filter((x) => x.weekly);
  ok("6000 km (76,9 ó): egy heti pihenő, legfeljebb 56 óra vezetés után", w1.schedule.weeklyRests === 1 && wk.length === 1 && wk[0].atH <= 56.01 && wk[0].durH === 24, wk.map((x) => x.atH.toFixed(1)).join());
  ok("a heti pihenő 6 × 24 órán belül elkezdődik", (isoMs(wk[0].time) - isoMs("2027-01-12T06:00")) / 3600_000 <= 144.01);
  ok("szigorú szabályokkal 45 órás", go(6000, { flexRules: false }).stops.find((x) => x.weekly)?.durH === 45);
  const wk2 = w2.stops.filter((x) => x.weekly);
  ok("két sofőrrel 112 óra a heti keret, és 144 órán belül heti pihenő", wk2.length === 1 && wk2[0].atH <= 112.01 && (isoMs(wk2[0].time) - isoMs("2027-01-12T06:00")) / 3600_000 <= 144.01, wk2.map((x) => x.atH.toFixed(1)).join());
  ok("betervezett heti pihenőnél tájékoztatás, nem figyelmeztetés", w1.warnings.some((x) => /Heti pihenő betervezve/.test(x.text)) && !w1.warnings.some((x) => /meghaladja a heti/.test(x.text)));
}

// --- sebességhatárok járműre szabva ---
{
  const { truckLimits, truckSpeed } = await import("../src/lib/sections");
  const artic = { weight: 40, length: 16.5 }, rigid = { weight: 12, length: 9 }, van = { weight: 3.5, length: 6 };
  ok("40 t nyerges: HU 80/70/70, DE 80/80/60, AT 80/80/70", truckLimits("HU", artic).join() === "80,70,70" && truckLimits("DE", artic).join() === "80,80,60" && truckLimits("AT", artic).join() === "80,80,70", `${truckLimits("HU", artic)} | ${truckLimits("DE", artic)} | ${truckLimits("AT", artic)}`);
  ok("a korlát függ a tömegtől és a pótkocsitól (IT: 80 nyerges, 90 a 12 t-s szóló)", truckLimits("IT", artic)[0] === 80 && truckLimits("IT", rigid)[0] === 90);
  ok("3,5 t fölött sehol sem több 90-nél (sebességkorlátozó)", ["BG", "RO", "GB", "RS", "FR", "ES", "SK"].every((c) => truckLimits(c, artic)[0] <= 90 && truckLimits(c, rigid)[0] <= 90));
  ok("a 3,5 t-s furgonra az általános korlát érvényes", truckLimits("HU", van)[0] === 130 && truckLimits("DE", van)[0] === 130 && truckLimits("AT", van)[2] === 100);
  ok("jármű nélkül a 40 t-s nyergessel számol; ismeretlen ország: 80/80/70", truckLimits("HU").join() === "80,70,70" && truckLimits("ZZ").join() === "80,80,70");
  ok("autópálya ≥ autóút ≥ országút minden országban és sávban", ["HU", "DE", "AT", "SK", "CZ", "PL", "SI", "HR", "RO", "BG", "RS", "IT", "FR", "ES", "PT", "CH", "NL", "BE", "DK", "SE", "GR", "TR", "GB"].every((c) => [artic, rigid, van].every((v) => { const [a, b, r] = truckLimits(c, v); return a >= b && b >= r && r >= 50; })));
  const mw = { roadClass: "motorway", speed: 120, limit: 130 };
  ok("autópályán a furgon gyorsabb a kamionnál", truckSpeed(mw, "HU", van) > truckSpeed(mw, "HU", artic) + 30 && Math.abs(truckSpeed(mw, "HU", artic) - 77.6) < 0.1, `${truckSpeed(mw, "HU", van).toFixed(0)} / ${truckSpeed(mw, "HU", artic).toFixed(1)}`);
  ok("magyar autóút (110-es tábla): kamionnal 70", Math.abs(truckSpeed({ roadClass: "trunk", speed: 100, limit: 110 }, "HU", artic) - 63) < 0.1);
  ok("osztrák autóút (100-as tábla): kamionnal 80", Math.abs(truckSpeed({ roadClass: "trunk", speed: 100, limit: 100 }, "AT", artic) - 72) < 0.1);
  ok("román európai főút: 70, egyéb országút: 60", truckLimits("RO", artic).join() === "80,70,60" && Math.abs(truckSpeed({ roadClass: "trunk", speed: 80, limit: 90 }, "RO", artic) - 63) < 0.1 && Math.abs(truckSpeed({ roadClass: "secondary", speed: 80, limit: 90 }, "RO", artic) - 54) < 0.1);
  ok("a kihelyezett tábla mindig számít", truckSpeed({ roadClass: "motorway", speed: 60, limit: 60 }, "HU", artic) < 60);
}
console.log(bad ? `\n${bad} HIBA` : "\nminden rendben"); process.exit(bad ? 1 : 0);
