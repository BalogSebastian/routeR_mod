import type { ElevationProfile } from "./elevation";
import { smooth } from "./elevation";
import type { RouteResult, Vehicle } from "./types";
import type { WxStop } from "./weather";

/**
 * Mennyi gázolaj fogy ezen az úton, ezzel a rakománnyal?
 *
 * Az alap a felhasználó saját átlagfogyasztása (tele szerelvénnyel, átlagos terepen). A menetellenállásokból
 * (gördülés, légellenállás, emelkedő, megállás–elindulás) azt számoljuk ki, hogy ez az út ehhez képest mennyivel nehezebb
 * vagy könnyebb: így a modell állandóinak hibája nagyrészt kiesik, és a saját adat marad a mérvadó.
 */

const G = 9.81;
/** gördülési ellenállás (C–B osztályú teherabroncs, aszfalt) */
const CRR = 0.0055;
/** a gázolaj hasznos munkája: ~35,9 MJ/l × ~46% növekményi hatásfok (a motor saját súrlódása külön, az AUX_LH-ban) */
const MJ_PER_L = 16.6;
/** a motor belső súrlódása és a segédberendezések (l/óra, 40 tonnás szerelvény): ez üresen is elfogy */
const AUX_LH = 4.5;
/** a meteorológiai (10 m-es) szélnek ennyi része éri a járművet az út mentén */
const WIND_SHARE = 0.55;

/** jellemző üres (saját) tömeg az össztömeg alapján (t) */
export function defaultTare(weight: number): number {
  const T: [number, number][] = [[3.5, 2.2], [7.5, 4.2], [12, 6], [18, 8], [26, 11], [40, 14.5], [60, 21]];
  if (weight <= T[0][0]) return +(weight * 0.63).toFixed(1);
  for (let i = 1; i < T.length; i++) {
    const [w0, t0] = T[i - 1], [w1, t1] = T[i];
    if (weight <= w1) return +(t0 + ((weight - w0) / (w1 - w0)) * (t1 - t0)).toFixed(1);
  }
  return T[T.length - 1][1];
}
export const tareOf = (v: Vehicle) => Math.min(v.weight, v.tare && v.tare > 0 ? v.tare : defaultTare(v.weight));
export const maxCargo = (v: Vehicle) => Math.max(0, +(v.weight - tareOf(v)).toFixed(2));
/** a tényleges tömeg (t): rakomány nélkül megadva tele szerelvénnyel számolunk */
export const massOf = (v: Vehicle, cargoT?: number) => (cargoT === undefined ? v.weight : Math.min(v.weight, tareOf(v) + Math.max(0, cargoT)));

/** homlokfelület × légellenállási tényező (m²) */
const cdaOf = (v: Vehicle) => Math.max(1.5, v.width * v.height * (v.length > 13 ? 0.54 : v.weight > 7.5 ? 0.6 : 0.42));

interface Step { km: number; /** km/h */ v: number; /** m/m */ grade: number; /** szembeszél, m/s */ head: number; temp: number }

const litersOf = (s: Step, massT: number, cda: number, aux: number): number => {
  const m = massT * 1000, ms = s.v / 3.6;
  const rho = 353 / (s.temp + 273);
  const air = ms + s.head;
  const force = CRR * m * G + 0.5 * rho * cda * air * Math.abs(air) + m * G * s.grade;
  // lassú úton többször meg kell állni / lassítani: a mozgási energia elvész a fékben
  const stops = 1.4 * Math.max(0, Math.min(1, (62 - s.v) / 40)) * s.km;
  const kin = stops * 0.5 * m * Math.min(ms * 1.4, 14) ** 2;
  // lejtőn a fölösleges energia nem tölt vissza gázolajat: a hajtóerő legkisebb értéke 0
  return (Math.max(0, force * s.km * 1000) + kin) / 1e6 / MJ_PER_L + (aux * s.km) / Math.max(5, s.v);
};

/** az átlagos távolsági út, amelyre a felhasználó átlagfogyasztása vonatkozik: ~3,8 m emelkedő km-enként (valódi útvonalakon mérve), 6% lassú szakasz */
const TYPICAL: Step[] = (() => {
  const out: Step[] = [];
  const mix: [number, number][] = [[84, 79], [10, 62], [6, 38]];
  for (const [km, v] of mix) {
    for (let k = 0; k < km; k++) out.push({ km: 1, v, grade: 0.0038 * (Math.PI / 2) * 2 * Math.sin((2 * Math.PI * (k + 0.5)) / 8), head: 0, temp: 10 });
  }
  return out;
})();
const TYPICAL_KM = TYPICAL.reduce((s, x) => s + x.km, 0);

