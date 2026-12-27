import { apiError, requireActive } from "@/lib/server/auth";
import { getDb } from "@/lib/server/models";
import type { SidebarData } from "@/lib/app-data";

/** a menü jelvényei: jóváhagyásra váró regisztrációk (admin) és az elmúlt 24 óra sofőr-megnyitásai */
export async function GET() {
  try {
    const u = await requireActive();
    const { User, DriverLink, Trip } = await getDb();
    const [pending, opened24h, recent, lastTrip] = await Promise.all([
      u.role === "admin" ? User.countDocuments({ status: "pending" }) : Promise.resolve(0),
      DriverLink.countDocuments({ userId: u._id, lastOpenedAt: { $gte: new Date(Date.now() - 86400_000) } }),
      Trip.find({ userId: u._id, createdAt: { $gte: new Date(Date.now() - 30 * 86400_000) } }).select("summary.roadKm summary.totalEur").limit(1000).lean(),
      Trip.findOne({ userId: u._id }).sort({ updatedAt: -1 }).select("name").lean(),
    ]);
    const sum = (k: "roadKm" | "totalEur") => recent.reduce((s, t) => s + (Number(t.summary?.[k]) || 0), 0);
    const data: SidebarData = {
      pending, opened24h,
      month: { trips: recent.length, km: Math.round(sum("roadKm")), eur: Math.round(sum("totalEur")) },
      ...(lastTrip ? { last: { id: String(lastTrip._id), name: lastTrip.name } } : {}),
    };
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return apiError(e);
  }
}
