"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { cetNow, upcomingBans } from "@/lib/bans";
import { COUNTRY_NAMES } from "@/lib/country-names";
import { flag } from "@/lib/format";

const DOW = ["vasárnap", "hétfő", "kedd", "szerda", "csütörtök", "péntek", "szombat"];
const MON = ["január", "február", "március", "április", "május", "június", "július", "augusztus", "szeptember", "október", "november", "december"];
const two = (n: number) => String(n).padStart(2, "0");
const span = (ms: number) => { const m = Math.max(0, Math.round(ms / 60000)); const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60); return d ? `${d} nap ${h} ó` : h ? `${h} ó ${m % 60} p` : `${m} p`; };
const hm = (t: number) => { const d = new Date(t); return `${DOW[d.getUTCDay()].slice(0, 3)} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`; };

/** Szám, ami az oldal betöltésekor felpörög a végértékre. Szerveren és mozgáscsökkentésnél a végérték látszik. */
export function CountUp({ value, suffix = "", ms = 1100 }: { value: number; suffix?: string; ms?: number }) {
  const [shown, setShown] = useState(value);
  const raf = useRef(0);
  useEffect(() => {
    if (!(value > 0) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      setShown(Math.round(value * (1 - Math.pow(1 - k, 4))));
      if (k < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [value, ms]);
  return <>{shown.toLocaleString("hu-HU")}{suffix}</>;
}

export interface ConsoleData {
  active: number;
  next?: { id: string; name: string; route: string; dep: string };
  docs: number;
  fleet: number;
}

/** Élő műszerfal a fejlécben: óra, úton lévő fuvarok, következő indulás, kamionstop */
export function HeroConsole({ data }: { data: ConsoleData }) {
  // az idő csak a böngészőben ismert: az első kirajzolás után indul
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    // a cetNow percre pontos: a másodpercet a gép órájából tesszük hozzá
    const tick = () => setNow(Math.floor(cetNow() / 60000) * 60000 + new Date().getSeconds() * 1000);
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, []);
  const minute = now === null ? null : Math.floor(now / 60000);
  const bans = useMemo(() => {
    if (minute === null) return null;
    const t = minute * 60000;
    const all = upcomingBans(t, 7, 40);
    const active = [...new Set(all.filter((b) => b.active).map((b) => b.cc))];
    const next = all.filter((b) => !b.active && b.start > t)[0];
    return { active, until: active.length ? Math.min(...all.filter((b) => b.active).map((b) => b.end)) : 0, next: next?.start };
  }, [minute]);
  const d = now === null ? null : new Date(now);
  const depMs = data.next ? Date.parse(`${data.next.dep}:00Z`) : 0;
  const row = "flex items-start justify-between gap-4 border-t border-white/10 px-4 py-3";
  const key = "shrink-0 font-mono text-[10px] font-bold uppercase tracking-[0.22em] text-white/40";
  return (
    <div className="rr-up relative w-full border-2 border-[#00ff9d]/70 bg-black/70 shadow-[8px_8px_0_0_#00ff9d] backdrop-blur-sm sm:max-w-[400px] xl:max-w-none" style={{ animationDelay: "0.5s" }}>
      <div className="flex items-center justify-between gap-3 bg-[#00ff9d] px-4 py-1.5 font-mono text-[10px] font-black uppercase tracking-[0.25em] text-black">
        <span className="flex items-center gap-2"><span className="relative flex h-2 w-2"><span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-black/60 motion-reduce:hidden" /><span className="relative h-2 w-2 rounded-full bg-black" /></span>Élő</span>
        <span>{d ? `${DOW[d.getUTCDay()]} · ${MON[d.getUTCMonth()]} ${d.getUTCDate()}.` : " "}</span>
      </div>
      <div className="px-4 pb-3 pt-4">
        <div className="font-mono text-[clamp(2.4rem,5vw,3.3rem)] font-black leading-none tracking-tight tabular-nums text-white" aria-label="Közép-európai idő">
          {d ? <>{two(d.getUTCHours())}<span className="rr-blink text-[#00ff9d]">:</span>{two(d.getUTCMinutes())}<span className="ml-1.5 text-[0.42em] text-white/45">{two(d.getUTCSeconds())}</span></> : <span className="text-white/20">--:--</span>}
        </div>
        <div className="mt-1 font-mono text-[10px] font-bold uppercase tracking-[0.22em] text-white/40">közép-európai idő</div>
      </div>
      <div className={row}>
        <span className={key}>Úton</span>
        <span className="text-right text-[13px] font-bold text-white">{data.active ? <><span className="text-[#00ff9d]">{data.active}</span> fuvar</> : <span className="font-normal text-white/55">most nincs úton fuvar</span>}{data.fleet > 0 && <span className="block text-[11px] font-normal text-white/45">{data.fleet} jármű a flottában</span>}</span>
      </div>
      <div className={row}>
        <span className={key}>Indul</span>
        {data.next ? (
          <Link href={`/planner?trip=${encodeURIComponent(data.next.id)}`} className="group min-w-0 text-right text-[13px] font-bold text-white transition hover:text-[#00ff9d]">
            <span className="block truncate">{data.next.route}</span>
            <span className="block text-[11px] font-normal text-white/55 group-hover:text-[#00ff9d]">{hm(depMs)}{now !== null && depMs > now ? ` · ${span(depMs - now)} múlva` : ""} →</span>
          </Link>
        ) : <span className="text-right text-[13px] text-white/55">nincs betervezett indulás</span>}
      </div>
      <Link href="/app/bans" className={`${row} group transition hover:bg-white/[0.04]`}>
        <span className={key}>Kamionstop</span>
        <span className="min-w-0 text-right text-[13px] font-bold text-white">
          {!bans ? <span className="text-white/30">…</span> : bans.active.length ? (
            <><span className="text-rose-400">tilalom</span> · még {span(bans.until - now!)}<span className="block text-[14px] leading-tight tracking-[0.06em]" title={bans.active.map((c) => COUNTRY_NAMES[c] ?? c).join(", ")}>{bans.active.slice(0, 8).map(flag).join(" ")}</span></>
          ) : <><span className="text-[#00ff9d]">szabad az út</span>{bans.next !== undefined && <span className="block text-[11px] font-normal text-white/55">következő: {hm(bans.next)}</span>}</>}
        </span>
      </Link>
      {data.docs > 0 && (
        <Link href="/app/vehicles" className={`${row} bg-amber-400/10 transition hover:bg-amber-400/20`}>
          <span className={`${key} !text-amber-300`}>Határidő</span>
          <span className="text-right text-[13px] font-bold text-amber-200">{data.docs} okmány lejár vagy lejárt →</span>
        </Link>
      )}
    </div>
  );
}
