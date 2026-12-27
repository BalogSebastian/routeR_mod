"use client";

import { useEffect, useMemo, useState } from "react";
import { ETA_LANGS, etaMessage, type EtaLang } from "@/lib/share";
import type { RouteResult, Waypoint } from "@/lib/types";

const KEY = "router.eta.v1";

/** Érkezési értesítő az ügyfélnek: kész szöveg öt nyelven, másolás vagy levél */
export default function EtaNotice({ route, waypoints, departure }: { route: RouteResult; waypoints: (Waypoint | null)[]; departure: string }) {
  const [lang, setLang] = useState<EtaLang>("hu");
  const [plate, setPlate] = useState("");
  const [sender, setSender] = useState("");
  const [copied, setCopied] = useState(false);
  // a nyelv és az aláírás megmarad a böngészőben
  useEffect(() => {
    const t = window.setTimeout(() => {
      try { const s = JSON.parse(localStorage.getItem(KEY) ?? "{}"); if (ETA_LANGS.some(([l]) => l === s.lang)) setLang(s.lang); if (typeof s.sender === "string") setSender(s.sender.slice(0, 80)); } catch { /* alapérték */ }
    }, 0);
    return () => clearTimeout(t);
  }, []);
  const keep = (l: EtaLang, s: string) => { try { localStorage.setItem(KEY, JSON.stringify({ lang: l, sender: s })); } catch { /* privát mód */ } };
  const text = useMemo(() => etaMessage(lang, route, departure, waypoints, { plate, sender }), [lang, route, departure, waypoints, plate, sender]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { window.prompt("Másold ki az üzenetet:", text); }
  };
  return (
    <section>
      <h3 className="h3">Érkezési értesítő az ügyfélnek</h3>
      <p className="mb-2 text-xs text-slate-500">Kész szöveg a rakodóhelynek vagy a megbízónak. A költségek nem szerepelnek benne.</p>
      <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Az értesítő nyelve">
        {ETA_LANGS.map(([l, n]) => (
          <button key={l} type="button" aria-pressed={lang === l} onClick={() => { setLang(l); keep(l, sender); }} className={`border-2 px-2.5 py-1.5 text-[12px] font-bold transition ${lang === l ? "border-black bg-black text-[#00ff9d]" : "border-black/15 bg-white hover:border-black"}`}>{n}</button>
        ))}
      </div>
      <div className="mb-2 grid grid-cols-2 gap-2">
        <input className="field" placeholder="Rendszám (nem kötelező)" value={plate} maxLength={20} onChange={(e) => setPlate(e.target.value)} aria-label="Rendszám" />
        <input className="field" placeholder="Aláírás (név, cég)" value={sender} maxLength={80} onChange={(e) => { setSender(e.target.value); keep(lang, e.target.value); }} aria-label="Aláírás" />
      </div>
      <pre className="whitespace-pre-wrap border-2 border-black/15 bg-black/[0.03] p-3 font-sans text-[13px] leading-relaxed text-black" lang={lang}>{text}</pre>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="btn" onClick={copy}>{copied ? "✓ Kimásolva" : "Szöveg másolása"}</button>
        <a className="btn" href={`mailto:?subject=${encodeURIComponent(text.split("\n")[2]?.slice(0, 120) ?? "")}&body=${encodeURIComponent(text)}`}>Levélben</a>
      </div>
    </section>
  );
}
