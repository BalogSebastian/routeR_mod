"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { SidebarData } from "@/lib/app-data";
import { cetNow, upcomingBans } from "@/lib/bans";
import { COUNTRY_NAMES } from "@/lib/country-names";
import { flag } from "@/lib/format";
import { DIESEL } from "@/lib/pois";

/* ---------- élő menü-jelvények (jóváhagyásra várók, friss sofőr-megnyitások) ---------- */

export function useSidebarData(): SidebarData | null {
  const path = usePathname();
  const [data, setData] = useState<SidebarData | null>(null);
  const load = useCallback(async () => {
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    const r = await fetch("/api/app/sidebar", { cache: "no-store" }).catch(() => null);
    if (r?.ok) setData((await r.json().catch(() => null)) as SidebarData | null);
  }, []);
  // oldalváltáskor (pl. mentés vagy jóváhagyás után) és percenként frissül
  useEffect(() => {
    let alive = true;
    fetch("/api/app/sidebar", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: SidebarData | null) => { if (alive && j) setData(j); })
      .catch(() => {});
    return () => { alive = false; };
  }, [path]);
  useEffect(() => {
    const id = window.setInterval(load, 60_000);
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", load);
    window.addEventListener("routeR:refresh", load);
    return () => { clearInterval(id); window.removeEventListener("focus", load); document.removeEventListener("visibilitychange", load); window.removeEventListener("routeR:refresh", load); };
  }, [load]);
  return data;
}

/* ---------- élő blokk a menüben: kamionstop, gázolajárak, saját 30 nap ---------- */