/** a domborzatmodell az alagutak fölött a hegyet, a viaduktok alatt a völgyet látja: az út ennél meredekebb nem lehet */
export function roadHeights(p: ElevationProfile, maxGrade = 0.05): number[] {
  const h = smooth(p);
  const lim = (i: number) => (p.km[i] - p.km[i - 1]) * 1000 * maxGrade;
  const lo = [...h], hi = [...h];
  for (let i = 1; i < h.length; i++) { lo[i] = Math.min(lo[i], lo[i - 1] + lim(i)); hi[i] = Math.max(hi[i], hi[i - 1] - lim(i)); }
  for (let i = h.length - 2; i >= 0; i--) { lo[i] = Math.min(lo[i], lo[i + 1] + lim(i + 1)); hi[i] = Math.max(hi[i], hi[i + 1] - lim(i + 1)); }
  // csúcs levágva (alagút), majd a völgy megtöltve (viadukt)
  const out = lo;
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] - lim(i));
  return out.map((x, i) => Math.min(x, hi[i]));
}

/** alagutak, hidak: a terep helyett a két végpont közötti egyenes magasság (spans: arány 0..1) */
export function levelStructures(p: ElevationProfile, spans?: [number, number][]): ElevationProfile {
  if (!spans?.length || p.h.length < 3) return p;
  const len = p.km[p.km.length - 1] || 1;
  const h = [...p.h];
  // a magasságprofil a ritkított nyomvonalon készül: a végpontok kicsit elcsúszhatnak
  const pad = Math.min(0.15, p.stepKm / 2);
  let i = 0;
  for (const [f0, f1] of spans) {
    const a = f0 * len - pad, b = f1 * len + pad;
    while (i < p.km.length && p.km[i] < a) i++;
    let j = i;
    while (j < p.km.length && p.km[j] <= b) j++;
    if (j === i) continue;
    const l = Math.max(0, i - 1), r = Math.min(p.km.length - 1, j);
    for (let k = i; k < j; k++) h[k] = Math.round(p.h[l] + ((p.h[r] - p.h[l]) * (p.km[k] - p.km[l])) / (p.km[r] - p.km[l] || 1));
    i = Math.max(0, j - 1);
  }
  return { ...p, h };
}

type Along = Pick<RouteResult, "profile" | "distanceKm" | "roadKm" | "drivingMin" | "ferries" | "geometry">;

function hoursFn(r: Along) {
  const p = r.profile;
  let k = 1;
  return (f: number) => {
    if (!p || p.length < 2) return (f * r.drivingMin) / 60;
    if (f < p[k - 1][0]) k = 1;
    while (k < p.length - 1 && p[k][0] < f) k++;
    const [f0, h0] = p[k - 1], [f1, h1] = p[k];
    return h0 + (f1 > f0 ? Math.max(0, Math.min(1, (f - f0) / (f1 - f0))) : 1) * (h1 - h0);
  };
}

