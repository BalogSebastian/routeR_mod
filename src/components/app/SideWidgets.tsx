"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { SidebarData } from "@/lib/app-data";
import { cetNow, upcomingBans, upcomingHolidays } from "@/lib/bans";
import { docText } from "@/lib/trip-status";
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

/* ---------- élő blokk a menüben: kamionstop, ünnepnapok, gázolajárak, árfolyam, saját 30 nap ---------- */

/** szigetországok: kamionnal nem esnek útba, a rangsorban csak zavarnának */
const ISLANDS = ["MT", "CY"];
const DOW = ["vas", "hét", "kedd", "sze", "csüt", "pén", "szo"];
const MON = ["jan.", "febr.", "márc.", "ápr.", "máj.", "jún.", "júl.", "aug.", "szept.", "okt.", "nov.", "dec."];
const hm = (t: number) => { const d = new Date(t); return `${DOW[d.getUTCDay()]} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
const dayLabel = (t: number) => { const d = new Date(t); return `${DOW[d.getUTCDay()]} ${MON[d.getUTCMonth()]} ${d.getUTCDate()}.`; };
const span = (ms: number) => { const m = Math.max(0, Math.round(ms / 60000)); const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60); return d ? `${d} nap ${h} ó` : h ? `${h} ó ${m % 60} p` : `${m} p`; };
const num = (n: number) => Math.round(n).toLocaleString("hu-HU");
const FX_LIST: [string, string, number][] = [["HUF", "🇭🇺", 1], ["PLN", "🇵🇱", 3], ["CZK", "🇨🇿", 2], ["RON", "🇷🇴", 3], ["GBP", "🇬🇧", 3], ["CHF", "🇨🇭", 3]];
const SIDE_KEY = "router.side.v1";

function Flags({ list }: { list: string[] }) {
  return (
    <span className="text-[15px] leading-none tracking-[0.08em]" title={list.map((c) => COUNTRY_NAMES[c] ?? c).join(", ")}>
      {list.slice(0, 7).map(flag).join(" ")}{list.length > 7 && <span className="ml-1 align-middle font-mono text-[10px] font-bold text-white/55">+{list.length - 7}</span>}
    </span>
  );
}

/** becsukható doboz: a fejléc nyit-csuk, a jobb oldali link a részletes oldalra visz */
function Box({ id, title, href, more, closed, onToggle, onNav, children }: { id: string; title: string; href?: string; more?: string; closed: boolean; onToggle: (id: string) => void; onNav?: () => void; children: React.ReactNode }) {
  return (
    <section className="border border-white/12 bg-black/45 backdrop-blur transition hover:border-white/30">
      <div className="flex items-center gap-2 px-3 py-2">
        <button type="button" onClick={() => onToggle(id)} aria-expanded={!closed} aria-controls={`side-${id}`} className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-mono text-[9.5px] font-bold uppercase tracking-[0.2em] text-white/55 transition hover:text-white">
          <span aria-hidden className={`inline-block text-[9px] transition-transform ${closed ? "-rotate-90" : ""}`}>▾</span><span className="truncate">{title}</span>
        </button>
        {href && <Link href={href} onClick={onNav} className="shrink-0 font-mono text-[9.5px] font-bold uppercase tracking-[0.2em] text-[#00ff9d] transition hover:translate-x-0.5">{more} →</Link>}
      </div>
      {!closed && <div id={`side-${id}`} className="px-3 pb-2.5">{children}</div>}
    </section>
  );
}

export function SideLive({ data, onNav }: { data: SidebarData | null; onNav?: () => void }) {
  // az idő és a becsukott dobozok csak a böngészőben ismertek: az első kirajzolás után töltődnek be
  const [now, setNow] = useState<number | null>(null);
  const [closed, setClosed] = useState<string[]>([]);
  const [fx, setFx] = useState<{ date: string; rates: Record<string, number> } | null>(null);
  useEffect(() => {
    const tick = () => setNow(cetNow());
    const first = window.setTimeout(() => {
      tick();
      try { const s = JSON.parse(localStorage.getItem(SIDE_KEY) ?? "[]"); if (Array.isArray(s)) setClosed(s.filter((x) => typeof x === "string")); } catch { /* alapállapot */ }
    }, 0);
    const id = window.setInterval(tick, 60_000);
    let alive = true;
    fetch("/api/fx").then((r) => (r.ok ? r.json() : null)).then((j) => { if (alive && j?.rates) setFx(j); }).catch(() => {});
    return () => { alive = false; clearTimeout(first); clearInterval(id); };
  }, []);
  const toggle = (id: string) => setClosed((c) => {
    const next = c.includes(id) ? c.filter((x) => x !== id) : [...c, id];
    try { localStorage.setItem(SIDE_KEY, JSON.stringify(next)); } catch { /* privát mód */ }
    return next;
  });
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
  const holidays = useMemo(() => (now === null ? null : upcomingHolidays(now, 21).slice(0, 3)), [now]);
  const cheap = useMemo(() => Object.entries(DIESEL.diesel).map(([cc, p]) => ({ cc, net: p.net })).filter((x) => x.net > 0 && !ISLANDS.includes(x.cc)).sort((a, b) => a.net - b.net), []);
  const rows = [...cheap.slice(0, 3), ...(cheap.slice(0, 3).some((x) => x.cc === "HU") ? [] : cheap.filter((x) => x.cc === "HU"))];
  const top = cheap[cheap.length - 1]?.net || 1;
  const m = data?.month;
  const box = (id: string) => ({ id, closed: closed.includes(id), onToggle: toggle, onNav });
  const today = now === null ? 0 : Math.floor(now / 86400_000) * 86400_000;
  return (
    <div className="relative z-10 space-y-2">
      {!!data?.docs?.length && (
        <Box {...box("docs")} title="Határidők" href="/app/vehicles" more="járművek">
          <span className="block space-y-1">
            {data.docs.map((d) => (
              <span key={`${d.vehicle}${d.label}`} className="flex items-start gap-2 text-[11.5px]">
                <span aria-hidden className={`mt-1 h-2 w-2 shrink-0 rounded-full ${d.days < 0 ? "bg-rose-500" : "bg-amber-400"}`} />
                <span className="min-w-0 text-white/75"><b className="text-white">{d.vehicle}</b> · {d.label}: <b className={d.days < 0 ? "text-rose-400" : "text-amber-300"}>{docText(d.days)}</b></span>
              </span>
            ))}
          </span>
        </Box>
      )}
      <Box {...box("bans")} title="Kamionstop" href="/app/bans" more="naptár">
        {!bans ? <span className="block h-9" /> : (
          <>
            {bans.active.length > 0 && (
              <span className="flex items-center gap-2">
                <span className="relative flex h-2 w-2 shrink-0"><span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-rose-500/70 motion-reduce:hidden" /><span className="relative h-2 w-2 rounded-full bg-rose-500" /></span>
                <span className="min-w-0"><span className="block text-[11.5px] font-bold text-white">Most tilalom (40 t) · még {span(bans.until - now!)}</span><Flags list={bans.active} /></span>
              </span>
            )}
            {bans.start !== undefined ? (
              <span className={`block ${bans.active.length ? "mt-2" : ""}`}>
                <span className="block text-[11.5px] font-bold text-white">{bans.active.length ? "Következő" : "Most nincs tilalom · következő"}: {hm(bans.start)} <span className="font-normal text-white/55">· {span(bans.start - now!)} múlva</span></span>
                <Flags list={bans.next} />
              </span>
            ) : !bans.active.length && <span className="block text-[11.5px] text-white/70">A következő 7 napban nincs tilalom.</span>}
          </>
        )}
      </Box>
      {holidays && (
        <Box {...box("hol")} title="Ünnepnapok" href="/app/bans" more="naptár">
          {holidays.length ? (
            <span className="block space-y-1.5">
              {holidays.map((h) => (
                <span key={h.day} className="block">
                  <span className="block text-[11.5px] font-bold text-white">{dayLabel(h.day)} <span className="font-normal text-white/55">· {h.day === today ? "ma" : h.day - today === 86400_000 ? "holnap" : `${Math.round((h.day - today) / 86400_000)} nap múlva`}</span></span>
                  <Flags list={h.ccs} />
                </span>
              ))}
            </span>
          ) : <span className="block text-[11.5px] text-white/70">A következő három hétben nincs ünnepnap.</span>}
          <span className="mt-1.5 block text-[10.5px] text-white/45">Ünnepnapon a legtöbb országban kamionstop van. Tíz ország naptárát ismerjük.</span>
        </Box>
      )}
      <Box {...box("fuel")} title="Gázolaj €/l" href="/app/fuel" more="kutak">
        <span className="block space-y-1.5">
          {rows.map((r, i) => (
            <span key={r.cc} className="grid grid-cols-[22px_1fr_44px] items-center gap-2 text-[11.5px]">
              <span className="text-[14px] leading-none" title={COUNTRY_NAMES[r.cc] ?? r.cc}>{flag(r.cc)}</span>
              <span className="h-1.5 bg-white/10"><span className={`rr-bar block h-full origin-left ${i < 3 ? "bg-[#00ff9d]" : "bg-white/55"}`} style={{ width: `${(r.net / top) * 100}%`, animationDelay: `${i * 0.12}s` }} /></span>
              <span className="text-right font-mono font-bold tabular-nums text-white">{r.net.toFixed(3).replace(".", ",")}</span>
            </span>
          ))}
        </span>
        <span className="mt-1.5 block text-[10.5px] text-white/45">Nettó ár, a három legolcsóbb ország{rows.length > 3 ? " és Magyarország" : ""} · országos átlag, {DIESEL.date.replace(/-/g, ".")}.</span>
      </Box>
      {fx && (
        <Box {...box("fx")} title="1 euró ára">
          <span className="grid grid-cols-2 gap-x-4 gap-y-1">
            {FX_LIST.filter(([c]) => fx.rates[c]).map(([c, f, dec]) => (
              <span key={c} className="flex items-baseline justify-between gap-2 text-[11.5px]">
                <span className="text-white/70"><span className="mr-1 text-[13px]">{f}</span>{c}</span>
                <span className="font-mono font-bold tabular-nums text-white">{fx.rates[c].toLocaleString("hu-HU", { minimumFractionDigits: dec, maximumFractionDigits: dec })}</span>
              </span>
            ))}
          </span>
          <span className="mt-1.5 block text-[10.5px] text-white/45">Az Európai Központi Bank referencia-árfolyama, {fx.date.replace(/-/g, ".")}. A bankod árfolyama eltérhet.</span>
        </Box>
      )}
      {m && (
        <Box {...box("me")} title="30 napod" href="/app/reports" more="kimutatás">
          {m.trips > 0 ? (
            <span className="grid grid-cols-3 gap-1 text-center">
              {[[num(m.trips), data?.active ? `fuvar · ${data.active} úton` : "fuvar"], [num(m.km), "km"], [num(m.eur), "€ költség"]].map(([v, l]) => (
                <span key={l}><span className="block text-[15px] font-black tabular-nums text-white">{v}</span><span className="block font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-white/45">{l}</span></span>
              ))}
            </span>
          ) : <span className="block text-[11.5px] text-white/70">Az elmúlt 30 napban nem mentettél fuvart.</span>}
          {data?.last && (
            <Link href={`/planner?trip=${encodeURIComponent(data.last.id)}`} onClick={onNav} className="group mt-2.5 flex items-center justify-between gap-2 border-t border-white/10 pt-2 text-[11.5px] text-white/75 transition hover:text-[#00ff9d]">
              <span className="min-w-0 truncate">Folytatás: <b className="text-white group-hover:text-[#00ff9d]">{data.last.name}</b></span><span className="font-mono transition group-hover:translate-x-0.5">→</span>
            </Link>
          )}
        </Box>
      )}
    </div>
  );
}
