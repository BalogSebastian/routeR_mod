import { dieselNet, FUEL_FLAGS, type FuelPoi } from "./pois";
import { cumulative } from "./schedule";
import type { RouteResult } from "./types";

/**
 * „Hol szoktál tankolni” – a felhasználó saját kútjai és kútláncai, és az ezekből számolt tankolási terv.
 * Minden szabályalapú: a terv a megszokott kutakat használja, és csak akkor ajánl mást, ha addig nem ér el a tank.
 */

export interface FuelFav {
  /** lat,lon 5 tizedesre – ugyanaz a kút mindig ugyanaz az azonosító */
  id: string;
  lat: number;
  lon: number;
  brand: string;
  name: string;
  cc: string;
  flags: number;
  /** saját nettó ár (€/l); ha nincs, az ország átlagára – a lánc kedvezménye */
  price?: number;
  /** saját (telephelyi) vagy a térképről hiányzó kút */
  custom?: boolean;
}
export interface FuelBrandPref {
  name: string;
  /** kedvezmény az országos átlagárhoz képest (cent / liter) */
  cents: number;
}
export interface FuelPrefs {
  stations: FuelFav[];
  brands: FuelBrandPref[];
  /** tank (liter; 0: nincs tankolási terv) */
  tank: number;
  /** legfeljebb ennyire az útvonaltól (km, légvonal) */
  detourKm: number;
  /** a terv megállói maguktól bekerülnek az útvonalba */
  auto: boolean;
  /** az üzemanyagköltség a kutak árával számol */
  useCost: boolean;
}
export const FUEL_PREF_DEFAULTS: FuelPrefs = { stations: [], brands: [], tank: 0, detourKm: 10, auto: true, useCost: true };
export const MAX_FAVS = 300;
export const MAX_FAV_BRANDS = 30;
/** a terv ekkora tankkal számol, ha a felhasználó kutat választ, de tankméretet még nem adott meg */
export const DEFAULT_TANK = 800;
export const DETOUR_CHOICES = [2, 5, 10, 25];

export const stationId = (lat: number, lon: number) => `${lat.toFixed(5)},${lon.toFixed(5)}`;
export const hasFuelPrefs = (p: FuelPrefs) => p.stations.length > 0 || p.brands.length > 0;

/** hiányos vagy régi mentés kiegészítése */
export function normalizePrefs(x: unknown): FuelPrefs {
  const o = (x && typeof x === "object" ? x : {}) as Partial<FuelPrefs>;
  return { ...FUEL_PREF_DEFAULTS, ...o, stations: Array.isArray(o.stations) ? o.stations : [], brands: Array.isArray(o.brands) ? o.brands : [] };
}

/** a kút várható nettó ára és hogy honnan van; null: nincs adat */
export function stationPrice(s: Pick<FuelFav, "brand" | "cc" | "price">, prefs: FuelPrefs): { eur: number; src: "own" | "brand" | "avg" } | null {
  if (s.price) return { eur: s.price, src: "own" };
  const avg = dieselNet(s.cc);
  if (avg === null) return null;
  const cents = prefs.brands.find((b) => b.name === s.brand)?.cents ?? 0;
  return { eur: Math.max(0.1, avg - cents / 100), src: cents ? "brand" : "avg" };
}

/* ---------- mentés ---------- */

async function mutateOnce(fn: (p: FuelPrefs) => FuelPrefs): Promise<FuelPrefs> {
  // mindig a legfrissebb mentésre épít: két nyitott lap ne írja felül egymás kútjait
  const cur = await fetch("/api/fuel-prefs", { cache: "no-store" });
  if (!cur.ok) throw new Error("A mentett kutak most nem érhetők el.");
  const next = fn(normalizePrefs((await cur.json()).prefs));
  const r = await fetch("/api/fuel-prefs", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? "A mentés nem sikerült.");
  return normalizePrefs(j.prefs);
}
let chain: Promise<unknown> = Promise.resolve();
/** módosítás a fiókba mentve; a gyors egymás utáni módosítások sorban futnak */
export function mutateFuelPrefs(fn: (p: FuelPrefs) => FuelPrefs): Promise<FuelPrefs> {
  const p = chain.then(() => mutateOnce(fn));
  chain = p.catch(() => undefined);
  return p;
}

