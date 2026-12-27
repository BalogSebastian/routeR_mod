import { z } from "zod";
import { apiError, requireActive } from "@/lib/server/auth";
import { getDb, isOid } from "@/lib/server/models";
import { tripSchema } from "@/lib/server/trip-schema";
import { TRIP_STATUSES } from "@/lib/trip-status";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Ctx) {
  try {
    const u = await requireActive();
    const { id } = await params;
    if (!isOid(id)) return Response.json({ error: "Nincs ilyen fuvar." }, { status: 404 });
    const { Trip } = await getDb();
    const t = await Trip.findOne({ _id: id, userId: u._id }).lean();
    return t ? Response.json({ trip: t }) : Response.json({ error: "Nincs ilyen fuvar." }, { status: 404 });
  } catch (e) {
    return apiError(e);
  }
}

/** átnevezés vagy teljes frissítés (újramentés a tervezőből) */
export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const u = await requireActive();
    const { id } = await params;
    if (!isOid(id)) return Response.json({ error: "Nincs ilyen fuvar." }, { status: 404 });
    const body = await req.json().catch(() => ({}));
    // részleges módosítás (név, kedvenc, állapot, jármű) vagy teljes újramentés a tervezőből
    const patch = body && typeof body === "object" && "waypoints" in body ? tripSchema.parse(body)
      : z.object({
        name: z.string().trim().min(1).max(120), favorite: z.boolean(), status: z.enum(TRIP_STATUSES),
        vehicleName: z.string().trim().max(60), vehicle: z.record(z.string(), z.unknown()),
      }).partial().strict().refine((x) => Object.keys(x).length > 0, "Nincs mit módosítani.").parse(body);
    const { Trip } = await getDb();
    const r = await Trip.updateOne({ _id: id, userId: u._id }, { $set: patch });
    return r.matchedCount ? Response.json({ ok: true }) : Response.json({ error: "Nincs ilyen fuvar." }, { status: 404 });
  } catch (e) {
    return apiError(e);
  }
}

export async function DELETE(_: Request, { params }: Ctx) {
  try {
    const u = await requireActive();
    const { id } = await params;
    if (!isOid(id)) return Response.json({ error: "Nincs ilyen fuvar." }, { status: 404 });
    const { Trip } = await getDb();
    await Trip.deleteOne({ _id: id, userId: u._id });
    return Response.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
