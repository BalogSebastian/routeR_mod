"use client";

import Link from "next/link";
import { memo, useState } from "react";
import { BrandBadge } from "./Roadside";
import { Card } from "./ui";
import { flag } from "@/lib/format";
import { hasFuelPrefs, type FuelPlan, type FuelPrefs, type FuelStop, type PlanStation } from "@/lib/fuelprefs";

interface Props {
  prefs: FuelPrefs;
  onPrefs: (patch: Partial<Pick<FuelPrefs, "tank" | "auto" | "useCost">>) => void;
  plan: FuelPlan | null;
  roadKm: number;
  level: number;
  onLevel: (v: number) => void;
  basePrice: number;
  /** a kutak listája még töltődik */
  loading: boolean;
  /** ennél a fuvarnál kikapcsolva */
  off: boolean;
  onOff: (v: boolean) => void;
  /** az útvonalban már benne lévő kutak */
  inRoute: string[];
  /** van-e kézi módosítás a terven */
  edited: boolean;
  onReset: () => void;
  onSwap: (from: string, to: string) => void;
  onSkip: (id: string) => void;
  onInsert: (stops: PlanStation[]) => void;
  onRemove: (id: string) => void;
  onPrice: (id: string, price: number | undefined) => void;
  onSave: (s: PlanStation) => void;
  onFocus: (lat: number, lon: number) => void;
  error: string | null;
}