export const withFav = (p: FuelPrefs, s: FuelFav): FuelPrefs => ({
  ...p, tank: p.tank || DEFAULT_TANK, stations: p.stations.some((x) => x.id === s.id) ? p.stations.map((x) => (x.id === s.id ? { ...x, ...s } : x)) : [...p.stations, s],
});
export const withoutFav = (p: FuelPrefs, id: string): FuelPrefs => ({ ...p, stations: p.stations.filter((x) => x.id !== id) });
export const favOf = (s: Pick<FuelPoi, "lat" | "lon" | "brand" | "name" | "cc" | "flags">): FuelFav => ({ id: stationId(s.lat, s.lon), lat: s.lat, lon: s.lon, brand: s.brand, name: s.name, cc: s.cc, flags: s.flags });

/* ---------- tankolási terv ---------- */

export type FuelSource = "own" | "brand" | "other" | "gap";
export interface PlanStation extends FuelFav {
  source: FuelSource;
  /** útvonal menti km (komppal együtt), arány, közúton megtett km */
  km: number;
  f: number;
  burn: number;
  /** távolság az úttól (km) */
  d: number;
  side: "l" | "r";
}
export interface FuelStop {
  station: PlanStation;
  /** eddig a km-ig kell tankolni (10% tartalékig) */
  latestKm: number;
  /** ennyi fér a tankba, amikor odaér */
  liters: number;
  /** a költségben használt ár (€/l) és forrása ("base": a költségparaméterek ára) */
  price: number;
  priceSrc: "own" | "brand" | "avg" | "base";
  /** kézzel rögzített, vagy már benne van az útvonalban */
  pinned: boolean;
  /** a helyette választható kutak */
  options: PlanStation[];
}
export interface FuelPlan {
  rangeKm: number;
  fullKm: number;
  stops: FuelStop[];
  liters: number;
  costEur: number;
  avgPrice: number;
}

type Along = Pick<RouteResult, "geometry" | "ferries" | "distanceKm" | "roadKm" | "fuelLiters">;

/** az útvonal-arányhoz tartozó közúti km (a kompon nem fogy gázolaj) és vissza */
function burnScale(route: Along) {
  const legs = [...(route.ferries ?? [])].sort((a, b) => a.f0 - b.f0);
  const total = route.distanceKm || 1;
  const burnAt = (f: number) => {
    let x = f * total;
    for (const l of legs) x -= Math.max(0, Math.min(f, l.f1) - l.f0) * total;
    return Math.max(0, x);
  };
  const kmAt = (burn: number) => {
    let km = burn;
    for (const l of legs) if (l.f0 * total <= km + 1e-6) km += (l.f1 - l.f0) * total;
    return Math.min(total, km);
  };
  return { burnAt, kmAt, total };
}

/** a mentett kutak közül azok, amelyek az útvonal közelében vannak, az út menti helyükkel */
export function favsAlong(route: Along, favs: FuelFav[], maxKm: number): PlanStation[] {
  const g = route.geometry;
  if (g.length < 2 || !favs.length) return [];
  const cum = cumulative(g);
  const len = cum[cum.length - 1] || 1;
  const { burnAt, total } = burnScale(route);
  const BLOCK = 64;
  const boxes: [number, number, number, number][] = [];
  for (let i = 0; i < g.length - 1; i += BLOCK) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = i; k <= Math.min(g.length - 1, i + BLOCK); k++) {
      const [x, y] = g[k];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    boxes.push([x0, y0, x1, y1]);
  }
  const out: PlanStation[] = [];
  for (const s of favs) {
    const kx = 111.32 * Math.cos((s.lat * Math.PI) / 180), ky = 110.57;
    const px = maxKm / kx, py = maxKm / ky;
    let best = Infinity, at = 0, side: "l" | "r" = "r";
    boxes.forEach((b, bi) => {
      if (s.lon < b[0] - px || s.lon > b[2] + px || s.lat < b[1] - py || s.lat > b[3] + py) return;
      for (let i = bi * BLOCK + 1; i <= Math.min(g.length - 1, (bi + 1) * BLOCK); i++) {
        const ax = (g[i - 1][0] - s.lon) * kx, ay = (g[i - 1][1] - s.lat) * ky;
        const dx = (g[i][0] - g[i - 1][0]) * kx, dy = (g[i][1] - g[i - 1][1]) * ky;
        const l2 = dx * dx + dy * dy;
        const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
        const d = Math.hypot(ax + t * dx, ay + t * dy);
        if (d < best) { best = d; at = cum[i - 1] + t * (cum[i] - cum[i - 1]); side = dx * -ay - dy * -ax > 0 ? "l" : "r"; }
      }
    });
    if (best > maxKm) continue;
    const f = at / len;
    out.push({ ...s, source: "own", f, km: f * total, burn: burnAt(f), d: best, side });
  }
  return out.sort((a, b) => a.km - b.km);
}

