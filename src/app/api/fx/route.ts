import { getUser } from "@/lib/server/auth";

/**
 * Az Európai Központi Bank napi referencia-árfolyamai (1 EUR = …). Munkanapokon 16 óra körül frissül;
 * itt 6 óráig gyorsítótárban marad. Csak tájékoztató: a bankod vagy a kártyád árfolyama ettől eltér.
 */
const WANT = ["HUF", "PLN", "CZK", "RON", "GBP", "CHF", "SEK", "DKK", "NOK", "BGN", "TRY"];
let cache: { at: number; body: { date: string; rates: Record<string, number> } } | null = null;

export async function GET() {
  { const u = await getUser(); if (!u || u.status !== "active") return Response.json({ error: "Jelentkezz be." }, { status: 401 }); }
  if (!cache || Date.now() - cache.at > 6 * 3600_000) {
    try {
      const res = await fetch("https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml", { signal: AbortSignal.timeout(6000), cache: "no-store" });
      const xml = res.ok ? await res.text() : "";
      const date = xml.match(/time='(\d{4}-\d{2}-\d{2})'/)?.[1];
      const rates: Record<string, number> = {};
      for (const m of xml.matchAll(/currency='([A-Z]{3})' rate='([\d.]+)'/g)) if (WANT.includes(m[1]) && Number(m[2]) > 0) rates[m[1]] = Number(m[2]);
      if (date && rates.HUF) cache = { at: Date.now(), body: { date, rates } };
    } catch { /* marad a korábbi, ha van */ }
  }
  if (!cache) return Response.json({ error: "Az árfolyam most nem érhető el." }, { status: 502 });
  return Response.json(cache.body, { headers: { "Cache-Control": "private, max-age=1800" } });
}
