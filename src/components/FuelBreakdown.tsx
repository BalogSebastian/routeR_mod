"use client";

import { Card } from "./ui";
import { CO2_TTW, CO2_WTW, type FuelEstimate } from "@/lib/energy";
import type { RouteResult } from "@/lib/types";

const n0 = (x: number) => Math.round(x).toLocaleString("hu-HU");
const n1 = (x: number) => x.toLocaleString("hu-HU", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Miből jön ki a gázolaj: saját átlag → rakomány → tempó → domborzat → időjárás; alatta a CO₂e */
export default function FuelBreakdown({ fuel, route, consumption, cargo, cargoGiven, hillsLoading }: {
  fuel: FuelEstimate; route: RouteResult; consumption: number; /** t */ cargo: number; cargoGiven: boolean; hillsLoading: boolean;
}) {
  const p = fuel.parts;
  const rows: [string, string, number][] = [
    ["Rakomány", cargoGiven ? `${n1(cargo)} t áru, összesen ${n1(fuel.mass)} t` : `tele szerelvény, ${n1(fuel.mass)} t`, p.load],
    ["Tempó", `átlag ${n0(route.roadKm / Math.max(0.1, route.drivingMin / 60))} km/h, városi szakaszokkal`, p.speed],
    ["Domborzat", fuel.hasHills ? "a valódi emelkedők és lejtők" : hillsLoading ? "betöltés…" : "nincs adat, átlagos tereppel számolunk", p.hills],
    ["Szél, hőmérséklet", fuel.hasWeather ? "az odaérkezés idejére szóló előrejelzéssel" : "nincs előrejelzés erre az időre", p.weather],
  ];
  const max = Math.max(1, ...rows.map((r) => Math.abs(r[2])));
  const wtw = fuel.liters * CO2_WTW, tkm = cargo * route.roadKm;
  return (
    <Card icon="route" title="Gázolaj és CO₂" hint="A saját átlagfogyasztásodból, erre az útra számolva"
      right={<span className="border-2 border-black bg-white px-2 py-1 font-mono text-[12px] font-black tabular-nums">{n1(fuel.per100)} l/100</span>}>
      <div className="flex items-baseline justify-between text-[13px]">
        <span>Átlag szerint: {n1(consumption)} l/100 × {n0(route.roadKm)} km</span><b className="tabular-nums">{n0(p.base)} l</b>
      </div>
      <ul className="mt-2 space-y-2">
        {rows.map(([k, sub, v]) => (
          <li key={k} className="grid grid-cols-[1fr_84px_58px] items-center gap-2">
            <span className="min-w-0 text-[12.5px] font-bold leading-tight">{k}<span className="block text-[11px] font-normal leading-snug text-black/55">{sub}</span></span>
            <span className="relative h-2.5 bg-black/[0.06]" aria-hidden>
              <span className="absolute inset-y-0 left-1/2 w-px bg-black/40" />
              <span className={`absolute inset-y-0 ${v > 0 ? "left-1/2 bg-[#ff8a00]" : "right-1/2 bg-[#00c97b]"}`} style={{ width: `${(Math.abs(v) / max) * 50}%` }} />
            </span>
            <span className="text-right text-[13px] font-bold tabular-nums">{Math.round(v) > 0 ? "+" : Math.round(v) < 0 ? "−" : ""}{n0(Math.abs(v))} l</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex items-baseline justify-between border-t-2 border-black pt-2.5 text-[14px] font-black"><span>Várható fogyasztás</span><span className="tabular-nums">{n0(fuel.liters)} liter</span></div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-[12px]">
        <div className="border-2 border-black/15 p-2.5"><div className="text-black/55">CO₂e, előállítással együtt</div><div className="mt-0.5 text-[17px] font-black tabular-nums">{n0(wtw)} kg</div><div className="text-[11px] text-black/55">ebből kipufogó: {n0(fuel.liters * CO2_TTW)} kg</div></div>
        <div className="border-2 border-black/15 p-2.5"><div className="text-black/55">Fajlagosan</div><div className="mt-0.5 text-[17px] font-black tabular-nums">{tkm > 0 ? `${n0((wtw * 1000) / tkm)} g/tkm` : "–"}</div><div className="text-[11px] text-black/55">{tkm > 0 ? `${n1(cargo)} t rakományra` : "üres menetnél nincs"}</div></div>
      </div>
      <p className="mt-2 text-[11px] leading-snug text-black/55">Számított érték, nem mérés. A CO₂ a GLEC 3.2 gázolajtényezőjével (3,48 kg/l) készül, a komp kibocsátása nincs benne.{cargoGiven ? "" : " A rakomány tömegét a Jármű résznél adhatod meg."}</p>
    </Card>
  );
}