export interface FuelPlanInput {
  route: Along;
  consumption: number;
  prefs: FuelPrefs;
  /** induló töltöttség (%) */
  levelPct: number;
  /** a költségparaméterek gázolajára (€/l) */
  basePrice: number;
  /** a saját kutak az út mentén (favsAlong) */
  own: PlanStation[];
  /** a többi kút az út mentén (a felhasználó szűrőivel) – null, ha még nem töltődött be */
  pois: FuelPoi[] | null;
  /** kötelező / kizárt kutak azonosítói */
  pins: string[];
  bans: string[];
  /** a fuvarra kézzel megadott literárak (kút-azonosító → €/l) */
  prices?: Record<string, number>;
}

const RESERVE = 0.1;
const GAP_KM = 40;

/**
 * Melyik kutaknál tankoljon a kamion, hogy a tank végig a 10%-os tartalék fölött maradjon.
 *
 * A legjobb láncot keressük a lehetséges megállók között (dinamikus programozás): a lehető legkevesebb megállás, azon
 * belül a legolcsóbb liter és a legkisebb letérés. A megszokott kutak mindig megelőzik az idegeneket; idegen kút csak ott kerül a tervbe, ahová a saját
 * kutakkal nem ér el a tank. Minden megállónál teletankolással számolunk.
 */
