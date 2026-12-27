import { getUser } from "@/lib/server/auth";
import { bestOrder } from "@/lib/order";
import { travelMatrix } from "@/lib/valhalla";
import type { RouteOptions, Vehicle } from "@/lib/types";

export const maxDuration = 60;

/**
 * A megállók legjobb sorrendje. Bemenet: { points: [{lat, lon}], vehicle, options } – az első az indulás, az utolsó az érkezés.
 * Válasz: { order, saveMin, saveKm, source } – source: miből készült a becslés (lib/valhalla.ts travelMatrix).
 */
export async function POST(req: Request) {
  { const u = await getUser(); if (!u || u.status !== "active") return Response.json({ error: "Jelentkezz be." }, { status: 401 }); }
  let body: { points?: { lat: number; lon: number }[]; vehicle?: Vehicle; options?: RouteOptions };
  try { body = await req.json(); } catch { return Response.json({ error: "Hibás kérés." }, { status: 400 }); }
  const pts = body.points;
  if (!Array.isArray(pts) || pts.length < 4 || pts.length > 14 || pts.some((p) => !p || !Number.isFinite(p.lat) || !Number.isFinite(p.lon) || Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180)) {
    return Response.json({ error: "4–14 pont szükséges (indulás, legalább két megálló, érkezés)." }, { status: 400 });
  }
  if (!body.vehicle || !body.options) return Response.json({ error: "Hiányzó járműadat." }, { status: 400 });
  const m = await travelMatrix(pts.map((p) => ({ lat: p.lat, lon: p.lon })), body.vehicle, body.options);
  const r = bestOrder(m.min);
  const kmOf = (o: number[]) => o.slice(1).reduce((s, x, i) => s + m.km[o[i]][x], 0);
  return Response.json({ order: r.order, saveMin: Math.round(r.before - r.cost), saveKm: Math.round(kmOf(pts.map((_, i) => i)) - kmOf(r.order)), source: m.source });
}
