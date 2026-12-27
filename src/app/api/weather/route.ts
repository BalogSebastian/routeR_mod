import { getUser } from "@/lib/server/auth";
import type { WxPoint, WxRequestPoint } from "@/lib/weather";

export const maxDuration = 30;

/**
 * Időjárás-előrejelzés az útvonal pontjain, az odaérkezés időpontjára (MET Norway Locationforecast, CC BY 4.0).
 * Bemenet: { points: [{ lat, lon, t }] } (legfeljebb 14). A válaszok 30 percig gyorsítótárban maradnak (0,1°-os rács).
 */
interface Series { time: string; data: { instant: { details: Record<string, number> }; next_1_hours?: Slot; next_6_hours?: Slot; next_12_hours?: Slot } }
interface Slot { summary?: { symbol_code?: string }; details?: { precipitation_amount?: number } }
const cache = new Map<string, { at: number; series: Series[] }>();
const TTL = 30 * 60 * 1000;

async function forecast(lat: number, lon: number): Promise<Series[]> {
  const la = Math.round(lat * 10) / 10, lo = Math.round(lon * 10) / 10;
  const key = `${la}:${lo}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.series;
  const res = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${la}&lon=${lo}`, {
    headers: { "User-Agent": "tesotter-truck-planner/1.2", Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`met.no ${res.status}`);
  const series = ((await res.json()) as { properties?: { timeseries?: Series[] } }).properties?.timeseries ?? [];
  if (cache.size > 400) cache.clear();
  cache.set(key, { at: Date.now(), series });
  return series;
}

export async function POST(req: Request) {
  { const u = await getUser(); if (!u || u.status !== "active") return Response.json({ error: "Jelentkezz be." }, { status: 401 }); }
  let body: { points?: WxRequestPoint[] };
  try { body = await req.json(); } catch { return Response.json({ error: "Hibás kérés." }, { status: 400 }); }
  const pts = (body.points ?? []).filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon) && Number.isFinite(Date.parse(p?.t))).slice(0, 14);
  const out = await Promise.all(pts.map(async (p): Promise<WxPoint | null> => {
    try {
      const series = await forecast(p.lat, p.lon);
      const want = Date.parse(p.t);
      let best: Series | null = null;
      let bd = Infinity;
      for (const s of series) { const d = Math.abs(Date.parse(s.time) - want); if (d < bd) { bd = d; best = s; } }
      // az előrejelzés ~9 napig tart: azon túl nincs értelmes adat
      if (!best || bd > 6 * 3600 * 1000) return null;
      const d = best.data.instant.details;
      const slot = best.data.next_1_hours ?? best.data.next_6_hours ?? best.data.next_12_hours;
      const hours = best.data.next_1_hours ? 1 : best.data.next_6_hours ? 6 : 12;
      return {
        lat: p.lat, lon: p.lon, time: best.time,
        temp: Math.round((d.air_temperature ?? 0) * 10) / 10,
        wind: Math.round((d.wind_speed ?? 0) * 10) / 10,
        ...(typeof d.wind_from_direction === "number" ? { dir: Math.round(d.wind_from_direction) } : {}),
        gust: typeof d.wind_speed_of_gust === "number" ? Math.round(d.wind_speed_of_gust * 10) / 10 : null,
        precip: Math.round(((slot?.details?.precipitation_amount ?? 0) / hours) * 10) / 10,
        symbol: slot?.summary?.symbol_code ?? "",
      };
    } catch {
      return null;
    }
  }));
  return Response.json({ points: out }, { headers: { "Cache-Control": "private, max-age=900" } });
}
