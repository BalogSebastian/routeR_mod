"use client";

import { useState } from "react";
import { Card, Num } from "./ui";
import { eur, eur2, huf } from "@/lib/format";
import type { RouteResult } from "@/lib/types";

/** Megéri-e: önköltség az üres visszaúttal, minimumár, javasolt ár – és ha van ajánlat, a nyereség */
export default function ProfitCard({ route: r, emptyLiters, eurHuf, offer, onOffer, back, onBack }: {
  route: RouteResult;
  /** ugyanez az út visszafelé, üresen (liter) */
  emptyLiters: number;
  eurHuf: number;
  offer?: number;
  onOffer: (v: number | undefined) => void;
  /** az üres visszaút aránya (0–1) */
  back: number;
  onBack: (v: number) => void;
}) {
  const [margin, setMargin] = useState(15);
  const perLiter = r.fuelLiters > 0 ? r.fuelCostEur / r.fuelLiters : 0;
  const backEur = back * (r.totalEur - r.fuelCostEur + emptyLiters * perLiter);
  const cost = r.totalEur + backEur;
  const target = cost * (1 + margin / 100);
  const days = r.schedule.days * (1 + back);
  const kmAll = r.roadKm * (1 + back);
  const has = offer !== undefined && offer > 0;
  const profit = has ? offer - cost : 0;
  const tone = !has ? "" : profit < 0 ? "border-red-600 bg-red-50 text-red-900" : offer < target - 0.5 ? "border-amber-500 bg-amber-50 text-amber-950" : "border-[#00a866] bg-[#eafff5] text-[#064e31]";
  return (
    <Card icon="euro" title="Megéri ez a fuvar?" hint="Írd be, mennyit fizetnek érte: a teljes önköltséggel vetjük össze">
      <div className="grid grid-cols-2 gap-2.5">
        <Num label="Kapott ajánlat (nettó)" unit="€" step={10} value={offer ?? NaN} onChange={(e) => { const v = parseFloat(e.target.value); onOffer(Number.isFinite(v) && v >= 0 ? v : undefined); }} />
        <Num label="Elvárt haszon" unit="%" step={1} value={margin} onChange={(e) => setMargin(Math.max(0, Math.min(300, parseFloat(e.target.value) || 0)))} />
      </div>
      <div className="mt-3 text-[12px] font-bold">Üres visszaút, amit ennek a fuvarnak kell kitermelnie</div>
      <div className="mt-1.5 grid grid-cols-4 gap-1" role="group" aria-label="Üres visszaút aránya">
        {([[0, "Nincs"], [0.25, "Negyede"], [0.5, "Fele"], [1, "Teljes"]] as const).map(([v, l]) => (
          <button key={v} type="button" aria-pressed={back === v} onClick={() => onBack(v)} className={`border-2 px-1 py-2 text-[12px] font-bold transition ${back === v ? "border-black bg-black text-[#00ff9d]" : "border-black/15 bg-white hover:border-black"}`}>{l}</button>
        ))}
      </div>
      {has && (
        <div className={`mt-3 border-2 p-3 ${tone}`} aria-live="polite">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-[13px] font-black">{profit < 0 ? "Veszteséges" : offer < target - 0.5 ? "Nyereséges, de az elvárt haszon alatt" : "Megéri"}</span>
            <span className="text-[22px] font-black tabular-nums">{profit > 0 ? "+" : ""}{eur(profit)}</span>
          </div>
          <div className="mt-1 text-[12px] leading-snug">{Math.round((profit / offer) * 100)}% az árból · {eur(profit / Math.max(1, days))} naponta · {eur2(offer / Math.max(1, r.roadKm))} / rakott km{back > 0 ? ` · ${eur2(offer / Math.max(1, kmAll))} / összes km` : ""}</div>
        </div>
      )}
      <dl className="mt-3 space-y-1.5 text-[13px]">
        <div className="flex justify-between"><dt>Ez az út</dt><dd className="font-bold tabular-nums">{eur(r.totalEur)}</dd></div>
        {back > 0 && <div className="flex justify-between"><dt>Üres visszaút ({Math.round(back * 100)}%, {Math.round(emptyLiters * back).toLocaleString("hu-HU")} l gázolaj)</dt><dd className="font-bold tabular-nums">{eur(backEur)}</dd></div>}
        <div className="flex justify-between border-t border-black/15 pt-1.5"><dt className="font-bold">Ennyi alatt veszteség</dt><dd className="font-black tabular-nums">{eur(cost)}</dd></div>
        <div className="flex items-baseline justify-between"><dt className="font-bold">Javasolt nettó fuvardíj</dt><dd className="text-right"><span className="text-[20px] font-black tabular-nums">{eur(target)}</span><span className="block text-[11px] tabular-nums text-black/55">{huf(target * eurHuf)} · {eur2(target / Math.max(1, r.roadKm))} / km</span></dd></div>
      </dl>
      {back > 0 && <p className="mt-2 text-[11px] leading-snug text-black/55">A visszautat ugyanezen az úton, üres szerelvénnyel becsüljük: azonos útdíj, komp és munkaidő, kevesebb gázolaj.</p>}
    </Card>
  );
}
