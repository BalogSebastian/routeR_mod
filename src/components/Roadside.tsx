"use client";

import { memo, useMemo, useRef, useState } from "react";
import { elevationStats, smooth, type ElevationProfile } from "@/lib/elevation";
import { dt, flag } from "@/lib/format";
import { wxIcon, wxWarnings, type WxStop } from "@/lib/weather";
import { DIESEL, dieselNet, brandStyle, filterFuel, fuelTags, OTHER, POI_RADII, PARK_NAMES, refuelPlan, type CamPoi, type FuelPoi, type ParkPoi, type PoiData, type PoiSettings } from "@/lib/pois";
import type { LngLat, RouteResult } from "@/lib/types";
import { Ico } from "./ui";

interface Props {
  route: RouteResult;
  consumption: number;
  /** a szerelvény össztömege (t) – a domborzat miatti többletfogyasztás becsléséhez */
  weight: number;
  settings: PoiSettings;
  onSettings: (s: PoiSettings) => void;
  data: PoiData | null;
  status: "idle" | "loading" | "error";
  elev: ElevationProfile | null;
  elevStatus: "idle" | "loading" | "error";
  wx: WxStop[] | null;
  wxStatus: "idle" | "loading" | "error";
  onFocus: (lat: number, lon: number) => void;
  /** a diagram fölött mozgó egér helye a térképen */
  onHoverPoint: (p: LngLat | null) => void;
  onAddStop: (p: FuelPoi) => void;
}

const kmFmt = (v: number) => `${v < 100 ? v.toFixed(1).replace(".", ",") : Math.round(v)} km`;
const LABEL = "font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-black/45 dark:text-slate-400";

function Chip({ on, onClick, children, title }: { on: boolean; onClick: () => void; children: React.ReactNode; title?: string }) {
  return (
    <button type="button" title={title} aria-pressed={on} onClick={onClick}
      className={`border-2 px-2 py-1 text-[11.5px] font-bold leading-none transition ${on ? "border-black bg-black text-[#00ff9d]" : "border-black/15 bg-white text-black/65 hover:border-black dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300"}`}>
      {children}
    </button>
  );
}

export function BrandBadge({ brand, small }: { brand: string; small?: boolean }) {
  const b = brandStyle(brand);
  return (
    <span className={`inline-flex shrink-0 items-center justify-center border border-black/20 font-black leading-none ${small ? "h-5 min-w-[26px] px-1 text-[9px]" : "h-7 min-w-[34px] px-1 text-[10.5px]"}`} style={{ background: b.bg, color: b.fg }}>
      {b.code}
    </span>
  );
}

