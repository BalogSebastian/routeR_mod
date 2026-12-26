import { getUser } from "@/lib/server/auth";
import { heights } from "@/lib/valhalla";
import type { ElevationProfile } from "@/lib/elevation";

export const maxDuration = 30;
const MAX_POINTS = 1200;

/**
 * Az útvonal magasságprofilja. Bemenet: { line: [lng,lat][] } – a kliens az útvonalat ritkítva küldi;
 * itt egyenletes lépésközre mintavételezzük (legfeljebb 1200 pont), és egy kéréssel kérjük le a magasságokat.
 */
export async function POST(req: Request) {
  { const u = await getUser(); if (!u || u.status !== "active") return Response.json({ error: "Jelentkezz be." }, { status: 401 }); }
  let body: { line?: [number, number][] };
  try { body = await req.json(); } catch { return Response.json({ error: "Hibás kérés." }, { status: 400 }); }
  const line = (body.line ?? []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).slice(0, 60000);
  if (line.length < 2) return Response.json({ error: "Nincs útvonal." }, { status: 400 });
  const cum = [0];
  for (let i = 1; i < line.length; i++) {
    const k = 111.32 * Math.cos(((line[i][1] + line[i - 1][1]) / 2) * Math.PI / 180);
    cum.push(cum[i - 1] + Math.hypot((line[i][0] - line[i - 1][0]) * k, (line[i][1] - line[i - 1][1]) * 110.57));
  }
  const total = cum[cum.length - 1];
  const step = Math.max(0.2, total / (MAX_POINTS - 1));
  const pts: [number, number][] = [];
  const km: number[] = [];
  let j = 1;
  for (let d = 0; d <= total + 1e-6; d += step) {
    while (j < line.length - 1 && cum[j] < d) j++;
    const span = cum[j] - cum[j - 1] || 1;
    const t = Math.max(0, Math.min(1, (d - cum[j - 1]) / span));
    pts.push([line[j - 1][0] + t * (line[j][0] - line[j - 1][0]), line[j - 1][1] + t * (line[j][1] - line[j - 1][1])]);
    km.push(Math.round(d * 100) / 100);
  }
  try {
    const raw = await heights(pts);
    // hiányzó értékek (tenger, adathiány) a szomszédból pótolva
    const h: number[] = [];
    let last = raw.find((x): x is number => typeof x === "number") ?? 0;
    for (let i = 0; i < pts.length; i++) { const v = raw[i]; if (typeof v === "number") last = v; h.push(Math.round(last)); }
    const out: ElevationProfile = { km, h, pts: pts.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]), stepKm: step };
    return Response.json(out, { headers: { "Cache-Control": "private, max-age=3600" } });
  } catch {
    return Response.json({ error: "A magasságadat most nem érhető el." }, { status: 504 });
  }
}