/** égtáj szerinti irány (fok) két pont között */
const bearing = (a: [number, number], b: [number, number]) =>
  (Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI;

export interface FuelEstimate {
  liters: number;
  per100: number;
  /** a tényleges tömeg (t) */
  mass: number;
  /** miből jön ki (liter): saját átlag × km, majd a rakomány, a tempó, a domborzat és az időjárás hatása */
  parts: { base: number; load: number; speed: number; hills: number; weather: number };
  /** van-e már domborzati / időjárási adat */
  hasHills: boolean;
  hasWeather: boolean;
}

export function estimateFuel(o: { route: Along; vehicle: Vehicle; cargoT?: number; elev?: ElevationProfile | null; wx?: WxStop[] | null; /** visszafelé ugyanezen az úton */ reverse?: boolean }): FuelEstimate {
  const { route, vehicle: v } = o;
  const mass = massOf(v, o.cargoT);
  const cda = cdaOf(v);
  const aux = AUX_LH * Math.max(0.35, Math.min(1.1, v.weight / 40));
  const total = route.distanceKm || 1;
  const hrs = hoursFn(route);
  const onFerry = (f: number) => (route.ferries ?? []).some((l) => f > l.f0 && f < l.f1);

  // --- lépések: a magasságprofil pontjai, anélkül egyenletes ~2 km-es lépések ---
  const elev = o.elev && o.elev.h.length > 2 ? o.elev : null;
  const elevLen = elev ? elev.km[elev.km.length - 1] || 1 : 1;
  const h = elev ? roadHeights(elev) : null;
  const n = elev ? elev.km.length - 1 : Math.max(10, Math.min(1000, Math.round(total / 2)));
  const wx = o.wx?.length ? o.wx : null;
  const wind = !!wx && !o.reverse;
  let wi = 0;
  const steps: Step[] = [];
  let roadSum = 0;
  for (let i = 0; i < n; i++) {
    const f0 = elev ? elev.km[i] / elevLen : i / n;
    const f1 = elev ? elev.km[i + 1] / elevLen : (i + 1) / n;
    const mid = (f0 + f1) / 2;
    const km = (f1 - f0) * total;
    if (km <= 0 || onFerry(mid)) continue;
    const dh = hrs(f1) - hrs(f0);
    const speed = Math.max(12, Math.min(90, dh > 1e-6 ? km / dh : 75));
    let head = 0, temp = 10;
    if (wind) {
      const at = mid * total;
      while (wi < wx!.length - 1 && Math.abs(wx![wi + 1].km - at) <= Math.abs(wx![wi].km - at)) wi++;
      const w = wx![wi];
      temp = w.temp;
      if (typeof w.dir === "number") {
        const g = elev ? elev.pts : null;
        const a = g ? g[i] : route.geometry[Math.floor(f0 * (route.geometry.length - 1))];
        const b = g ? g[i + 1] : route.geometry[Math.ceil(f1 * (route.geometry.length - 1))];
        // a szélirány azt adja meg, honnan fúj: ha arra megyünk, szembeszél
        if (a && b) head = w.wind * WIND_SHARE * Math.cos(((w.dir - bearing(a, b)) * Math.PI) / 180);
      }
    }
    const dH = h ? h[i + 1] - h[i] : 0;
    const grade = h ? (o.reverse ? -dH : dH) / (km * 1000) : 0;
    steps.push({ km, v: speed, grade: Math.max(-0.08, Math.min(0.08, grade)), head, temp });
    roadSum += km;
  }

  const run = (list: Step[], m: number, patch?: (s: Step) => Step) => list.reduce((s, x) => s + litersOf(patch ? patch(x) : x, m, cda, aux), 0);
  const refFull = run(TYPICAL, v.weight) / TYPICAL_KM;
  const own = Math.max(1, v.consumption) / 100;
  const scale = own / refFull;
  const base = own * route.roadKm;
  if (!steps.length || roadSum <= 0) return { liters: base, per100: v.consumption, mass, parts: { base, load: 0, speed: 0, hills: 0, weather: 0 }, hasHills: false, hasWeather: false };
  const toRoad = route.roadKm / roadSum;

  // --- hatások egymás után: rakomány → tempó → domborzat → időjárás ---
  const refMass = run(TYPICAL, mass) / TYPICAL_KM;
  const loaded = refMass * scale * route.roadKm;
  const flat = (s: Step): Step => ({ ...s, grade: 0, head: 0, temp: 10 });
  // az átlagos út dombjainak ára ezzel a tömeggel: ezt kapja a tempó-lépés, amíg nincs valódi domborzat
  const typicalHills = (run(TYPICAL, mass) - run(TYPICAL, mass, flat)) / TYPICAL_KM;
  const paced = (run(steps, mass, flat) / roadSum + typicalHills) * scale * route.roadKm;
  const hilly = h ? run(steps, mass, (s) => ({ ...s, head: 0, temp: 10 })) * toRoad * scale : paced;
  const full = wind ? hilly + (run(steps, mass) - run(steps, mass, (s) => ({ ...s, head: 0, temp: 10 }))) * toRoad * scale : hilly;
  return {
    liters: full, per100: route.roadKm > 0 ? (full / route.roadKm) * 100 : v.consumption, mass,
    parts: { base, load: loaded - base, speed: paced - loaded, hills: hilly - paced, weather: full - hilly },
    hasHills: !!h, hasWeather: wind,
  };
}

/**
 * CO₂e-tényezők, kg / liter gázolaj – GLEC Framework v3.2 (2025), az ISO 14083 szerinti elszámoláshoz:
 * WTW = a kútfőtől a kerékig (előállítással), TTW = csak az elégetés.
 */
export const CO2_WTW = 3.4777;
export const CO2_TTW = 2.6726;

/** AdBlue-fogyás a gázolaj arányában (SCR-katalizátor): EURO VI ~6%, EURO V ~4,5%, EURO IV ~3%, régebbinél nincs */
export const adblueShare = (v: Vehicle) => ({ euro6: 0.06, euro5: 0.045, euro4: 0.03, older: 0 })[v.euro] ?? 0;