const n2 = (x: number) => x.toLocaleString("hu-HU", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
const n0 = (x: number) => Math.round(x).toLocaleString("hu-HU");
const nameOf = (s: PlanStation) => s.brand || s.name || "Benzinkút";
const SRC: Record<PlanStation["source"], string> = { own: "★ saját kút", brand: "kedvelt lánc", other: "pótkút", gap: "" };
const PRICE_SRC: Record<FuelStop["priceSrc"], string> = { own: "saját ár", brand: "átlagár − kedvezmény", avg: "országos átlagár", base: "alapár" };

function Stop({ st, i, inRoute, p }: { st: FuelStop; i: number; inRoute: boolean; p: Props }) {
  const [price, setPrice] = useState<string | null>(null);
  const s = st.station;
  if (s.source === "gap") {
    return (
      <li className="border-2 border-red-500 bg-red-50 p-2.5 text-[12.5px] font-bold leading-snug text-red-900">
        {i + 1}. Legkésőbb a {n0(st.latestKm)}. km-ig tankolni kell, de addig nincs megfelelő kút az út mentén.
        {st.options.length > 0 && <Swap st={st} p={p} label="Kút kiválasztása…" />}
      </li>
    );
  }
  const v = price === null ? st.price : Number(price.replace(",", "."));
  const bad = price !== null && price.trim() !== "" && !(v >= 0.2 && v <= 5);
  const commit = () => {
    if (price === null || bad) return;
    p.onPrice(s.id, price.trim() === "" ? undefined : v);
    setPrice(null);
  };
  return (
    <li className={`border-2 bg-white p-2.5 ${s.source === "other" ? "border-amber-400" : "border-black"}`}>
      <div className="flex items-start gap-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center bg-black font-mono text-[12px] font-black text-[#00ff9d]">{i + 1}</span>
        <button type="button" className="min-w-0 flex-1 text-left" title="Megmutatás a térképen" onClick={() => p.onFocus(s.lat, s.lon)}>
          <span className="flex items-center gap-1.5"><BrandBadge brand={s.brand} small /><span className="truncate text-[13.5px] font-black">{s.cc && `${flag(s.cc)} `}{nameOf(s)}</span></span>
          {s.brand && s.name && <span className="block truncate text-[11px] text-black/50">{s.name}</span>}
          <span className="block font-mono text-[11px] font-bold text-black/55">{n0(s.km)}. km · legkésőbb {n0(st.latestKm)}. km{s.d >= 1 ? ` · ${s.d.toFixed(1).replace(".", ",")} km az úttól` : ""}</span>
        </button>
        <span className={`shrink-0 px-1.5 py-0.5 text-[10.5px] font-extrabold ${s.source === "other" ? "bg-amber-200 text-amber-950" : "bg-[#00ff9d] text-black"}`}>{SRC[s.source]}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px]">
        <span><b>{n0(st.liters)} liter</b> · {n0(st.liters * st.price)} €</span>
        <label className="ml-auto flex items-center gap-1.5">
          <span className="text-[11px] text-black/50">{PRICE_SRC[st.priceSrc]}</span>
          <input value={price ?? n2(st.price)} inputMode="decimal" aria-label={`${nameOf(s)}: literár ennél a fuvarnál (€)`} aria-invalid={bad} title={bad ? "0,2 és 5 közötti szám kell" : "Literár ennél a fuvarnál (üresen: visszaáll)"}
            onChange={(e) => setPrice(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            className={`w-[64px] border-2 px-1.5 py-1 text-right font-mono text-[12px] font-bold outline-none ${bad ? "border-red-600 text-red-700" : "border-black/15 focus:border-black"}`} />
          <span className="text-[11px] text-black/50">€/l</span>
        </label>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {st.options.length > 0 && <Swap st={st} p={p} label="Másik kút…" />}
        {inRoute ? (
          <button type="button" onClick={() => p.onRemove(s.id)} className="border-2 border-black bg-black px-2 py-1 text-[11px] font-bold text-white hover:bg-white hover:text-black" title="Kivétel az útvonalból">✓ Az útvonalban ×</button>
        ) : (
          <>
            <button type="button" onClick={() => p.onInsert([s])} className="border-2 border-black bg-[#00ff9d] px-2 py-1 text-[11px] font-extrabold">+ Megálló</button>
            <button type="button" onClick={() => p.onSkip(s.id)} className="border-2 border-black/15 px-2 py-1 text-[11px] font-bold hover:border-black">Ne itt</button>
          </>
        )}
        {s.source !== "own" && <button type="button" onClick={() => p.onSave(s)} className="border-2 border-black/15 px-2 py-1 text-[11px] font-bold hover:border-black">★ Saját kút legyen</button>}
      </div>
    </li>
  );
}

function Swap({ st, p, label }: { st: FuelStop; p: Props; label: string }) {
  const group = (src: PlanStation["source"], l: string) => {
    const list = st.options.filter((o) => o.source === src);
    return list.length > 0 && <optgroup label={l}>{list.map((o) => <option key={o.id} value={o.id}>{`${n0(o.km)}. km · ${o.cc} ${nameOf(o)}${o.brand && o.name ? ` – ${o.name}` : ""}`}</option>)}</optgroup>;
  };
  return (
    <select value="" aria-label={label} onChange={(e) => e.target.value && p.onSwap(st.station.id, e.target.value)} className="max-w-[150px] cursor-pointer border-2 border-black/15 bg-white px-1.5 py-1 text-[11px] font-bold outline-none hover:border-black">
      <option value="">{label}</option>
      {group("own", "Saját kutak")}{group("brand", "Kedvelt láncok")}{group("other", "Más kutak")}
    </select>
  );
}

function FuelPlanCard(p: Props) {
  const { prefs, plan, off } = p;
  const has = hasFuelPrefs(prefs);
  const [tank, setTank] = useState<string | null>(null);
  const saveTank = () => {
    if (tank === null) return;
    const v = Math.max(0, Math.min(3000, Math.round(Number(tank.replace(",", ".")) || 0)));
    setTank(null);
    if (v !== prefs.tank) p.onPrefs({ tank: v });
  };
  const missing = plan?.stops.filter((s) => s.station.source !== "gap" && !p.inRoute.includes(s.station.id)) ?? [];
  const saves = plan && has && prefs.useCost && !off ? (p.basePrice - plan.avgPrice) * plan.liters : 0;
  return (
    <Card icon="pin" title="Tankolás" hint={has ? "A megszokott kutaid alapján, fuvaronként átírható" : "Mentsd el, hol szoktál tankolni, és a terv azokkal számol"}
      right={<Link href="/app/fuel" className="shrink-0 border-2 border-black px-2 py-1 text-[11px] font-extrabold transition hover:bg-[#00ff9d]">{has ? `★ ${prefs.stations.length + prefs.brands.length}` : "Kutak kiválasztása"}</Link>}>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1 block text-[11.5px] font-bold text-black/55">Tank (liter)</span>
          <input inputMode="numeric" className="field w-full" value={tank ?? (prefs.tank || "")} placeholder="pl. 800" onChange={(e) => setTank(e.target.value)} onBlur={saveTank} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
        </label>
        <label className="block">
          <span className="mb-1 block text-[11.5px] font-bold text-black/55">Induláskor a tankban: {p.level}%</span>
          <input type="range" min={10} max={100} step={5} className="mt-2 w-full accent-black" value={p.level} onChange={(e) => p.onLevel(parseInt(e.target.value, 10))} />
        </label>
      </div>
      {prefs.tank <= 0 ? (
        <p className="mt-3 text-[12px] leading-snug text-black/55">Add meg a tank méretét, és kiszámoljuk, hol kell tankolni.</p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[12px]">
            {has && (
              <label className="flex cursor-pointer items-center gap-1.5 font-bold"><input type="checkbox" className="accent-black" checked={!off} onChange={(e) => p.onOff(!e.target.checked)} /> Saját kutak ennél a fuvarnál</label>
            )}
            {has && !off && <label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" className="accent-black" checked={prefs.auto} onChange={(e) => p.onPrefs({ auto: e.target.checked })} /> Automatikusan az útvonalba</label>}
            {has && !off && <label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" className="accent-black" checked={prefs.useCost} onChange={(e) => p.onPrefs({ useCost: e.target.checked })} /> A kutak árával számoljon</label>}
          </div>
          {p.error && <p role="alert" className="mt-2 border-l-4 border-red-500 bg-red-50 p-2 text-[12px] text-red-900">{p.error}</p>}
          {!plan ? null : plan.stops.length === 0 ? (
            <p className="mt-3 border-l-4 border-[#00c97b] bg-[#f4fff9] p-2.5 text-[12.5px] font-bold">✓ Nem kell tankolni: a tank kb. {n0(plan.rangeKm)} km-re elég, az út {n0(p.roadKm)} km.</p>
          ) : p.loading && plan.stops.some((s) => s.station.source === "gap") ? (
            <p className="mt-3 flex items-center gap-2 text-[12.5px] text-black/55"><span className="spinner-ink" /> Kutak keresése az út mentén…</p>
          ) : (
            <>
              <ol className="mt-3 space-y-2">
                {plan.stops.map((st, i) => <Stop key={st.station.id} st={st} i={i} inRoute={p.inRoute.includes(st.station.id)} p={p} />)}
              </ol>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {missing.length > 1 && <button type="button" className="btn flex-1" onClick={() => p.onInsert(missing.map((s) => s.station))}>+ Mind az útvonalba ({missing.length})</button>}
                {p.edited && <button type="button" className="btn flex-1" onClick={p.onReset}>↺ Eredeti terv</button>}
              </div>
            </>
          )}
          {plan && has && !off && prefs.useCost && (
            <p className="mt-3 border-t-2 border-dashed border-black/10 pt-2.5 text-[12.5px] leading-snug">
              Üzemanyag: <b>{n0(plan.liters)} liter · {n0(plan.costEur)} €</b>, átlagosan <b>{n2(Math.round(plan.avgPrice * 1000) / 1000)} €/l</b>
              {Math.abs(saves) >= 1 && <> – {n0(Math.abs(saves))} €-val {saves > 0 ? "kevesebb" : "több"}, mint a {n2(p.basePrice)} €/l alapárral</>}.
            </p>
          )}
          <p className="mt-2 text-[11px] leading-snug text-black/45">10% tartalékkal és teletankolással számolunk; az első tankolásig az alapár ({n2(p.basePrice)} €/l) érvényes.</p>
        </>
      )}
    </Card>
  );
}
export default memo(FuelPlanCard);
