/** Időjárás az út mentén: típusok, ikonok és a kamionos figyelmeztetések. */

export interface WxRequestPoint { lat: number; lon: number; /** UTC ISO időpont */ t: string }

export interface WxPoint {
  lat: number;
  lon: number;
  /** az előrejelzés időpontja (UTC ISO) – a kért időhöz legközelebbi */
  time: string;
  /** °C */
  temp: number;
  /** szél, m/s */
  wind: number;
  /** szélirány: ahonnan fúj (fok, 0 = észak) */
  dir?: number;
  /** széllökés, m/s (ha van adat) */
  gust: number | null;
  /** csapadék mm / óra */
  precip: number;
  /** a szolgáltató jelkódja (pl. "lightrain", "clearsky_day") */
  symbol: string;
}

export interface WxStop extends WxPoint {
  km: number;
  /** helyi (naiv) érkezési idő */
  eta: string;
  label: string;
}

const ICONS: [RegExp, string, string][] = [
  [/thunder/, "⛈️", "zivatar"], [/snow/, "🌨️", "havazás"], [/sleet/, "🌨️", "havas eső"], [/heavyrain/, "🌧️", "erős eső"],
  [/rain/, "🌦️", "eső"], [/fog/, "🌫️", "köd"], [/cloudy/, "☁️", "felhős"], [/partlycloudy/, "⛅", "változó"],
  [/fair_night|clearsky_night/, "🌙", "derült"], [/fair/, "🌤️", "kevés felhő"], [/clearsky/, "☀️", "derült"],
];
export function wxIcon(symbol: string): { icon: string; text: string } {
  // a „partlycloudy” a „cloudy” előtt vizsgálandó
  if (/partlycloudy/.test(symbol)) return { icon: /night/.test(symbol) ? "☁️" : "⛅", text: "változó felhőzet" };
  for (const [re, icon, text] of ICONS) if (re.test(symbol)) return { icon, text };
  return { icon: "🌡️", text: "" };
}

/** kamionos szempontú veszélyek az adott ponton */
export function wxWarnings(p: WxPoint): string[] {
  const out: string[] = [];
  const g = p.gust ?? p.wind * 1.6;
  if (g >= 20) out.push(`viharos szél (${Math.round(g * 3.6)} km/h lökések) – üres / ponyvás szerelvénynél veszélyes`);
  else if (g >= 15) out.push(`erős szél (${Math.round(g * 3.6)} km/h lökések)`);
  if (/snow|sleet/.test(p.symbol)) out.push(p.precip >= 1 ? "erős havazás – téli gumi, hólánc" : "havazás, csúszós út");
  else if (p.precip > 0.1 && p.temp <= 0.5) out.push("ónos eső / jegesedés veszélye");
  else if (p.precip >= 4) out.push("felhőszakadás, vízátfolyás");
  if (/fog/.test(p.symbol)) out.push("köd, rossz látás");
  if (p.temp <= -10) out.push(`kemény fagy (${Math.round(p.temp)} °C) – gázolaj-dermedés`);
  return out;
}
