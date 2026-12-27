"use client";

import { useMemo, useState } from "react";
import { Card } from "./ui";
import { adviseDeparture, departureOptions, type DepartureOption } from "@/lib/departure";
import { dt, dur, eur } from "@/lib/format";
import type { CostInputs, RouteOptions, RouteResult } from "@/lib/types";

const HOURS = 168;
const localIso = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

/** Mikor érdemes indulni: a következő egy hét minden órájára kiszámolt menetrend */
export default function DepartureCard({ route, sched, weight, costs, onPick }: {
  route: RouteResult; sched: Pick<RouteOptions, "departure" | "flexRules" | "waitBans" | "stopMins" | "stopWindows" | "crew">; weight: number; costs: CostInputs; onPick: (departure: string) => void;
}) {
  const [from, setFrom] = useState<string | null>(null);
  const [deadline, setDeadline] = useState("");
  const list = useMemo(() => (from ? departureOptions(route, sched, weight, costs, from, HOURS) : []), [from, route, sched, weight, costs]);
  const a = useMemo(() => adviseDeparture(list, deadline || undefined), [list, deadline]);
  const card = (icon: "clock", body: React.ReactNode) => <Card icon={icon} title="Mikor induljon?" hint="Egy hét minden órájára: tilalmak, szünetek, napi pihenők">{body}</Card>;
  if (!from) return card("clock", <button type="button" className="btn w-full" onClick={() => setFrom(localIso())}>Legjobb indulás keresése</button>);

  const max = Math.max(...list.map((x) => x.totalH)), min = Math.min(...list.map((x) => x.totalH));
  const picks: [string, DepartureOption | null][] = deadline
    ? [["Legkésőbb így ér oda", a.latest], ["Legrövidebb út", a.shortest], ["Legolcsóbb", a.cheapest]]
    : [["Leghamarabb odaér", a.earliest], ["Legrövidebb út", a.shortest], ["Legolcsóbb", a.cheapest]];
  const shown = picks.filter((x): x is [string, DepartureOption] => !!x[1]);
  const merged = new Map<string, { labels: string[]; o: DepartureOption }>();
  for (const [l, o] of shown) { const m = merged.get(o.departure); if (m) m.labels.push(l); else merged.set(o.departure, { labels: [l], o }); }
  const cur = sched.departure.slice(0, 13);
  const days = list.filter((x, i) => i === 0 || x.departure.endsWith("T00:00"));
  return card("clock", (
    <>
      <label className="block">
        <span className="mb-1 block text-[12px] font-bold">Mikorra kell odaérnie? (nem kötelező)</span>
        <input type="datetime-local" className="field w-full" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
      </label>
      {merged.size === 0 ? (
        <p className="mt-3 border-2 border-red-600 bg-red-50 p-2.5 text-[12.5px] font-bold text-red-900" role="status">Erre az időpontra egy héten belüli indulással nem ér oda.</p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {[...merged.values()].map(({ labels, o }) => {
            const on = o.departure === sched.departure.slice(0, 16);
            return (
              <li key={o.departure}>
                <button type="button" aria-pressed={on} onClick={() => onPick(o.departure)} className={`w-full border-2 p-2.5 text-left transition ${on ? "border-black bg-[#eafff5]" : "border-black/15 bg-white hover:border-black"}`}>
                  <span className="flex items-baseline justify-between gap-2"><span className="text-[12px] font-bold">{labels.join(" · ")}</span><span className="text-[12.5px] font-black tabular-nums">{eur(o.totalEur)}</span></span>
                  <span className="mt-0.5 block text-[14px] font-black tabular-nums">{dt(o.departure)} → {dt(o.arrival)}</span>
                  <span className="block text-[11.5px] text-black/60">{dur(o.totalH * 60)} az úton{o.rests ? ` · ${o.rests} napi pihenő` : ""}{o.waitH > 0 ? ` · ${dur(o.waitH * 60)} várakozás (tilalom, nyitás)` : ""}{o.danger ? " · figyelmeztetéssel" : ""}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-4 text-[12px] font-bold">Teljes menetidő az indulás órája szerint</div>
      <div className="mt-1.5 flex h-16 items-end border-b-2 border-black">
        {list.map((o) => (
          <button key={o.departure} type="button" tabIndex={-1} onClick={() => onPick(o.departure)} title={`${dt(o.departure)} → ${dt(o.arrival)} · ${dur(o.totalH * 60)}`} aria-label={`Indulás: ${dt(o.departure)}`}
            className="flex h-full min-w-0 flex-1 items-end hover:bg-black/10">
            <span className={`block w-full ${o.departure.startsWith(cur) ? "bg-black" : o.danger ? "bg-red-500" : o.waitH > 0 ? "bg-[#ff8a00]" : "bg-[#00c97b]"}`} style={{ height: `${25 + 75 * ((o.totalH - min) / Math.max(1, max - min))}%` }} />
          </button>
        ))}
      </div>
      <div className="relative mt-1 h-4 text-[10.5px] text-black/60">
        {days.map((x) => { const i = list.indexOf(x); return i > HOURS - 12 || (i === 0 && days[1] && list.indexOf(days[1]) < 18) ? null : <span key={x.departure} className="absolute" style={{ left: `${(i / HOURS) * 100}%` }}>{dt(x.departure).split(" ")[0]}</span>; })}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-black/65">
        <span><i className="mr-1 inline-block h-2 w-2 bg-[#00c97b]" />akadálytalan</span><span><i className="mr-1 inline-block h-2 w-2 bg-[#ff8a00]" />várakozik (tilalom, nyitás)</span>
        {list.some((x) => x.danger) && <span><i className="mr-1 inline-block h-2 w-2 bg-red-500" />szabályba ütközik</span>}<span><i className="mr-1 inline-block h-2 w-2 bg-black" />a beállított indulás</span>
      </div>
      <p className="mt-2 text-[11px] leading-snug text-black/55">Kattints egy javaslatra vagy oszlopra, és azzal az indulással számol tovább. A forgalmi dugókat nem ismeri.</p>
    </>
  ));
}
