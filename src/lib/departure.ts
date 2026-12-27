import { applyPlan, autoPlan } from "./schedule";
import type { CostInputs, RouteOptions, RouteResult } from "./types";

type Sched = Pick<RouteOptions, "departure" | "flexRules" | "waitBans" | "stopMins" | "stopWindows" | "crew">;

export interface DepartureOption {
  departure: string;
  arrival: string;
  /** indulástól érkezésig (óra) */
  totalH: number;
  waitH: number;
  rests: number;
  totalEur: number;
  /** súlyos figyelmeztetések (tilalomba futás, pihenőidő-sértés) */
  danger: number;
}

const H = 3600_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16);
export const isoMs = (s: string) => Date.parse(`${s.slice(0, 16)}:00Z`);

/** az út menetrendje óránként eltolt indulásokkal: tilalmak, szünetek, napi pihenők, napi költségek */
export function departureOptions(route: RouteResult, sched: Sched, weight: number, costs: CostInputs, fromIso: string, hours: number): DepartureOption[] {
  const t0 = Math.ceil(isoMs(fromIso) / H) * H;
  const out: DepartureOption[] = [];
  // az útszakaszok időpontjai itt nem kellenek: nélkülük a számítás sokkal gyorsabb
  const lean: RouteResult = { ...route, sections: [] };
  const endMin = Math.max(0, Number(sched.stopMins?.[sched.stopMins.length - 1]) || 0);
  for (let k = 0; k < hours; k++) {
    const s = { ...sched, departure: iso(t0 + k * H) };
    const r = applyPlan(lean, autoPlan(lean, s, weight), s, weight, costs);
    // „odaér”: amikor a célnál fogadják – zárva tartó rakodóhelynél a nyitás, nem a kapu elé érkezés
    const arrival = r.schedule.finish ? iso(isoMs(r.schedule.finish) - endMin * 60000) : r.schedule.arrival;
    out.push({
      departure: s.departure, arrival, totalH: (isoMs(arrival) - isoMs(s.departure)) / H,
      waitH: r.schedule.waitH, rests: r.schedule.dailyRests, totalEur: r.totalEur, danger: r.warnings.filter((w) => w.severity === "danger").length,
    });
  }
  return out;
}

/** egyenlőségnél a kevesebb állással járó (rövidebb) út, aztán a korábbi indulás nyer */
const better = (a: DepartureOption, b: DepartureOption, key: (x: DepartureOption) => number) => a.danger - b.danger || key(a) - key(b) || Math.round((a.totalH - b.totalH) * 4) || a.departure.localeCompare(b.departure);
const min = (l: DepartureOption[], key: (x: DepartureOption) => number) => l.reduce<DepartureOption | null>((m, x) => (!m || better(x, m, key) < 0 ? x : m), null);

export interface DepartureAdvice {
  /** a leghamarabb odaérő indulás */
  earliest: DepartureOption | null;
  /** a legrövidebb (legkevesebb állással járó) út; ha több is van, a legkorábbi */
  shortest: DepartureOption | null;
  cheapest: DepartureOption | null;
  /** a legkésőbbi indulás, amellyel a határidőre odaér */
  latest: DepartureOption | null;
}

export function adviseDeparture(list: DepartureOption[], deadline?: string): DepartureAdvice {
  const dl = deadline ? isoMs(deadline) : null;
  const inTime = dl === null ? list : list.filter((x) => isoMs(x.arrival) <= dl);
  const clean = inTime.filter((x) => !x.danger);
  const pool = clean.length ? clean : inTime;
  return {
    earliest: min(pool, (x) => isoMs(x.arrival)),
    shortest: min(pool, (x) => Math.round(x.totalH * 4)),
    cheapest: min(pool, (x) => Math.round(x.totalEur)),
    latest: dl === null ? null : pool.reduce<DepartureOption | null>((m, x) => (!m || x.departure > m.departure ? x : m), null),
  };
}
