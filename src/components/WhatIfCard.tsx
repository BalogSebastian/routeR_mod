"use client";

import { Card } from "./ui";
import { eur, eur2 } from "@/lib/format";
import type { CostInputs, RouteResult } from "@/lib/types";

/** Mire érzékeny a fuvar: mennyit változtat a költségen az ár, a fogyasztás, egy nap állás – és meddig éri meg */
export default function WhatIfCard({ route: r, costs, offer, crew }: { route: RouteResult; costs: CostInputs; offer?: number; crew?: 1 | 2 }) {
  if (!(r.fuelLiters > 0) || !(r.roadKm > 0)) return null;
  const n = crew === 2 ? 2 : 1;
  const dayEur = costs.driverDaily * n + costs.vehicleDaily;
  const rows: [string, number, string][] = [
    ["Gázolaj +10 cent / liter", r.fuelLiters * 0.1, `${Math.round(r.fuelLiters)} liter`],
    ["Fogyasztás +1 l / 100 km", (r.roadKm / 100) * costs.fuelPrice, `${Math.round(r.roadKm / 100)} liter többlet`],
    ["Útdíj +10%", r.tollTotalEur * 0.1, `most ${eur(r.tollTotalEur)}`],
    ["Egy nap állás (rakodásra vár, elromlik)", dayEur, `napidíj${n === 2 ? " két sofőrre" : ""} és a jármű napi költsége`],
    ["100 km kerülő", 100 * (r.totalEur / r.roadKm), `az út átlagával: ${eur2(r.totalEur / r.roadKm)} / km`],
  ];
  const max = Math.max(...rows.map((x) => x[1]), 1);
  const has = offer !== undefined && offer > 0;
  const profit = has ? offer - r.totalEur : 0;
  // meddig éri meg: ekkora gázolajárnál, ennyi állásnapnál fogy el a nyereség (üres visszaút nélkül)
  const breakFuel = has && profit > 0 ? costs.fuelPrice + profit / r.fuelLiters : null;
  const breakDays = has && profit > 0 && dayEur > 0 ? profit / dayEur : null;
  return (
    <Card icon="sliders" title="Mire érzékeny ez a fuvar?" hint="Mennyivel drágul, ha valami máshogy alakul">
      <ul className="space-y-2">
        {rows.map(([label, v, sub], i) => (
          <li key={label}>
            <div className="flex items-baseline justify-between gap-3 text-[13px]"><span className="font-bold">{label}</span><span className="shrink-0 font-mono font-bold tabular-nums">+{eur(v)}</span></div>
            <div className="mt-1 h-1.5 bg-black/[0.07]"><span className="rr-bar block h-full origin-left bg-black" style={{ width: `${Math.max(2, (v / max) * 100)}%`, animationDelay: `${i * 0.08}s` }} /></div>
            <div className="mt-0.5 text-[11px] text-black/50">{sub} · a teljes költség {((v / r.totalEur) * 100).toFixed(1).replace(".", ",")}%-a</div>
          </li>
        ))}
      </ul>
      {has && (
        <div className={`mt-3 border-2 p-3 text-[12.5px] ${profit > 0 ? "border-black/15 bg-black/[0.03]" : "border-red-600 bg-red-50 text-red-900"}`}>
          {profit > 0 ? (
            <>A kapott {eur(offer)} mellett a nyereség <b>{eur(profit)}</b>. Ez akkor fogy el, ha a gázolaj <b>{eur2(breakFuel!)}</b> / liter fölé megy{breakDays !== null && <>, vagy ha a kamion <b>{breakDays < 10 ? breakDays.toFixed(1).replace(".", ",") : Math.round(breakDays)} napot</b> áll</>}. Az üres visszaút nincs benne.</>
          ) : <>A kapott {eur(offer)} már most sem fedezi a költséget ({eur(r.totalEur)}).</>}
        </div>
      )}
      <p className="mt-2 text-[11px] text-black/45">Egyenként értendők, a beállított költségparaméterekkel számolva.</p>
    </Card>
  );
}