export function CamBadge({ c, small }: { c: Pick<CamPoi, "v" | "kind">; small?: boolean }) {
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-full border-[3px] bg-white font-black leading-none text-black ${c.kind ? "border-violet-600" : "border-red-600"} ${small ? "h-5 w-5 text-[8px]" : "h-7 w-7 text-[10px]"}`}>
      {c.v || "📷"}
    </span>
  );
}

/** Magasságprofil: terület-diagram az országhatárokkal, traffipaxokkal és a tankolási pontokkal */
function Profile({ p, route, cams, refuels, onHover, onFocus }: { p: ElevationProfile; route: RouteResult; cams: CamPoi[]; refuels: { km: number }[]; onHover: (pt: LngLat | null) => void; onFocus: (lat: number, lon: number) => void }) {
  const ref = useRef<SVGSVGElement>(null);
  const [at, setAt] = useState<number | null>(null);
  const W = 600, H = 150, PT = 16, PB = 18;
  const h = useMemo(() => smooth(p), [p]);
  const total = p.km[p.km.length - 1] || 1;
  const lo = Math.min(...h), hi = Math.max(...h);
  const span = Math.max(120, hi - lo);
  const base = Math.max(0, lo - span * 0.08);
  const x = (km: number) => (km / total) * W;
  const y = (v: number) => PT + (1 - (v - base) / (span * 1.12)) * (H - PT - PB);
  const path = useMemo(() => {
    const step = Math.max(1, Math.floor(h.length / 600));
    let d = "";
    for (let i = 0; i < h.length; i += step) d += `${d ? "L" : "M"}${x(p.km[i]).toFixed(1)},${y(h[i]).toFixed(1)}`;
    d += `L${W},${y(h[h.length - 1]).toFixed(1)}`;
    return d;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [h, p]);
  const borders = useMemo(() => {
    const out: { km: number; code: string }[] = [];
    let acc = 0;
    route.countries.forEach((c) => { out.push({ km: acc, code: c.country }); acc += c.km; });
    const k = acc ? total / acc : 1;
    return out.map((b) => ({ ...b, km: b.km * k }));
  }, [route, total]);
  const move = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const km = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total;
    const i = Math.min(h.length - 1, Math.round(km / p.stepKm));
    setAt(i);
    onHover(p.pts[i]);
  };
  const leave = () => { setAt(null); onHover(null); };
  return (
    <div className="relative select-none">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="block h-[150px] w-full cursor-crosshair touch-none border-2 border-black bg-white" preserveAspectRatio="none"
        onPointerMove={move} onPointerLeave={leave} onClick={() => { if (at !== null) onFocus(p.pts[at][1], p.pts[at][0]); }} role="img" aria-label="Magasságprofil">
        <defs>
          <linearGradient id="rr-elev" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#00c97b" stopOpacity="0.85" />
            <stop offset="1" stopColor="#00ff9d" stopOpacity="0.15" />
          </linearGradient>
        </defs>
        {borders.slice(1).map((b, i) => <line key={i} x1={x(b.km)} x2={x(b.km)} y1={0} y2={H - PB} stroke="#000" strokeOpacity="0.25" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />)}
        <path d={`${path}L${W},${H - PB}L0,${H - PB}Z`} fill="url(#rr-elev)" />
        <path d={path} fill="none" stroke="#000" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        <line x1="0" x2={W} y1={H - PB} y2={H - PB} stroke="#000" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        {cams.map((c, i) => <rect key={`c${i}`} x={x(c.km) - 1} y={H - PB + 2} width="2" height="7" fill={c.kind ? "#7c3aed" : "#dc2626"} />)}
        {refuels.map((r, i) => <rect key={`f${i}`} x={x(r.km) - 1.5} y={PT - 10} width="3" height={H - PB - PT + 10} fill="#0ea5e9" opacity="0.75" />)}
        {at !== null && <line x1={x(p.km[at])} x2={x(p.km[at])} y1={0} y2={H - PB} stroke="#000" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
      </svg>
      <div className="pointer-events-none absolute inset-x-0 top-0.5 h-4">
        {borders.map((b, i) => (
          <span key={i} className="absolute text-[11px] leading-none" style={{ left: `calc(${(x(b.km) / W) * 100}% + 3px)` }}>{flag(b.code)}</span>
        ))}
      </div>
      <div className="pointer-events-none absolute bottom-[3px] left-1 font-mono text-[9px] font-bold text-black/50">0</div>
      <div className="pointer-events-none absolute bottom-[3px] right-1 font-mono text-[9px] font-bold text-black/50">{Math.round(total)} km</div>
      <div className="pointer-events-none absolute right-1 top-4 font-mono text-[9px] font-bold text-black/40">{Math.round(hi)} m</div>
      {at !== null && (
        <div className="pointer-events-none absolute top-5 z-10 -translate-x-1/2 whitespace-nowrap border-2 border-black bg-black px-1.5 py-1 font-mono text-[10px] font-bold text-[#00ff9d]"
          style={{ left: `${Math.max(12, Math.min(88, (p.km[at] / total) * 100))}%` }}>
          {Math.round(p.km[at])} km · {Math.round(h[at])} m
        </div>
      )}
    </div>
  );
}

function Roadside({ route, consumption, weight, settings: s, onSettings, data, status, elev, elevStatus, wx, wxStatus, onFocus, onHoverPoint, onAddStop }: Props) {
  const [tab, setTab] = useState<"all" | "fuel" | "cams" | "parks">("all");
  const [limit, setLimit] = useState(40);
  const [moreBrands, setMoreBrands] = useState(false);
  const set = (patch: Partial<PoiSettings>) => onSettings({ ...s, ...patch });

  const fuelBase = useMemo(() => (data ? filterFuel(data.fuel, s, false) : []), [data, s]);
  const fuel = useMemo(() => (data ? filterFuel(data.fuel, s) : []), [data, s]);
  const cams = useMemo(() => data?.cams ?? [], [data]);
  const brands = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of fuelBase) m.set(p.brand || OTHER, (m.get(p.brand || OTHER) ?? 0) + 1);
    return [...m].sort((a, b) => (a[0] === OTHER ? 1 : b[0] === OTHER ? -1 : b[1] - a[1]));
  }, [fuelBase]);
  const stats = useMemo(() => (elev ? elevationStats(elev) : null), [elev]);
  const plan = useMemo(
    () => (s.fuel && s.tank > 0 && data ? refuelPlan(route.roadKm, consumption, s.tank, s.level, fuel) : null),
    [s.fuel, s.tank, s.level, data, route.roadKm, consumption, fuel],
  );
  const parks = useMemo(() => (data?.parks ?? []).filter((p) => p.d <= Math.max(500, s.radius)), [data, s.radius]);
  const rows = useMemo(() => {
    const on = (k: "fuel" | "cams" | "parks") => s[k] && (tab === "all" || tab === k);
    const list: ({ t: "f"; p: FuelPoi } | { t: "c"; p: CamPoi } | { t: "p"; p: ParkPoi })[] = [
      ...(on("fuel") ? fuel.map((p) => ({ t: "f" as const, p })) : []),
      ...(on("cams") ? cams.map((p) => ({ t: "c" as const, p })) : []),
      ...(on("parks") ? parks.map((p) => ({ t: "p" as const, p })) : []),
    ];
    return list.sort((a, b) => a.p.km - b.p.km);
  }, [s, tab, fuel, cams, parks]);
  const wxAlerts = useMemo(() => (wx ?? []).flatMap((p) => wxWarnings(p).map((w) => ({ p, w }))), [wx]);
  const layersOn = [s.fuel, s.cams, s.parks].filter(Boolean).length;
  /** az útvonal országai a nettó gázolaj-átlagárral (az útvonal sorrendjében) */
  const priceRows = useMemo(() => {
    const seen = new Set<string>();
    const list = route.countries.filter((c) => !seen.has(c.country) && (seen.add(c.country), true)).map((c) => ({ cc: c.country, km: c.km, net: dieselNet(c.country) }));
    const known = list.filter((x): x is { cc: string; km: number; net: number } => x.net !== null);
    const min = known.length ? Math.min(...known.map((x) => x.net)) : null;
    const max = known.length ? Math.max(...known.map((x) => x.net)) : null;
    return { list, min, max };
  }, [route]);
  const toggleBrand = (b: string) => set({ brands: s.brands.includes(b) ? s.brands.filter((x) => x !== b) : [...s.brands, b] });
  const shownBrands = moreBrands ? brands : brands.slice(0, 10);

  return (
    <section className="card">
      <header className="mb-3 flex items-start gap-3 border-b-2 border-dashed border-black/10 pb-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center bg-black text-[#00ff9d]"><Ico name="pin" className="h-[18px] w-[18px]" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-black uppercase leading-tight tracking-tight text-black">Az út mentén</h2>
          <p className="mt-0.5 text-[11.5px] leading-snug text-black/50 dark:text-slate-400">Időjárás, traffipaxok, benzinkutak, parkolók, tankolási terv és domborzat a kiválasztott útvonalon</p>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-2">
        {([
          ["cams", "Traffipaxok", s.cams, data ? `${cams.length} db` : "–", "📷"],
          ["fuel", "Benzinkutak", s.fuel, data ? `${fuel.length} db` : "–", "⛽"],
          ["parks", "Parkolók, pihenők", s.parks, data ? `${parks.length} db` : "–", "🅿️"],
          ["weather", "Időjárás", s.weather, wx ? (wxAlerts.length ? `${wxAlerts.length} figyelmeztetés` : "nincs veszély") : "–", "🌦️"],
        ] as const).map(([k, label, on, n, ico]) => (
          <button key={k} type="button" role="switch" aria-checked={on} onClick={() => set({ [k]: !on })}
            className={`flex items-center gap-2.5 border-2 px-3 py-2.5 text-left transition ${on ? "border-black bg-black text-white shadow-[4px_4px_0_0_#00ff9d]" : "border-black/15 bg-white text-black/70 hover:border-black"}`}>
            <span className="text-xl leading-none">{ico}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[12.5px] font-extrabold leading-tight">{label}</span>
              <span className={`block font-mono text-[10.5px] font-bold ${on ? "text-[#00ff9d]" : "text-black/40"}`}>{on ? ((k === "weather" ? wxStatus === "loading" && !wx : status === "loading") ? "betöltés…" : n) : "kikapcsolva"}</span>
            </span>
            <span className={`relative h-4 w-7 shrink-0 ${on ? "bg-[#00ff9d]" : "bg-black/15"}`}><span className={`absolute top-0.5 h-3 w-3 transition-all ${on ? "left-[14px] bg-black" : "left-0.5 bg-white"}`} /></span>
          </button>
        ))}
      </div>
      {status === "error" && layersOn > 0 && <p className="mt-2 border-l-4 border-red-500 bg-red-50 p-2 text-[11.5px] text-red-900">Az út menti pontok most nem tölthetők be – próbáld újra.</p>}

      {/* időjárás az odaérkezés idejére */}
      {s.weather && (
        <div className="mt-4">
          <div className={`mb-1.5 flex items-baseline justify-between ${LABEL}`}>
            <span>Időjárás – amikor odaérsz</span>
            {wx && <span className="normal-case tracking-normal text-black/60">{Math.round(Math.min(...wx.map((p) => p.temp)))}…{Math.round(Math.max(...wx.map((p) => p.temp)))} °C</span>}
          </div>
          {wx && wx.length > 0 ? (
            <>
              <div className="flex gap-1.5 overflow-x-auto pb-1.5">
                {wx.map((p, i) => {
                  const ic = wxIcon(p.symbol);
                  const warn = wxWarnings(p).length > 0;
                  return (
                    <button key={i} type="button" onClick={() => onFocus(p.lat, p.lon)} title={`${p.label} · ${dt(p.eta)}${ic.text ? ` · ${ic.text}` : ""}`}
                      className={`w-[68px] shrink-0 border-2 px-1 py-1.5 text-center transition hover:-translate-y-0.5 ${warn ? "border-red-600 bg-red-50" : "border-black bg-white"}`}>
                      <span className="block font-mono text-[9.5px] font-bold text-black/50">{p.eta.slice(11, 16)}</span>
                      <span className="block text-[22px] leading-tight">{ic.icon}</span>
                      <span className="block text-[13px] font-black leading-tight">{Math.round(p.temp)}°</span>
                      <span className="block font-mono text-[9px] font-bold text-black/45">💨 {Math.round((p.gust ?? p.wind) * 3.6)}</span>
                      <span className="mt-0.5 block truncate font-mono text-[9px] font-bold text-black/55">{Math.round(p.km)} km</span>
                    </button>
                  );
                })}
              </div>
              {wxAlerts.length > 0 ? (
                <ul className="mt-1.5 space-y-1">
                  {wxAlerts.slice(0, 6).map(({ p, w }, i) => (
                    <li key={i}>
                      <button type="button" onClick={() => onFocus(p.lat, p.lon)} className="w-full border-l-4 border-red-600 bg-red-50 px-2 py-1.5 text-left text-[11.5px] leading-snug text-red-900">
                        <b>⚠ {Math.round(p.km)}. km · {dt(p.eta)}</b> – {w}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-[11.5px] font-bold text-emerald-800">✓ Az útvonalon nem várható veszélyes időjárás (szél, hó, jegesedés, köd).</p>
              )}
              <p className="mt-1 text-[10px] leading-snug text-black/40">Előrejelzés az odaérkezés órájára, a menetrend szerint (💨 széllökés km/h). Forrás: MET Norway.</p>
            </>
          ) : (
            <div className="flex h-[92px] items-center justify-center border-2 border-dashed border-black/20 px-3 text-center text-[12px] text-black/45">
              {wxStatus === "loading" ? <span className="flex items-center gap-2"><span className="spinner-ink" /> Előrejelzés betöltése…</span> : wxStatus === "error" ? "Az előrejelzés most nem érhető el." : "Erre az időpontra még nincs előrejelzés (legfeljebb ~9 napra előre van adat)."}
            </div>
          )}
        </div>
      )}

      {/* domborzat */}
      <div className="mt-4">
        <div className={`mb-1.5 flex items-baseline justify-between ${LABEL}`}>
          <span>Domborzat</span>
          {stats && <span className="normal-case tracking-normal text-black/60">↑ {stats.ascent.toLocaleString("hu-HU")} m · ↓ {stats.descent.toLocaleString("hu-HU")} m · csúcs {stats.max} m</span>}
        </div>
        {elev ? (
          <Profile p={elev} route={route} cams={s.cams ? cams : []} refuels={plan?.stops ?? []} onHover={onHoverPoint} onFocus={onFocus} />
        ) : (
          <div className="flex h-[150px] items-center justify-center border-2 border-dashed border-black/20 text-[12px] text-black/45">
            {elevStatus === "error" ? "A magasságadat most nem érhető el." : <span className="flex items-center gap-2"><span className="spinner-ink" /> Magasságprofil betöltése…</span>}
          </div>
        )}
        {stats && stats.ascent > 300 && (() => {
          // helyzeti energia: m·g·h; a gázolaj ~36 MJ/l, a hajtáslánc hatásfoka ~42% → ~15 MJ hasznos munka literenként.
          // a lejtőkön a befektetett energia nagyjából 40%-a visszanyerhető (gurulás), a többi fékezésre megy el
          const extra = Math.round(((weight * stats.ascent * 0.00981) / 15.1) * 0.6);
          const base = (route.roadKm * consumption) / 100;
          return extra >= 3 ? (
            <p className="mt-1.5 text-[11.5px] leading-snug text-black/70">
              ⛽ A {stats.ascent.toLocaleString("hu-HU")} m szintemelkedés {weight} tonnával becsülten <b>+{extra} liter</b> gázolaj (kb. +{Math.round((extra / base) * 100)}% a sík terepre számolt {Math.round(base)} literhez képest).
            </p>
          ) : null;
        })()}
        {stats && stats.climbs.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {stats.climbs.map((c, i) => {
              const k = elev!.km.findIndex((v) => v >= (c.from + c.to) / 2);
              const pt = elev!.pts[Math.max(0, k)];
              return (
                <button key={i} type="button" onClick={() => onFocus(pt[1], pt[0])} title="Megmutatás a térképen"
                  className={`border-2 px-2 py-1 text-left text-[11px] font-bold leading-tight transition hover:border-black ${c.grade > 0 ? "border-amber-300 bg-amber-50 text-amber-900" : "border-sky-300 bg-sky-50 text-sky-900"}`}>
                  {c.grade > 0 ? "⛰ emelkedő" : "↘ lejtő"} {Math.abs(c.grade).toFixed(1).replace(".", ",")}% · {Math.round(c.to - c.from)} km
                  <span className="block font-mono text-[9.5px] font-bold opacity-60">{Math.round(c.from)}–{Math.round(c.to)}. km · {c.gain > 0 ? "+" : ""}{c.gain} m</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* benzinkút-szűrők */}
      {s.fuel && (
        <div className="mt-4 space-y-3 border-t-2 border-dashed border-black/10 pt-3">
          <div>
            <div className={`mb-1.5 ${LABEL}`}>Távolság az úttól</div>
            <div className="grid grid-cols-4 gap-1">
              {POI_RADII.map((r) => (
                <Chip key={r} on={s.radius === r} onClick={() => set({ radius: r })}>{r < 1000 ? `${r} m` : `${r / 1000} km`}</Chip>
              ))}
            </div>
          </div>
          <div>
            <div className={`mb-1.5 ${LABEL}`}>Csak ilyen kutak</div>
            <div className="flex flex-wrap gap-1">
              <Chip on={s.sameSide} onClick={() => set({ sameSide: !s.sameSide })} title="Csak a menetirány szerinti (jobb) oldalon lévő kutak">Jobb oldalon</Chip>
              <Chip on={s.hgv} onClick={() => set({ hgv: !s.hgv })} title="A térképadat szerint kamionos kút (nagy áteresztésű kútoszlop / kamionbehajtás)">Kamionos</Chip>
              <Chip on={s.adblue} onClick={() => set({ adblue: !s.adblue })}>AdBlue</Chip>
              <Chip on={s.lng} onClick={() => set({ lng: !s.lng })}>LNG</Chip>
              <Chip on={s.allDay} onClick={() => set({ allDay: !s.allDay })}>0–24</Chip>
              <Chip on={s.card === "dkv"} onClick={() => set({ card: s.card === "dkv" ? "" : "dkv" })}>DKV</Chip>
              <Chip on={s.card === "uta"} onClick={() => set({ card: s.card === "uta" ? "" : "uta" })}>UTA</Chip>
            </div>
          </div>
          {brands.length > 0 && (
            <div>
              <div className={`mb-1.5 flex items-baseline justify-between ${LABEL}`}>
                <span>Márkák {s.brands.length ? `(${s.brands.length} kiválasztva)` : "(mind)"}</span>
                {s.brands.length > 0 && <button type="button" className="normal-case tracking-normal text-black underline" onClick={() => set({ brands: [] })}>mind</button>}
              </div>
              <div className="flex flex-wrap gap-1">
                {shownBrands.map(([b, n]) => (
                  <button key={b} type="button" aria-pressed={s.brands.includes(b)} onClick={() => toggleBrand(b)}
                    className={`flex items-center gap-1.5 border-2 py-0.5 pl-0.5 pr-1.5 text-[11.5px] font-bold transition ${s.brands.includes(b) ? "border-black bg-black text-white" : "border-black/15 bg-white text-black/70 hover:border-black"}`}>
                    <BrandBadge brand={b === OTHER ? "" : b} small />
                    {b} <span className={`font-mono text-[10px] ${s.brands.includes(b) ? "text-[#00ff9d]" : "text-black/35"}`}>{n}</span>
                  </button>
                ))}
                {brands.length > 10 && <button type="button" className="px-1.5 text-[11.5px] font-bold text-black underline" onClick={() => setMoreBrands(!moreBrands)}>{moreBrands ? "kevesebb" : `+ ${brands.length - 10} márka`}</button>}
              </div>
            </div>
          )}

          {/* tankolási terv */}
          <div className="border-2 border-black bg-[#f4fff9] p-2.5">
            <div className={`mb-2 ${LABEL} !text-black`}>Tankolási terv</div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="mb-1 block text-[10.5px] font-bold text-black/55">Tank (liter, 0 = nincs terv)</span>
                <input type="number" min={0} step={50} className="field w-full" value={s.tank} onChange={(e) => set({ tank: Math.max(0, Math.min(2000, parseFloat(e.target.value) || 0)) })} />
              </label>
              <label className="block">
                <span className="mb-1 block text-[10.5px] font-bold text-black/55">Induló szint: {s.level}%</span>
                <input type="range" min={10} max={100} step={5} className="mt-2 w-full accent-black" value={s.level} onChange={(e) => set({ level: parseInt(e.target.value, 10) })} />
              </label>
            </div>
            {priceRows.list.length > 0 && priceRows.min !== null && (
              <div className="mt-2.5">
                <div className="mb-1 text-[10.5px] font-bold text-black/55">Gázolaj-átlagár az útvonal országaiban (nettó, €/liter)</div>
                <div className="flex flex-wrap gap-1">
                  {priceRows.list.map((c) => (
                    <span key={c.cc} title={c.net === null ? "Nincs adat" : `${Math.round(c.km)} km ebben az országban`}
                      className={`flex items-center gap-1 border-2 px-1.5 py-0.5 font-mono text-[11px] font-bold ${c.net !== null && c.net === priceRows.min && priceRows.list.length > 1 ? "border-black bg-[#00ff9d] text-black" : "border-black/15 bg-white text-black/70"}`}>
                      <span className="text-[13px] leading-none">{flag(c.cc)}</span>{c.cc} {c.net === null ? "–" : c.net.toFixed(2).replace(".", ",")}
                    </span>
                  ))}
                </div>
                {priceRows.max !== null && priceRows.max - priceRows.min >= 0.03 && s.tank > 0 && (
                  <p className="mt-1.5 text-[11.5px] leading-snug text-black/70">
                    A legolcsóbb és a legdrágább ország között egy {s.tank} literes tankolás kb. <b>{Math.round((priceRows.max - priceRows.min) * s.tank)} € különbség</b>.
                  </p>
                )}
                <p className="mt-1 text-[10px] leading-snug text-black/40">Országos átlagár, ÁFA nélkül – {DIESEL.source}, {DIESEL.date}. A kutak tényleges ára és a flottakártya-kedvezmény eltérhet.</p>
              </div>
            )}
            {plan && (
              <div className="mt-2 text-[12px] leading-snug">
                {plan.stops.length === 0 ? (
                  <p className="font-bold text-emerald-800">✓ Tankolás nélkül megvan: a hatótáv kb. {Math.round(plan.rangeKm)} km, az út {Math.round(route.roadKm)} km (10% tartalékkal számolva).</p>
                ) : (
                  <>
                    <p className="mb-1.5 text-black/70">Hatótáv most kb. <b>{Math.round(plan.rangeKm)} km</b>, tele tankkal <b>{Math.round(plan.fullKm)} km</b> (10% tartalékkal) – <b>{plan.stops.length} tankolás</b> kell:</p>
                    <ol className="space-y-1.5">
                      {plan.stops.map((st, i) => (
                        <li key={i} className="flex items-center gap-2 border-2 border-sky-300 bg-white p-1.5">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center bg-sky-500 font-mono text-[11px] font-black text-white">{i + 1}</span>
                          {st.station ? (
                            <>
                              <BrandBadge brand={st.station.brand} small />
                              <button type="button" className="min-w-0 flex-1 truncate text-left font-bold" onClick={() => onFocus(st.station!.lat, st.station!.lon)}>
                                {st.station.cc ? `${flag(st.station.cc)} ` : ""}{st.station.brand || st.station.name || "Benzinkút"} <span className="font-mono text-[10.5px] font-bold text-black/45">· {Math.round(st.station.km)}. km · legkésőbb {Math.round(st.latestKm)}. km{dieselNet(st.station.cc) ? ` · ~${dieselNet(st.station.cc)!.toFixed(2).replace(".", ",")} €/l` : ""}</span>
                              </button>
                              <button type="button" className="shrink-0 border-2 border-black bg-[#00ff9d] px-1.5 py-0.5 text-[10.5px] font-black uppercase" onClick={() => onAddStop(st.station!)}>+ megálló</button>
                            </>
                          ) : (
                            <span className="font-bold text-red-700">Legkésőbb a {Math.round(st.latestKm)}. km-ig tankolni kell, de a szűrőknek megfelelő kút nincs előtte – lazíts a szűrőkön.</span>
                          )}
                        </li>
                      ))}
                    </ol>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* lista */}
      {layersOn > 0 && data && (
        <div className="mt-4 border-t-2 border-dashed border-black/10 pt-3">
          {layersOn > 1 && (
            <div className="mb-2 flex flex-wrap gap-1">
              {([["all", `Minden (${(s.fuel ? fuel.length : 0) + (s.cams ? cams.length : 0) + (s.parks ? parks.length : 0)})`, true], ["fuel", `Kutak (${fuel.length})`, s.fuel], ["cams", `Traffipax (${cams.length})`, s.cams], ["parks", `Parkolók (${parks.length})`, s.parks]] as const).filter((x) => x[2]).map(([k, l]) => (
                <Chip key={k} on={tab === k} onClick={() => { setTab(k); setLimit(40); }}>{l}</Chip>
              ))}
            </div>
          )}
          {rows.length === 0 ? (
            <p className="text-[12px] text-black/50">Nincs találat ezekkel a szűrőkkel.</p>
          ) : (
            <ul className="max-h-[420px] divide-y divide-black/10 overflow-y-auto border-2 border-black">
              {rows.slice(0, limit).map((r, i) => (
                <li key={i} className="group flex items-center gap-2 bg-white px-2 py-1.5 hover:bg-[#f4fff9]">
                  <span className="w-[52px] shrink-0 text-right font-mono text-[10.5px] font-bold tabular-nums text-black/55">{kmFmt(r.p.km)}</span>
                  {r.t === "f" ? <BrandBadge brand={r.p.brand} small /> : r.t === "c" ? <CamBadge c={r.p} small /> : (
                    <span className={`inline-flex h-5 w-5 shrink-0 items-center justify-center border border-black text-[10px] font-black text-white ${r.p.kind === "rest" ? "bg-green-600" : r.p.kind === "services" ? "bg-orange-600" : "bg-blue-700"}`}>P</span>
                  )}
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onFocus(r.p.lat, r.p.lon)} title="Megmutatás a térképen">
                    {r.t === "f" ? (
                      <>
                        <span className="block truncate text-[12.5px] font-bold leading-tight">{r.p.brand || r.p.name || "Benzinkút"}{r.p.brand && r.p.name ? <span className="font-normal text-black/50"> · {r.p.name}</span> : null}</span>
                        <span className="block truncate text-[10.5px] leading-tight text-black/50">{r.p.side === "r" ? "jobb" : "bal"} oldal · {r.p.d < 1000 ? `${r.p.d} m` : `${(r.p.d / 1000).toFixed(1).replace(".", ",")} km`}{fuelTags(r.p).length ? ` · ${fuelTags(r.p).join(" · ")}` : ""}</span>
                      </>
                    ) : r.t === "p" ? (
                      <>
                        <span className="block truncate text-[12.5px] font-bold leading-tight">{r.p.name || PARK_NAMES[r.p.kind]}</span>
                        <span className="block truncate text-[10.5px] leading-tight text-black/50">{[r.p.name ? PARK_NAMES[r.p.kind] : "", `${r.p.side === "r" ? "jobb" : "bal"} oldal`, r.p.capacity ? `${r.p.capacity} kamionhely` : "", r.p.fee === "yes" ? "fizetős" : r.p.fee === "no" ? "ingyenes" : "", r.p.supervised === "yes" ? "őrzött" : ""].filter(Boolean).join(" · ")}</span>
                      </>
                    ) : (
                      <>
                        <span className="block truncate text-[12.5px] font-bold leading-tight">{r.p.kind ? "Szakaszmérés (átlagsebesség)" : "Fix traffipax"}</span>
                        <span className="block text-[10.5px] leading-tight text-black/50">{r.p.v ? `megengedett: ${r.p.v} km/h` : "sebességhatár: nincs adat"}</span>
                      </>
                    )}
                  </button>
                  {r.t === "f" && <button type="button" className="shrink-0 border-2 border-black px-1.5 py-0.5 text-[10px] font-black uppercase opacity-0 transition focus:opacity-100 group-hover:opacity-100" onClick={() => onAddStop(r.p)} title="Tankolási megállóként az útvonalba">+ megálló</button>}
                </li>
              ))}
            </ul>
          )}
          {rows.length > limit && <button type="button" className="btn mt-2 w-full" onClick={() => setLimit(limit + 80)}>Még {Math.min(80, rows.length - limit)} mutatása ({rows.length - limit} van hátra)</button>}
          <p className="mt-2 text-[10.5px] leading-snug text-black/45">
            Forrás: OpenStreetMap ({data.built}). A lista a térkép szerkesztőinek adatain alapul – mobil (áthelyezhető) mérést nem tartalmaz, és nem teljes.
            {s.cams && " A traffipaxok csak útvonaltervezéshez, tájékoztatásul szerepelnek: Németországban vezetés közben tilos traffipax-jelzőt használni, Svájcban és Franciaországban pedig a pontos helyek jelzése is tilos – ott nem mutatjuk őket."}
          </p>
        </div>
      )}
    </section>
  );
}

export default memo(Roadside);
