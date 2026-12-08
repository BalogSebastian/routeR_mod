import { z } from "zod";
import { apiError, requireActive } from "@/lib/server/auth";
import { getDb } from "@/lib/server/models";
import { clientIp, rateLimit } from "@/lib/server/ratelimit";
import { MAX_TRACK_POINTS, trackModel } from "@/lib/server/track-model";
import { LINK_ID } from "@/lib/app-data";

type Ctx = { params: Promise<{ id: string }> };

const body = z.object({
  points: z.array(z.object({
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    t: z.number().int().positive(),
    acc: z.number().nonnegative().max(100000).optional(),
    spd: z.number().nonnegative().max(100).optional(),
  })).min(1).max(120),
});

/**
 * A sofőr-oldal küldi (belépés nélkül), ha a sofőr bekapcsolta a helymegosztást.
 * Csak létező sofőr-linkhez fogadunk pontot; a link azonosítója a „kulcs”.
 */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    if (!LINK_ID.test(id)) return Response.json({ stop: true }, { status: 404 });
    if (!(await rateLimit(`dtrack:${id}`, 400, 3600)).ok || !(await rateLimit(`dtrackip:${clientIp(req)}`, 800, 3600)).ok) {
      return Response.json({ error: "Túl sok kérés." }, { status: 429 });
    }
    const b = body.parse(await req.json().catch(() => ({})));
    const { DriverLink } = await getDb();
    if (!(await DriverLink.exists({ _id: id }))) return Response.json({ stop: true }, { status: 404 });
    const now = Date.now();
    const pts = b.points
      .filter((p) => p.t <= now + 5 * 60_000 && p.t > now - 7 * 86400_000)
      .sort((a, c) => a.t - c.t)
      .map((p) => ({ lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5), t: p.t, ...(p.acc !== undefined ? { acc: Math.round(p.acc) } : {}), ...(p.spd !== undefined ? { spd: +p.spd.toFixed(1) } : {}) }));
    if (!pts.length) return Response.json({ ok: true });
    const Track = await trackModel();
    const last = pts[pts.length - 1];
    await Track.updateOne(
      { _id: id },
      { $push: { points: { $each: pts, $slice: -MAX_TRACK_POINTS } }, $set: { updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() } },
      { upsert: true },
    );
    // a „last” csak újabb ponttal íródik felül (a késve feltöltött, régi kötegek nem rontják el)
    await Track.updateOne({ _id: id, $or: [{ "last.t": { $exists: false } }, { "last.t": { $lt: last.t } }] }, { $set: { last } });
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: "Hibás adat." }, { status: 400 });
    return Response.json({ error: "Átmeneti hiba." }, { status: 503 });
  }
}

/** a diszpécser lekéri a link nyomvonalát (csak a saját linkjéhez) */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const u = await requireActive();
    const { id } = await params;
    if (!LINK_ID.test(id)) return Response.json({ error: "Nincs ilyen link." }, { status: 404 });
    const { DriverLink } = await getDb();
    if (!(await DriverLink.exists({ _id: id, userId: u._id }))) return Response.json({ error: "Nincs ilyen link." }, { status: 404 });
    const Track = await trackModel();
    const t = await Track.findById(id).lean();
    return Response.json({ last: t?.last ?? null, points: t?.points ?? [] }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return apiError(e);
  }
}
