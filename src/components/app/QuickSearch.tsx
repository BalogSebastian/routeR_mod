"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { norm, placeIcon, plannerUrl, type PlaceItem } from "@/lib/app-data";
import type { NavItem } from "@/lib/nav";

const EVENT = "routeR:search";
export const openQuickSearch = () => window.dispatchEvent(new Event(EVENT));

interface Hit { key: string; group: string; icon: string; title: string; sub: string; href: string }
interface TripRow { _id: string; name: string; waypoints?: { label: string; via?: boolean; ferry?: string; fuel?: string }[]; summary?: { roadKm?: number; totalEur?: number } }

const short = (l: string) => l.split(/[—,]/)[0].trim();

/** Gyorskereső (Ctrl / ⌘ + K): oldalak, mentett fuvarok és helyek egy helyen */
export default function QuickSearch({ pages }: { pages: (NavItem & { desc?: string })[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [trips, setTrips] = useState<TripRow[] | null>(null);
  const [places, setPlaces] = useState<PlaceItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const back = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const show = () => { back.current = document.activeElement as HTMLElement | null; setQ(""); setSel(0); setOpen(true); };
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); show(); } };
    window.addEventListener(EVENT, show);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener(EVENT, show); window.removeEventListener("keydown", onKey); };
  }, []);
  // megnyitáskor frissül: a most mentett fuvar is megtalálható
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const t = window.setTimeout(() => input.current?.focus(), 0);
    Promise.all([
      fetch("/api/trips", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject())),
      fetch("/api/places", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject())),
    ]).then(([a, b]) => { if (alive) { setTrips(a.trips ?? []); setPlaces(b.places ?? []); setFailed(false); } })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; clearTimeout(t); document.body.style.overflow = prev; };
  }, [open]);

  const close = () => { setOpen(false); back.current?.focus?.(); };
  const hits = useMemo<Hit[]>(() => {
    const words = norm(q).split(/\s+/).filter(Boolean);
    const ok = (text: string) => { const t = norm(text); return words.every((w) => t.includes(w)); };
    const out: Hit[] = [];
    const pageHits: Hit[] = pages.filter((p) => ok(`${p.label} ${p.desc ?? ""}`)).map((p) => ({ key: `p${p.href}`, group: "Oldalak", icon: "→", title: p.label, sub: p.desc ?? "", href: p.href }));
    // keresés közben az oldalak elöl; üres mezőnél a legutóbbi fuvarok, mert azokhoz nyúl vissza az ember
    if (words.length) out.push(...pageHits);
    const tl = (trips ?? []).filter((t) => ok(`${t.name} ${(t.waypoints ?? []).map((w) => w.label).join(" ")}`)).slice(0, words.length ? 8 : 4);
    for (const t of tl) {
      const stops = (t.waypoints ?? []).filter((w) => !w.via && !w.ferry && !w.fuel);
      const route = stops.length >= 2 ? `${short(stops[0].label)} → ${short(stops[stops.length - 1].label)}` : "";
      const km = t.summary?.roadKm ? ` · ${Math.round(t.summary.roadKm).toLocaleString("hu-HU")} km` : "";
      out.push({ key: `t${t._id}`, group: words.length ? "Fuvarok" : "Legutóbbi fuvarok", icon: "≡", title: t.name, sub: `${route}${km}`, href: `/planner?trip=${encodeURIComponent(t._id)}` });
    }
    const pl = (places ?? []).filter((p) => ok(`${p.name} ${p.label} ${p.contact ?? ""} ${p.notes ?? ""}`)).slice(0, words.length ? 8 : 3);
    for (const p of pl) out.push({ key: `h${p.id}`, group: "Helyek · tervezés innen", icon: placeIcon(p.kind), title: p.name, sub: p.label, href: plannerUrl([{ lat: p.lat, lon: p.lon, label: p.label }]) });
    if (!words.length) out.push(...pageHits);
    return out;
  }, [q, pages, trips, places]);
  const cur = Math.min(sel, Math.max(0, hits.length - 1));
  useEffect(() => { list.current?.querySelector(`[data-i="${cur}"]`)?.scrollIntoView({ block: "nearest" }); }, [cur]);

  if (!open) return null;
  const go = (h: Hit) => { setOpen(false); if (h.href.includes("#")) window.location.assign(h.href); else router.push(h.href); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setSel(Math.min(hits.length - 1, cur + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel(Math.max(0, cur - 1)); }
    else if (e.key === "Enter" && hits[cur]) { e.preventDefault(); go(hits[cur]); }
    else if (e.key === "Tab") { e.preventDefault(); input.current?.focus(); }
  };
  return (
    <div className="rr-backdrop fixed inset-0 z-[80] flex items-start justify-center bg-black/60 p-3 pt-[9vh] backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && close()} role="dialog" aria-modal aria-label="Gyorskereső" onKeyDown={onKey}>
      <div className="rr-up flex max-h-[76dvh] w-full max-w-xl flex-col border-2 border-black bg-white shadow-[8px_8px_0_0_#00ff9d]" style={{ animationDuration: "0.25s" }}>
        <div className="flex items-center gap-3 border-b-2 border-black px-4">
          <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} placeholder="Fuvar, hely vagy oldal neve…" aria-label="Keresés" role="combobox" aria-expanded aria-controls="qs-list" aria-activedescendant={hits[cur] ? `qs-${cur}` : undefined}
            className="min-w-0 flex-1 bg-transparent py-4 text-[16px] font-semibold text-black outline-none placeholder:text-black/35" autoComplete="off" spellCheck={false} />
          <button type="button" onClick={close} className="shrink-0 border-2 border-black/20 px-2 py-1 font-mono text-[10.5px] font-bold text-black/60 transition hover:border-black hover:text-black">Esc</button>
        </div>
        <ul ref={list} id="qs-list" role="listbox" aria-label="Találatok" className="min-h-0 flex-1 overflow-y-auto py-1.5">
          {hits.map((h, i) => (
            <li key={h.key} role="presentation">
              {(i === 0 || hits[i - 1].group !== h.group) && <div className="px-4 pb-1 pt-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-black/45">{h.group}</div>}
              <button type="button" id={`qs-${i}`} data-i={i} role="option" aria-selected={i === cur} tabIndex={-1} onMouseMove={() => setSel(i)} onClick={() => go(h)}
                className={`flex w-full items-center gap-3 px-4 py-2.5 text-left ${i === cur ? "bg-black text-white" : "text-black"}`}>
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center text-[14px] ${i === cur ? "bg-[#00ff9d] text-black" : "bg-black/[0.06]"}`} aria-hidden>{h.icon}</span>
                <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-bold">{h.title}</span>{h.sub && <span className={`block truncate text-[12px] ${i === cur ? "text-white/65" : "text-black/55"}`}>{h.sub}</span>}</span>
                {i === cur && <span className="shrink-0 font-mono text-[11px] text-[#00ff9d]" aria-hidden>Enter ↵</span>}
              </button>
            </li>
          ))}
          {!hits.length && <li className="px-4 py-8 text-center text-[13.5px] text-black/60" role="status">{trips === null && !failed ? "Betöltés…" : `Nincs találat erre: „${q}”.`}</li>}
        </ul>
        <div className="border-t-2 border-black/10 px-4 py-2 text-[11.5px] text-black/55" aria-live="polite">
          {failed ? "A fuvarok és helyek most nem tölthetők be, csak az oldalak között keresünk." : trips === null ? "Fuvarok és helyek betöltése…" : "↑ ↓ választás · Enter megnyitás · Ctrl K bárhonnan megnyitja"}
        </div>
      </div>
    </div>
  );
}
