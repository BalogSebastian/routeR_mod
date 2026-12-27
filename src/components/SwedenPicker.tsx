"use client";

import { ferryById, ferryPrice, SWEDEN_LINES, SWEDEN_MAIN } from "@/lib/ferries";
import type { FerryOverride } from "@/lib/types";

/** Átkelés Svédországba: a két fő kamionos járat egy koppintással, a többi listából, vagy közúton Dánián át */
export default function SwedenPicker({ value, onChange, preset, onPreset, overrides, vehicle }: {
  value: string | null;
  onChange: (id: string | null) => void;
  /** a mentett alapértelmezés (járat azonosítója vagy "road") */
  preset?: string;
  onPreset: (id: string | undefined) => void;
  overrides?: Record<string, FerryOverride>;
  vehicle: Parameters<typeof ferryPrice>[1];
}) {
  const others = SWEDEN_LINES.filter((id) => !SWEDEN_MAIN.includes(id));
  const other = value && others.includes(value) ? value : "";
  const cur = value ?? "road";
  const info = (id: string) => {
    const l = ferryById(id)!;
    const ov = overrides?.[id];
    return `${(ov?.durationH ?? l.durationH).toLocaleString("hu-HU")} óra · ${Math.round(ov?.priceEur ?? ferryPrice(l, vehicle))} €${ov?.priceEur === undefined && l.confidence === "estimate" ? " (becslés)" : ""}`;
  };
  const box = (on: boolean) => `border-2 px-2.5 py-2 text-left transition ${on ? "border-black bg-black text-white shadow-[3px_3px_0_0_#00ff9d]" : "border-black/15 bg-white text-black/75 hover:border-black"}`;
  return (
    <fieldset className="mt-3 border-2 border-black bg-[#f4fff9] p-2.5">
      <legend className="bg-black px-1.5 py-0.5 text-[11px] font-extrabold uppercase tracking-[0.06em] text-[#00ff9d]">Átkelés Svédországba</legend>
      <div className="grid grid-cols-2 gap-1.5">
        {SWEDEN_MAIN.map((id) => (
          <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)} className={box(value === id)}>
            <span className="block text-[12.5px] font-extrabold leading-tight">⛴ {ferryById(id)!.name}</span>
            <span className={`mt-0.5 block font-mono text-[10.5px] font-bold ${value === id ? "text-[#00ff9d]" : "text-black/45"}`}>{info(id)}</span>
          </button>
        ))}
        <button type="button" aria-pressed={value === null} onClick={() => onChange(null)} className={box(value === null)}>
          <span className="block text-[12.5px] font-extrabold leading-tight">Közúton, Dánián át</span>
          <span className={`mt-0.5 block font-mono text-[10.5px] font-bold ${value === null ? "text-[#00ff9d]" : "text-black/45"}`}>Øresund-híd</span>
        </button>
        <select aria-label="Más svéd kompjárat" value={other} onChange={(e) => e.target.value && onChange(e.target.value)} className={`${box(!!other)} cursor-pointer text-[12.5px] font-extrabold outline-none`}>
          <option value="">Más járat…</option>
          {others.map((id) => <option key={id} value={id} className="bg-white text-black">{ferryById(id)!.name}</option>)}
        </select>
      </div>
      {preset === cur ? (
        <p className="mt-2 text-[11.5px] font-bold text-black/60">★ Ez az alapértelmezett. <button type="button" className="underline" onClick={() => onPreset(undefined)}>Ne legyen az</button></p>
      ) : (
        <button type="button" onClick={() => onPreset(cur)} className="mt-2 text-[11.5px] font-bold text-black underline">☆ Mindig ezzel tervezzen</button>
      )}
    </fieldset>
  );
}
