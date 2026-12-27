"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { STATUS_LABEL, type TripStatus } from "@/lib/trip-status";

export interface BoardTrip { id: string; name: string; from: string; to: string; dep: string; arr: string; km: number; eur: number; vehicle: string; status: TripStatus }

const DAY = 86400_000;
const ms = (iso: string) => Date.parse(`${iso}:00Z`);
const DOW = ["hétfő", "kedd", "szerda", "csütörtök", "péntek", "szombat", "vasárnap"];
const MON = ["jan.", "febr.", "márc.", "ápr.", "máj.", "jún.", "júl.", "aug.", "szept.", "okt.", "nov.", "dec."];
const monday = (t: number) => { const d0 = Math.floor(t / DAY) * DAY; return d0 - ((new Date(d0).getUTCDay() + 6) % 7) * DAY; };
const dm = (t: number) => { const d = new Date(t); return `${MON[d.getUTCMonth()]} ${d.getUTCDate()}.`; };
const hm = (t: number) => { const d = new Date(t); return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
const full = (t: number) => `${DOW[(new Date(t).getUTCDay() + 6) % 7].slice(0, 3)} ${dm(t)} ${hm(t)}`;
const hours = (x: number) => { const h = Math.round(x / 3600_000); return h >= 48 ? `${Math.floor(h / 24)} nap ${h % 24} ó` : `${h} ó`; };

interface Bar { t: BoardTrip; a: number; b: number; lane: number; clash: boolean }

/** Heti tábla: járművenként egy sor, a fuvarok sávként; az ugyanarra a járműre eső átfedés ütközés */
export default function BoardView({ trips: initial, fleet: fleetItems, now, undated }: { trips: BoardTrip[]; fleet: { name: string; v: unknown }[]; now: number; undated: number }) {
  const [trips, setTrips] = useState(initial);
  const [msg, setMsg] = useState("");
  const fleet = useMemo(() => fleetItems.map((f) => f.name), [fleetItems]);
  const [week, setWeek] = useState(() => monday(now));
  /** áthelyezés másik kamionra: a fuvar a jármű nevét és műszaki adatait is megkapja */
  const move = async (t: BoardTrip, name: string) => {
    const f = fleetItems.find((x) => x.name === name);
    if (!f || name === t.vehicle) return;
    setMsg("");
    setTrips((x) => x.map((y) => (y.id === t.id ? { ...y, vehicle: name } : y)));
    const res = await fetch(`/api/trips/${t.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ vehicleName: name, vehicle: f.v }) }).catch(() => null);
    if (!res?.ok) { setTrips((x) => x.map((y) => (y.id === t.id ? { ...y, vehicle: t.vehicle } : y))); setMsg("Az áthelyezés nem sikerült."); }
    else setMsg(`„${t.name}” áthelyezve: ${name}. A költség még az előző járművel számolt – nyisd meg és mentsd újra, ha a két kamion eltér.`);
  };
  const end = week + 7 * DAY;
  const rows = useMemo(() => {
    const names = [...fleet];
    for (const t of trips) if (!names.includes(t.vehicle)) names.push(t.vehicle);
    return names.map((name) => {
      const all = trips.filter((t) => t.vehicle === name).map((t) => ({ t, a: ms(t.dep), b: ms(t.arr) })).sort((x, y) => x.a - y.a);
      const laneEnd: number[] = [];
      const bars: Bar[] = all.filter((x) => x.b > week && x.a < end).map((x) => {
        let lane = laneEnd.findIndex((e) => e <= x.a);
        if (lane < 0) lane = laneEnd.length;
        laneEnd[lane] = x.b;
        // ütközés: a jármű bármely másik fuvarával átfed (a hét szélén túl is)
        return { ...x, lane, clash: all.some((y) => y.t.id !== x.t.id && y.a < x.b && y.b > x.a) };
      });
      const busy = bars.reduce((s, x) => s + Math.min(x.b, end) - Math.max(x.a, week), 0);
      // mikor szabadul fel: a most futó fuvar vége
      const running = all.find((x) => x.a <= now && x.b > now);
      const next = all.find((x) => x.a > now);
      return { name, bars, lanes: Math.max(1, laneEnd.length), busy, running, next, inFleet: fleet.includes(name) };
    });
  }, [trips, fleet, week, end, now]);
  const shown = rows.filter((r) => r.inFleet || r.bars.length);
  const count = shown.reduce((s, r) => s + r.bars.length, 0);
  const clashes = shown.reduce((s, r) => s + r.bars.filter((b) => b.clash).length, 0);
  const free = shown.filter((r) => r.inFleet && !r.bars.length).length;
  const pct = (t: number) => `${(Math.max(0, Math.min(1, (t - week) / (7 * DAY))) * 100).toFixed(3)}%`;
  const thisWeek = monday(now) === week;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" onClick={() => setWeek((w) => w - 7 * DAY)} aria-label="Előző hét">←</button>
        <div className="min-w-[190px] text-center font-mono text-[13px] font-bold uppercase tracking-[0.1em]" aria-live="polite">{dm(week)} – {dm(end - DAY)}</div>
        <button type="button" className="btn" onClick={() => setWeek((w) => w + 7 * DAY)} aria-label="Következő hét">→</button>
        {!thisWeek && <button type="button" className="btn" onClick={() => setWeek(monday(now))}>Ez a hét</button>}
        <Link href="/planner" className="btn-primary ml-auto">+ Új fuvar</Link>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {[[String(count), "fuvar a héten", ""], [String(free), "jármű szabad egész héten", ""], [String(clashes), "ütköző fuvar", clashes ? "border-red-600 bg-red-50 text-red-900" : ""]].map(([v, l, tone]) => (
          <div key={l} className={`border-2 border-black bg-white p-3 sm:p-4 ${tone}`}><div className="text-[26px] font-black leading-none tabular-nums">{v}</div><div className="mt-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] opacity-60">{l}</div></div>
        ))}
      </div>

      {!shown.length ? (
        <div className="border-2 border-dashed border-black/25 bg-white p-8 text-center text-[14px] text-black/65">
          Még nincs mit beosztani. Ments el egy fuvart indulási időponttal a tervezőben, és vedd fel a kamionjaidat a <Link href="/app/vehicles" className="font-bold underline">Járműveim</Link> oldalon.
        </div>
      ) : (
        <div className="overflow-x-auto border-2 border-black bg-white">
          <div className="min-w-[860px]">
            <div className="grid grid-cols-[170px_1fr] border-b-2 border-black bg-black text-white">
              <div className="px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-white/60">Jármű</div>
              <div className="grid grid-cols-7">
                {DOW.map((d, i) => {
                  const day = week + i * DAY, today = Math.floor(now / DAY) * DAY === day;
                  return <div key={d} className={`border-l border-white/15 px-2 py-2 text-[11.5px] font-bold ${today ? "bg-[#00ff9d] text-black" : i >= 5 ? "text-white/60" : ""}`}>{d.slice(0, 3)} <span className="font-normal opacity-70">{dm(day)}</span></div>;
                })}
              </div>
            </div>
            {shown.map((r) => (
              <div key={r.name} className="grid grid-cols-[170px_1fr] border-b border-black/10 last:border-b-0">
                <div className="border-r-2 border-black/10 px-3 py-2.5">
                  <div className="truncate text-[13px] font-bold" title={r.name}>{r.name}</div>
                  <div className={`mt-0.5 text-[11px] ${r.running ? "text-black/55" : "font-bold text-[#00875a]"}`}>
                    {r.running ? `úton · szabad: ${full(r.running.b)}` : r.next ? `szabad · indul: ${full(r.next.a)}` : "szabad"}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-black/40">{Math.round((r.busy / (7 * DAY)) * 100)}% foglalt</div>
                </div>
                <div className="relative h-full" style={{ minHeight: `${r.lanes * 38 + 10}px` }}>
                  <div className="absolute inset-0 grid grid-cols-7" aria-hidden>{DOW.map((d, i) => <div key={d} className={`border-l border-black/[0.07] ${i >= 5 ? "bg-black/[0.03]" : ""}`} />)}</div>
                  {thisWeek && <div aria-hidden className="absolute bottom-0 top-0 z-[2] w-0.5 bg-rose-500" style={{ left: pct(now) }} />}
                  {r.bars.map((b) => (
                    <Link key={b.t.id} href={`/planner?trip=${encodeURIComponent(b.t.id)}`}
                      title={`${b.t.name}\n${b.t.from} → ${b.t.to}\n${full(b.a)} – ${full(b.b)} (${hours(b.b - b.a)})\n${b.t.km.toLocaleString("hu-HU")} km · ${b.t.eur.toLocaleString("hu-HU")} € · ${STATUS_LABEL[b.t.status]}${b.clash ? "\nÜTKÖZÉS: ez a jármű ekkor másik fuvaron is van" : ""}`}
                      className={`rr-bar absolute z-[1] flex origin-left items-center overflow-hidden border-2 px-1.5 text-[11px] font-bold leading-tight transition hover:z-[3] hover:shadow-[3px_3px_0_0_#000] ${b.clash ? "border-red-700 bg-red-500 text-white" : b.t.status === "done" || b.t.status === "invoiced" ? "border-black/40 bg-black/15 text-black/70" : b.t.status === "active" ? "border-black bg-black text-[#00ff9d]" : "border-black bg-[#00ff9d] text-black"} ${b.a < week ? "border-l-0" : ""} ${b.b > end ? "border-r-0" : ""}`}
                      style={{ left: pct(b.a), width: `max(14px, calc(${pct(b.b)} - ${pct(b.a)}))`, top: `${b.lane * 38 + 6}px`, height: "32px" }}>
                      <span className="truncate">{b.clash ? "⚠ " : ""}{b.t.from} → {b.t.to}</span>
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {count > 0 && (
        <section>
          <h2 className="mb-2 font-mono text-[11px] font-bold uppercase tracking-[0.2em] text-black/50">A hét fuvarai időrendben</h2>
          <ul className="divide-y divide-black/10 border-2 border-black bg-white">
            {shown.flatMap((r) => r.bars.map((b) => ({ ...b, vehicle: r.name }))).sort((x, y) => x.a - y.a).map((b) => (
              <li key={b.t.id} className="flex flex-wrap items-center gap-x-2 pr-3">
                <Link href={`/planner?trip=${encodeURIComponent(b.t.id)}`} className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2.5 transition hover:bg-[#00ff9d]/20">
                  <span className="w-[150px] shrink-0 font-mono text-[12px] font-bold tabular-nums">{full(b.a)}</span>
                  <span className="min-w-0 flex-1 text-[13.5px]"><b>{b.t.from} → {b.t.to}</b> <span className="text-black/55">· {b.t.name}</span></span>
                  <span className="text-[12px] text-black/60">érkezik: {full(b.b)} · {b.t.km.toLocaleString("hu-HU")} km · {STATUS_LABEL[b.t.status]}</span>
                  {b.clash && <span className="bg-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white">ütközik</span>}
                </Link>
                {fleet.length > 0 ? (
                  <select aria-label={`${b.t.name}: melyik jármű viszi`} value={fleet.includes(b.vehicle) ? b.vehicle : ""} onChange={(e) => move(b.t, e.target.value)} className={`mb-2 max-w-[190px] cursor-pointer border-2 bg-white px-2 py-1.5 text-[12px] font-bold sm:mb-0 ${b.clash ? "border-red-600" : "border-black/20"}`}>
                    {!fleet.includes(b.vehicle) && <option value="">– válassz járművet –</option>}
                    {fleet.map((n) => <option key={n} value={n}>🚚 {n}</option>)}
                  </select>
                ) : <span className="text-[12px] text-black/50">{b.vehicle}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {msg && <p role="status" className="border-2 border-black bg-[#00ff9d]/20 px-3 py-2 text-[13px]">{msg}</p>}
      <p className="text-[12px] text-black/50">
        A fuvar a mentéskor kiválasztott flottajárműhöz tartozik, és a fenti listában másik kamionra tehető. A régebbi mentéseket a jármű műszaki adatai alapján párosítjuk. A lemondott fuvarok nem szerepelnek.
        {undated > 0 && ` ${undated} mentett fuvarnak nincs használható indulási vagy érkezési ideje, ezek nem szerepelnek a táblán.`}
      </p>
    </div>
  );
}
