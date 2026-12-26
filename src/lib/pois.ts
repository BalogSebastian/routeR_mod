import prices from "@/data/fuel-prices.json";

/** országos átlagos gázolajárak (€/l) – EU Weekly Oil Bulletin; frissítés: python3 scripts/fuel-prices.py */
export const DIESEL = prices as { date: string; source: string; diesel: Record<string, { gross: number; net: number }> };
/** nettó (ÁFA nélküli) átlagár az országban, ha van adat */
export const dieselNet = (cc: string): number | null => DIESEL.diesel[cc]?.net ?? null;

/** Az út menti pontok (benzinkutak, traffipaxok) közös típusai, szűrői és megjelenítési adatai. */

export const FUEL_FLAGS = { hgv: 1, adblue: 2, lng: 4, cng: 8, allDay: 16, dkv: 32, uta: 64, card: 128, auto: 256 } as const;

export interface FuelPoi {
  lat: number;
  lon: number;
  /** márka (üres: ismeretlen / független) */
  brand: string;
  name: string;
  flags: number;
  /** hol van az útvonal mentén (km az indulástól) */
  km: number;
  /** távolság az útvonaltól (m) */
  d: number;
  /** az út melyik oldalán (menetirány szerint) */
  side: "l" | "r";
  /** ország (ISO-kód; üres: ismeretlen) */
  cc: string;
}

export interface CamPoi {
  lat: number;
  lon: number;
  /** megengedett sebesség (0: nincs adat) */
  v: number;
  /** 0 fix traffipax, 1 szakaszmérés (átlagsebesség) */
  kind: 0 | 1;
  km: number;
}

export interface ParkPoi {
  lat: number;
  lon: number;
  kind: "truck" | "rest" | "services";
  name: string;
  /** kamionhelyek száma (ha ismert) */
  capacity: string;
  /** díj: "yes" / "no" / összeg (ha ismert) */
  fee: string;
  /** őrzött: "yes" / "no" (ha ismert) */
  supervised: string;
  km: number;
  d: number;
  side: "l" | "r";
}
export const PARK_NAMES: Record<ParkPoi["kind"], string> = { truck: "Kamionparkoló", rest: "Pihenőhely", services: "Szolgáltató terület" };

export interface PoiData {
  fuel: FuelPoi[];
  cams: CamPoi[];
  parks: ParkPoi[];
  /** az adatbázis dátuma */
  built: string;
}

/** A felhasználó beállításai (a böngészőben megmarad) */
export interface PoiSettings {
  fuel: boolean;
  cams: boolean;
  /** kamionparkolók / pihenőhelyek az út mentén */
  parks: boolean;
  /** időjárás az út mentén (az odaérkezés idejére) */
  weather: boolean;
  /** legfeljebb ennyire az útvonaltól (m) */
  radius: number;
  /** csak ezek a márkák (üres: mind) */
  brands: string[];
  hgv: boolean;
  adblue: boolean;
  lng: boolean;
  allDay: boolean;
  /** flottakártya: "" | "dkv" | "uta" */
  card: "" | "dkv" | "uta";
  /** csak a menetirány szerinti oldalon */
  sameSide: boolean;
  /** üzemanyagtank (liter; 0: nincs tankolási terv) */
  tank: number;
  /** induló töltöttség (%) */
  level: number;
}

export const POI_DEFAULTS: PoiSettings = { fuel: false, cams: false, parks: false, weather: true, radius: 500, brands: [], hgv: false, adblue: false, lng: false, allDay: false, card: "", sameSide: false, tank: 0, level: 100 };
export const POI_RADII = [200, 500, 1000, 2000];
const KEY = "router.poi.v1";

export function loadPoiSettings(): PoiSettings {
  if (typeof window === "undefined") return POI_DEFAULTS;
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return s && typeof s === "object" ? { ...POI_DEFAULTS, ...s, brands: Array.isArray(s.brands) ? s.brands : [] } : POI_DEFAULTS;
  } catch {
    return POI_DEFAULTS;
  }
}
export function savePoiSettings(s: PoiSettings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* privát mód */ }
}

/** a beállításoknak megfelelő kutak (a márkaszűrő nélkül is kérhető – a márkalista számlálóihoz) */
export function filterFuel(list: FuelPoi[], s: PoiSettings, withBrands = true): FuelPoi[] {
  return list.filter((p) =>
    p.d <= s.radius &&
    (!s.hgv || p.flags & FUEL_FLAGS.hgv) &&
    (!s.adblue || p.flags & FUEL_FLAGS.adblue) &&
    (!s.lng || p.flags & FUEL_FLAGS.lng) &&
    (!s.allDay || p.flags & FUEL_FLAGS.allDay) &&
    (s.card !== "dkv" || p.flags & FUEL_FLAGS.dkv) &&
    (s.card !== "uta" || p.flags & FUEL_FLAGS.uta) &&
    (!s.sameSide || p.side === "r") &&
    (!withBrands || !s.brands.length || s.brands.includes(p.brand || OTHER)));
}
export const OTHER = "Egyéb";