export function planFuel(o: FuelPlanInput): FuelPlan | null {
  const { route, prefs } = o;
  const tank = prefs.tank;
  const per = Math.max(5, o.consumption) / 100;
  const fullKm = (tank * (1 - RESERVE)) / per;
  if (tank <= 0 || fullKm < 60 || route.roadKm <= 0) return null;
  const rangeKm = Math.max(0, (tank * (o.levelPct / 100 - RESERVE)) / per);
  const { burnAt, kmAt, total } = burnScale(route);
  const end = burnAt(1);
  const liters = route.fuelLiters;
  const lPerKm = end > 0 ? liters / end : per;
  const base = o.basePrice;

  const pins = new Set(o.pins);
  const bans = new Set(o.bans.filter((id) => !pins.has(id)));
  const ownIds = new Set(o.own.map((s) => s.id));
  const chains = new Set(prefs.brands.map((b) => b.name));
  // a POI-k km-e a (ritkított) nyomvonal hosszán mért: az arányt az útvonal teljes hosszára vetítjük
  const others: PlanStation[] = (o.pois ?? []).map((p) => {
    const f = Math.min(1, p.km / total);
    return { ...favOf(p), source: chains.has(p.brand) ? "brand" as const : "other" as const, f, km: f * total, burn: burnAt(f), d: p.d / 1000, side: p.side };
  }).filter((s) => !ownIds.has(s.id));

  const price = (s: PlanStation): { eur: number; src: FuelStop["priceSrc"] } => {
    const typed = o.prices?.[s.id];
    if (typed) return { eur: typed, src: "own" };
    // idegen kútnál nincs egyedi információnk: a költségparaméterek ára marad
    if (s.source === "other" || s.source === "gap") return { eur: base, src: "base" };
    return stationPrice(s, prefs) ?? { eur: base, src: "base" };
  };
  const market = (s: PlanStation) => (s.source === "other" && !o.prices?.[s.id] ? dieselNet(s.cc) ?? base : price(s).eur);
  /**
   * A megállás, a letérés és a rossz oldal ára (€) – ezzel versenyeznek a kutak egymással. A megállás súlya nagy:
   * fölösleges tankolást az olcsóbb ár sem indokol, az ár az egyformán kevés megállás közül választ.
   */
  const visit = (s: PlanStation) =>
    400 + s.d * 2 * 1.2 + (s.side === "l" && s.d > 0.03 ? 6 : 0) + (s.source === "other" && !(s.flags & FUEL_FLAGS.hgv) ? 4 : 0)
    + (s.source === "gap" ? 6000 - s.burn * 0.01 : s.source === "other" && !pins.has(s.id) ? 1500 : 0);

  // jelöltek: minden saját kút, a láncokból és az idegenekből szakaszonként a legjobb néhány
  const usable = [...o.own, ...others].filter((s) => !bans.has(s.id) && s.burn <= end - 1);
  const best = new Map<string, PlanStation>();
  for (const s of usable) {
    if (s.source === "own" || pins.has(s.id)) { best.set(`own:${s.id}`, s); continue; }
    const k = `${s.source}:${Math.floor(s.burn / 12)}`;
    const cur = best.get(k);
    if (!cur || visit(s) + market(s) * 400 < visit(cur) + market(cur) * 400) best.set(k, s);
  }
  const nodes: PlanStation[] = [...best.values()];
  for (let b = 0; b < end; b += GAP_KM) nodes.push({ id: `gap:${b}`, lat: 0, lon: 0, brand: "", name: "", cc: "", flags: 0, source: "gap", burn: b, km: kmAt(b), f: kmAt(b) / total, d: 0, side: "r" });
  nodes.sort((a, b) => a.burn - b.burn);

  const n = nodes.length;
  const cost = new Float64Array(n + 1).fill(Infinity);
  const prev = new Int32Array(n + 1).fill(-2);
  const minFill = tank * 0.15;
  /** a tankban lévő (kevert) gázolaj literára az adott megálló után – a legjobb odavezető úton */
  const mix = new Float64Array(n);
  const missing0 = tank * (1 - o.levelPct / 100);
  /** i = -1: indulás; j = n: érkezés */
  const relax = (i: number) => {
    const from = i < 0 ? 0 : nodes[i].burn;
    const c0 = i < 0 ? 0 : cost[i];
    if (!Number.isFinite(c0)) return;
    const reach = i < 0 ? rangeKm : fullKm;
    const pr = i < 0 ? base : mix[i];
    const missing = i < 0 ? missing0 : 0;
    let blocked = false;
    for (let j = i + 1; j < n; j++) {
      const s = nodes[j];
      const km = s.burn - from;
      if (km > reach + 1e-6) { blocked = true; break; }
      const fill = missing + km * lPerKm;
      if (pins.has(s.id) || s.source === "gap" || fill >= minFill) {
        const c = c0 + km * lPerKm * pr + visit(s);
        if (c < cost[j]) {
          cost[j] = c; prev[j] = i;
          const share = Math.min(1, fill / tank);
          mix[j] = pr * (1 - share) + market(s) * share;
        }
      }
      // rögzített kutat nem lehet kihagyni
      if (pins.has(s.id)) { blocked = true; break; }
    }
    if (!blocked && end - from <= reach + 1e-6) {
      const c = c0 + (end - from) * lPerKm * pr;
      if (c < cost[n]) { cost[n] = c; prev[n] = i; }
    }
  };
  for (let i = -1; i < n; i++) relax(i);
  if (prev[n] === -2) return null;
  const path: number[] = [];
  for (let j = prev[n]; j >= 0; j = prev[j]) path.unshift(j);

  const stops: FuelStop[] = [];
  let pos = 0, reach = rangeKm, inTank = (tank * o.levelPct) / 100, cur = base, costEur = 0;
  for (const j of path) {
    const s = nodes[j];
    const used = (s.burn - pos) * lPerKm;
    costEur += used * cur;
    const fill = Math.max(0, tank - (inTank - used));
    const p = price(s);
    const lo = pos, hi = pos + reach;
    const RANK: Record<FuelSource, number> = { own: 0, brand: 1, other: 2, gap: 3 };
    const options = [...o.own, ...others]
      .filter((x) => x.id !== s.id && x.burn > lo + 5 && x.burn <= hi && x.burn < end - 1)
      .sort((a, b) => RANK[a.source] - RANK[b.source] || visit(a) + (hi - a.burn) * 0.05 + market(a) * 300 - (visit(b) + (hi - b.burn) * 0.05 + market(b) * 300))
      .slice(0, 25).sort((a, b) => RANK[a.source] - RANK[b.source] || a.km - b.km);
    stops.push({ station: s, latestKm: kmAt(Math.min(end, hi)), liters: fill, price: p.eur, priceSrc: p.src, pinned: pins.has(s.id), options });
    pos = s.burn; reach = fullKm; inTank = tank;
    // a maradék gázolajjal keveredik: a következő szakasz literára a kettő súlyozott átlaga
    const share = Math.min(1, fill / tank);
    cur = cur * (1 - share) + p.eur * share;
  }
  costEur += (end - pos) * lPerKm * cur;
  return { rangeKm, fullKm, stops, liters, costEur, avgPrice: liters > 0 ? costEur / liters : base };
}
