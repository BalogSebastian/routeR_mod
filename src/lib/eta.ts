import type { RoadSection, RouteResult } from "./types";

const naive = (iso: string) => Date.parse(`${iso.slice(0, 16)}:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 16);

/**
 * Mikor ér a jármű az útvonal f arányú pontjára (a menetrend szerint, pihenőkkel együtt), és melyik úton van ott.
 * Az idő „naiv” helyi idő (az indulás időzónájában), ISO-formában – ahogy a menetrend többi része is.
 */
export function etaAt(route: RouteResult, f: number): { iso: string; section: RoadSection } | null {
  const list = route.sections;
  if (!list?.length) return null;
  let s = list[list.length - 1];
  for (const x of list) if (f <= x.f1) { s = x; break; }
  if (!s.start || !s.end) return null;
  const t0 = naive(s.start), t1 = naive(s.end);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return null;
  const k = s.f1 > s.f0 ? Math.max(0, Math.min(1, (f - s.f0) / (s.f1 - s.f0))) : 0;
  return { iso: toIso(t0 + k * (t1 - t0)), section: s };
}

/** a „naiv” helyi idő valódi időponttá (UTC ISO) alakítva – a böngésző időzónája szerint */
export const localToUtc = (iso: string) => new Date(`${iso.slice(0, 16)}:00`).toISOString();