/** márkaszínek: [háttér, betű, rövidítés] */
const BRANDS: Record<string, [string, string, string]> = {
  MOL: ["#e2001a", "#fff", "MOL"], Slovnaft: ["#e2001a", "#fff", "SLN"], INA: ["#003f87", "#fff", "INA"], Tifon: ["#e2001a", "#fff", "TIF"],
  OMV: ["#003a70", "#7fd320", "OMV"], Avanti: ["#e30613", "#fff", "AVT"], Petrom: ["#003a70", "#ffd100", "PTM"], Shell: ["#fbce07", "#dd1d21", "SH"],
  BP: ["#009b4d", "#ffe600", "BP"], Aral: ["#0064b4", "#fff", "ARL"], Esso: ["#fff", "#e4002b", "ESS"], TotalEnergies: ["#fff", "#ed0000", "TOT"],
  Eni: ["#ffd500", "#000", "ENI"], Orlen: ["#e30613", "#fff", "ORL"], Lukoil: ["#e31e24", "#fff", "LUK"], Avia: ["#e2001a", "#fff", "AVI"],
  Q8: ["#002f6c", "#ffd100", "Q8"], "Circle K": ["#da291c", "#fff", "CK"], JET: ["#ffd100", "#003da5", "JET"], Tamoil: ["#005baa", "#fff", "TAM"],
  Repsol: ["#ff8200", "#fff", "REP"], Cepsa: ["#e4002b", "#fff", "CEP"], Galp: ["#f26522", "#fff", "GLP"], Texaco: ["#000", "#e4002b", "TEX"],
  Petrol: ["#e2001a", "#fff", "PET"], Rompetrol: ["#e30613", "#fff", "ROM"], "AS 24": ["#e2001a", "#fff", "A24"], IDS: ["#002f6c", "#fff", "IDS"],
  Gazprom: ["#0079c1", "#fff", "GPN"], "NIS Petrol": ["#003da5", "#fff", "NIS"], EKO: ["#008c45", "#fff", "EKO"], Crodux: ["#00a651", "#fff", "CRO"],
  Turmöl: ["#e2001a", "#fff", "TUR"], Eurotruck: ["#1d4ed8", "#fff", "ETR"], "Diesel 24": ["#111", "#ffd100", "D24"], Neste: ["#0054a6", "#7ac143", "NES"],
  Socar: ["#00a551", "#fff", "SOC"], Westfalen: ["#e2001a", "#fff", "WF"], HEM: ["#e2001a", "#fff", "HEM"], Moya: ["#f58220", "#fff", "MOY"],
};
export function brandStyle(brand: string): { bg: string; fg: string; code: string } {
  const b = BRANDS[brand];
  if (b) return { bg: b[0], fg: b[1], code: b[2] };
  const code = brand ? brand.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 3).toUpperCase() : "KÚT";
  return { bg: "#334155", fg: "#fff", code };
}

export function fuelTags(p: FuelPoi): string[] {
  const f = p.flags;
  return [
    f & FUEL_FLAGS.hgv ? "kamionos" : "", f & FUEL_FLAGS.adblue ? "AdBlue" : "", f & FUEL_FLAGS.lng ? "LNG" : "", f & FUEL_FLAGS.cng ? "CNG" : "",
    f & FUEL_FLAGS.allDay ? "0–24" : "", f & FUEL_FLAGS.dkv ? "DKV" : "", f & FUEL_FLAGS.uta ? "UTA" : "", f & FUEL_FLAGS.card ? "flottakártya" : "", f & FUEL_FLAGS.auto ? "automata" : "",
  ].filter(Boolean);
}

export interface RefuelStop {
  /** eddig a km-ig mindenképp tankolni kell (a tartalék eléréséig) */
  latestKm: number;
  /** a javasolt kút (null: nincs megfelelő a szakaszon) */
  station: FuelPoi | null;
  km: number;
}

/**
 * Tankolási terv: hol kell tankolni, hogy a tank a 10%-os tartalék fölött maradjon.
 * A javasolt kút a lehető legkésőbbi, de az olcsóbb ország kútja megelőzi; előny a menetirány szerinti oldal,
 * a kamionos kút és a kis letérés. Tankolás után tele tankkal számolunk.
 */
export function refuelPlan(totalKm: number, consumption: number, tankL: number, levelPct: number, list: FuelPoi[]): { rangeKm: number; fullKm: number; stops: RefuelStop[] } {
  const per = Math.max(5, consumption) / 100;
  const RESERVE = 0.1;
  const rangeKm = Math.max(0, (tankL * (levelPct / 100 - RESERVE)) / per);
  const fullKm = (tankL * (1 - RESERVE)) / per;
  const stops: RefuelStop[] = [];
  let pos = 0;
  let reach = rangeKm;
  while (pos + reach < totalKm && stops.length < 12 && fullKm > 50) {
    const latest = pos + reach;
    // minél később, annál jobb (kevesebb megállás) – de az olcsóbb ország kútja megelőzi:
    // 10 cent / liter különbség kb. 300 km-rel korábbi megállást is megér (pl. tele tank a határ előtt)
    const score = (p: FuelPoi) => (p.side === "r" ? 0 : 60) + (p.flags & FUEL_FLAGS.hgv ? 0 : 25) + p.d / 20 + (latest - p.km) * 0.12 + (dieselNet(p.cc) ?? 1.6) * 350;
    const pick = (from: number, to: number) => list.filter((p) => p.km > from && p.km < to).sort((a, b) => score(a) - score(b))[0] ?? null;
    const station = pick(pos + 10, latest - 15) ?? pick(pos + 2, latest - 2);
    stops.push({ latestKm: latest, station, km: station?.km ?? latest });
    if (!station) break;
    pos = station.km;
    reach = fullKm;
  }
  return { rangeKm, fullKm, stops };
}
