import type { LngLat } from "./types";

export interface ElevationProfile {
  /** km-szelvények (egyenletes lépésköz) */
  km: number[];
  /** tengerszint feletti magasság (m) */
  h: number[];
  /** a mintavételi pontok ([lng,lat]) – a térképes jelöléshez */
  pts: LngLat[];
  stepKm: number;
}

export interface Climb {
  /** kezdő / záró km */
  from: number;
  to: number;
  /** átlagos meredekség (%, emelkedő pozitív) */
  grade: number;
  /** szintkülönbség (m) */
  gain: number;
}

export interface ElevationStats {
  ascent: number;
  descent: number;
  max: number;
  min: number;
  maxKm: number;
  /** a legkeményebb emelkedők és lejtők (legalább ~2 km hosszú, ≥ 3%) */
  climbs: Climb[];
}

/** simított magasságok (mozgó átlag ~1,5 km-en): az adat zaja ne számítson emelkedésnek */
export function smooth(p: ElevationProfile): number[] {
  const w = Math.max(1, Math.round(0.75 / p.stepKm));
  const out: number[] = [];
  for (let i = 0; i < p.h.length; i++) {
    let s = 0, n = 0;
    for (let j = Math.max(0, i - w); j <= Math.min(p.h.length - 1, i + w); j++) { s += p.h[j]; n++; }
    out.push(s / n);
  }
  return out;
}

export function elevationStats(p: ElevationProfile): ElevationStats {
  const h = smooth(p);
  let ascent = 0, descent = 0, max = -Infinity, min = Infinity, maxKm = 0;
  for (let i = 0; i < h.length; i++) {
    if (h[i] > max) { max = h[i]; maxKm = p.km[i]; }
    if (h[i] < min) min = h[i];
    if (i) { const d = h[i] - h[i - 1]; if (d > 0) ascent += d; else descent -= d; }
  }
  // meredek szakaszok: ~2 km-es ablak átlagos meredeksége ≥ 3% – az összefüggő ablakok egy szakaszt adnak
  const win = Math.max(2, Math.round(2 / p.stepKm));
  const climbs: Climb[] = [];
  let cur: { a: number; b: number; sign: number } | null = null;
  const flush = () => {
    if (!cur) return;
    const len = p.km[cur.b] - p.km[cur.a];
    const gain = h[cur.b] - h[cur.a];
    if (len >= 1.5) climbs.push({ from: p.km[cur.a], to: p.km[cur.b], grade: Math.round((gain / (len * 1000)) * 1000) / 10, gain: Math.round(gain) });
    cur = null;
  };
  for (let i = 0; i + win < h.length; i++) {
    const g = (h[i + win] - h[i]) / ((p.km[i + win] - p.km[i]) * 1000);
    const sign = g >= 0.03 ? 1 : g <= -0.03 ? -1 : 0;
    if (sign && cur && cur.sign === sign && i <= cur.b) cur.b = i + win;
    else { flush(); if (sign) cur = { a: i, b: i + win, sign }; }
  }
  flush();
  climbs.sort((a, b) => Math.abs(b.gain) - Math.abs(a.gain));
  return { ascent: Math.round(ascent), descent: Math.round(descent), max: Math.round(max), min: Math.round(min), maxKm, climbs: climbs.slice(0, 6) };
}

/** az útvonal ritkítása a feltöltéshez: a `minKm`-nél sűrűbb pontok kimaradnak */
export function thin(line: LngLat[], minKm: number): LngLat[] {
  if (line.length < 3) return line;
  const out: LngLat[] = [line[0]];
  let last = line[0];
  for (let i = 1; i < line.length - 1; i++) {
    const p = line[i];
    const k = 111.32 * Math.cos((p[1] * Math.PI) / 180);
    if (Math.hypot((p[0] - last[0]) * k, (p[1] - last[1]) * 110.57) >= minKm) { out.push(p); last = p; }
  }
  out.push(line[line.length - 1]);
  return out.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]);
}
