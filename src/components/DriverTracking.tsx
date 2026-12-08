"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Helymegosztás a sofőr-oldalon – alkalmazás telepítése nélkül, a böngészőből.
 * A sofőr maga kapcsolja be; a telefon a helyzetét kb. fél percenként küldi a diszpécsernek.
 * Térerő nélkül a pontok a telefonon várnak, és utólag mennek fel. A böngésző csak nyitott
 * oldalnál ad helyzetet, ezért a képernyőt ébren tartjuk (Wake Lock).
 */
interface P { lat: number; lon: number; t: number; acc?: number; spd?: number }
type Status = "off" | "starting" | "active" | "denied" | "unavailable" | "ended";

const MIN_MS = 30_000;
const MIN_MOVE_KM = 0.3;
const MAX_QUEUE = 1500;

const dist = (a: P, b: P) => {
  const dx = (b.lon - a.lon) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180) * 111.32;
  return Math.hypot(dx, (b.lat - a.lat) * 110.57);
};

export default function DriverTracking({ id }: { id: string }) {
  const qKey = `routeR.track.q.${id}`;
  const onKey = `routeR.track.on.${id}`;
  const [on, setOn] = useState(() => { try { return localStorage.getItem(onKey) === "1"; } catch { return false; } });
  const [status, setStatus] = useState<Status>(() => (on ? ("geolocation" in navigator ? "starting" : "unavailable") : "off"));
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [queued, setQueued] = useState(0);
  const queue = useRef<P[]>([]);
  const lastRec = useRef<P | null>(null);
  const busy = useRef(false);
  const wake = useRef<{ release: () => Promise<void> } | null>(null);

  const persist = useCallback(() => {
    try {
      if (queue.current.length) localStorage.setItem(qKey, JSON.stringify(queue.current));
      else localStorage.removeItem(qKey);
    } catch { /* megtelt / tiltott tároló */ }
    setQueued(queue.current.length);
  }, [qKey]);

  const flush = useCallback(async () => {
    if (busy.current || !queue.current.length || navigator.onLine === false) return;
    busy.current = true;
    try {
      while (queue.current.length) {
        const batch = queue.current.slice(0, 100);
        let res: Response;
        try {
          res = await fetch(`/api/driver-links/${id}/track`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ points: batch }), keepalive: batch.length <= 30 });
        } catch { break; }
        if (res.status === 429 || res.status >= 500) break;
        queue.current = queue.current.slice(batch.length);
        persist();
        if (res.ok) setSentAt(Date.now());
        if (res.status === 404) { queue.current = []; persist(); setStatus("ended"); setOn(false); break; }
      }
    } finally {
      busy.current = false;
    }
  }, [id, persist]);

  // a korábban fel nem töltött pontok
  useEffect(() => {
    try { queue.current = JSON.parse(localStorage.getItem(qKey) ?? "[]") as P[]; } catch { queue.current = []; }
    setQueued(queue.current.length);
    void flush();
    const t = window.setInterval(() => void flush(), 30_000);
    const up = () => void flush();
    window.addEventListener("online", up);
    return () => { window.clearInterval(t); window.removeEventListener("online", up); };
  }, [qKey, flush]);

  useEffect(() => {
    try { if (on) localStorage.setItem(onKey, "1"); else localStorage.removeItem(onKey); } catch { /* privát mód */ }
    if (!on || !("geolocation" in navigator)) return;
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        const p: P = {
          lat: pos.coords.latitude, lon: pos.coords.longitude, t: pos.timestamp || Date.now(),
          acc: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : undefined,
          spd: pos.coords.speed != null && Number.isFinite(pos.coords.speed) && pos.coords.speed >= 0 ? pos.coords.speed : undefined,
        };
        setStatus("active");
        const prev = lastRec.current;
        // pontatlan (> 300 m) mérést nem rögzítünk; egyébként fél percenként vagy 300 méterenként egy pont
        if ((p.acc ?? 0) > 300) return;
        if (prev && p.t - prev.t < MIN_MS && dist(prev, p) < MIN_MOVE_KM) return;
        lastRec.current = p;
        queue.current.push(p);
        if (queue.current.length > MAX_QUEUE) queue.current.splice(0, queue.current.length - MAX_QUEUE);
        persist();
        void flush();
      },
      (err) => setStatus(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 60_000 },
    );
    const lock = async () => {
      try {
        const wl = (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
        if (wl && document.visibilityState === "visible") wake.current = await wl.request("screen");
      } catch { /* nem támogatott: a mérés megy, amíg a képernyő ég */ }
    };
    void lock();
    const vis = () => { if (document.visibilityState === "visible") { void lock(); void flush(); } };
    document.addEventListener("visibilitychange", vis);
    return () => {
      navigator.geolocation.clearWatch(watch);
      document.removeEventListener("visibilitychange", vis);
      void wake.current?.release().catch(() => undefined);
      wake.current = null;
      void flush();
    };
  }, [on, onKey, persist, flush]);

  const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("hu-HU", { hour: "2-digit", minute: "2-digit" });
  const line =
    status === "active" ? (sentAt ? `Megosztva – utoljára elküldve ${hhmm(sentAt)}${queued ? ` · ${queued} pont feltöltésre vár` : ""}` : queued ? `Mérés megy – ${queued} pont feltöltésre vár (nincs térerő)` : "Mérés megy…")
    : status === "starting" ? "Helyzet meghatározása…"
    : status === "denied" ? "A helymeghatározás le van tiltva. Engedélyezd a böngészőben ehhez az oldalhoz, majd kapcsold be újra."
    : status === "unavailable" ? "Nincs GPS-jel, vagy a böngésző nem támogatja a helymeghatározást."
    : status === "ended" ? "Ez a link már nem követhető (a diszpécser törölte)."
    : "A diszpécser látja, merre jársz – nem kell alkalmazást telepíteni.";

  return (
    <section className="driver-in rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm shadow-violet-900/[0.03]">
      <div className="flex items-center gap-3">
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-xl ${status === "active" ? "bg-emerald-50" : "bg-slate-100"}`}>📍</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold text-slate-900">Helyzetem megosztása</span>
          <span className={`block text-[12px] leading-snug ${status === "denied" || status === "unavailable" ? "text-rose-600" : "text-slate-500"}`}>{line}</span>
        </span>
        <button
          type="button"
          onClick={() => {
            const next = !on;
            setOn(next);
            setStatus(next ? ("geolocation" in navigator ? "starting" : "unavailable") : "off");
          }}
          disabled={status === "ended"}
          aria-pressed={on}
          className={`shrink-0 rounded-xl px-4 py-2.5 text-[13.5px] font-bold transition ${on ? "bg-slate-100 text-slate-700" : "bg-violet-600 text-white shadow-md shadow-violet-600/25"} disabled:opacity-40`}
        >
          {on ? "Leállítás" : "Bekapcsolás"}
        </button>
      </div>
      {on && <p className="mt-2.5 text-[11.5px] leading-relaxed text-slate-500">Hagyd nyitva ezt az oldalt (a képernyő ébren marad). Ha átváltasz a navigációra vagy lezárod a telefont, a mérés szünetel, és visszatéréskor folytatódik. Bármikor leállíthatod.</p>}
    </section>
  );
}