/** szigetországok: kamionnal nem esnek útba, a rangsorban csak zavarnának */
const ISLANDS = ["MT", "CY"];
const DOW = ["vas", "hét", "kedd", "sze", "csüt", "pén", "szo"];
const hm = (t: number) => { const d = new Date(t); return `${DOW[d.getUTCDay()]} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
const span = (ms: number) => { const m = Math.max(0, Math.round(ms / 60000)); const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60); return d ? `${d} nap ${h} ó` : h ? `${h} ó ${m % 60} p` : `${m} p`; };
const num = (n: number) => Math.round(n).toLocaleString("hu-HU");
const BOX = "block border border-white/12 bg-black/45 px-3 py-2.5 backdrop-blur transition hover:border-[#00ff9d]/70";
const HEAD = "flex items-center justify-between font-mono text-[9.5px] font-bold uppercase tracking-[0.2em] text-white/45";

function Flags({ list }: { list: string[] }) {
  return (
    <span className="text-[15px] leading-none tracking-[0.08em]" title={list.map((c) => COUNTRY_NAMES[c] ?? c).join(", ")}>
      {list.slice(0, 7).map(flag).join(" ")}{list.length > 7 && <span className="ml-1 align-middle font-mono text-[10px] font-bold text-white/55">+{list.length - 7}</span>}
    </span>
  );
}

export function SideLive({ data, onNav }: { data: SidebarData | null; onNav?: () => void }) {
  // az idő csak a böngészőben ismert: az első kirajzolás üres, utána percenként frissül
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(cetNow());
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 60_000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, []);
  const bans = useMemo(() => {
    if (now === null) return null;
    const all = upcomingBans(now, 7, 40);
    const active = all.filter((b) => b.active);
    const next = all.filter((b) => !b.active && b.start > now);
    const first = next[0]?.start;
    return {
      active: [...new Set(active.map((b) => b.cc))],
      until: active.length ? Math.min(...active.map((b) => b.end)) : 0,
      start: first,
      next: first === undefined ? [] : [...new Set(next.filter((b) => b.start - first < 2 * 3600_000).map((b) => b.cc))],
    };
  }, [now]);
  const cheap = useMemo(() => Object.entries(DIESEL.diesel).map(([cc, p]) => ({ cc, net: p.net })).filter((x) => x.net > 0 && !ISLANDS.includes(x.cc)).sort((a, b) => a.net - b.net), []);
  const rows = [...cheap.slice(0, 3), ...(cheap.slice(0, 3).some((x) => x.cc === "HU") ? [] : cheap.filter((x) => x.cc === "HU"))];
  const top = cheap[cheap.length - 1]?.net || 1;
  const m = data?.month;
  return (
    <div className="relative z-10 space-y-2">
      <Link href="/app/bans" onClick={onNav} className={BOX}>
        <span className={HEAD}><span>Kamionstop · 40 t</span><span className="text-[#00ff9d]">naptár →</span></span>
        {!bans ? <span className="mt-2 block h-9" /> : (
          <>
            {bans.active.length > 0 && (
              <span className="mt-2 flex items-center gap-2">
                <span className="relative flex h-2 w-2 shrink-0"><span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-rose-500/70 motion-reduce:hidden" /><span className="relative h-2 w-2 rounded-full bg-rose-500" /></span>
                <span className="min-w-0"><span className="block text-[11.5px] font-bold text-white">Most tilalom · még {span(bans.until - now!)}</span><Flags list={bans.active} /></span>
              </span>
            )}
            {bans.start !== undefined ? (
              <span className="mt-2 block">
                <span className="block text-[11.5px] font-bold text-white">{bans.active.length ? "Következő" : "Most nincs tilalom · következő"}: {hm(bans.start)} <span className="font-normal text-white/55">· {span(bans.start - now!)} múlva</span></span>
                <Flags list={bans.next} />
              </span>
            ) : !bans.active.length && <span className="mt-2 block text-[11.5px] text-white/70">A következő 7 napban nincs tilalom.</span>}
          </>
        )}
      </Link>
      <Link href="/app/fuel" onClick={onNav} className={BOX}>
        <span className={HEAD}><span>Gázolaj · nettó €/l</span><span className="text-[#00ff9d]">kutak →</span></span>
        <span className="mt-2 block space-y-1.5">
          {rows.map((r, i) => (
            <span key={r.cc} className="grid grid-cols-[22px_1fr_44px] items-center gap-2 text-[11.5px]">
              <span className="text-[14px] leading-none" title={COUNTRY_NAMES[r.cc] ?? r.cc}>{flag(r.cc)}</span>
              <span className="h-1.5 bg-white/10"><span className={`rr-bar block h-full origin-left ${i < 3 ? "bg-[#00ff9d]" : "bg-white/55"}`} style={{ width: `${(r.net / top) * 100}%`, animationDelay: `${i * 0.12}s` }} /></span>
              <span className="text-right font-mono font-bold tabular-nums text-white">{r.net.toFixed(3).replace(".", ",")}</span>
            </span>
          ))}
        </span>
        <span className="mt-1.5 block text-[10.5px] text-white/45">A három legolcsóbb ország{rows.length > 3 ? " és Magyarország" : ""} · országos átlag, {DIESEL.date.replace(/-/g, ".")}.</span>
      </Link>
      {m && (
        <div className="border border-white/12 bg-black/45 px-3 py-2.5 backdrop-blur">
          <span className={HEAD}><span>Az elmúlt 30 napod</span></span>
          {m.trips > 0 ? (
            <span className="mt-2 grid grid-cols-3 gap-1 text-center">
              {[[num(m.trips), "fuvar"], [num(m.km), "km"], [num(m.eur), "€ költség"]].map(([v, l]) => (
                <span key={l}><span className="block text-[15px] font-black tabular-nums text-white">{v}</span><span className="block font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-white/45">{l}</span></span>
              ))}
            </span>
          ) : <span className="mt-2 block text-[11.5px] text-white/70">Az elmúlt 30 napban nem mentettél fuvart.</span>}
          {data?.last && (
            <Link href={`/planner?trip=${encodeURIComponent(data.last.id)}`} onClick={onNav} className="group mt-2.5 flex items-center justify-between gap-2 border-t border-white/10 pt-2 text-[11.5px] text-white/75 transition hover:text-[#00ff9d]">
              <span className="min-w-0 truncate">Folytatás: <b className="text-white group-hover:text-[#00ff9d]">{data.last.name}</b></span><span className="font-mono transition group-hover:translate-x-0.5">→</span>
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
