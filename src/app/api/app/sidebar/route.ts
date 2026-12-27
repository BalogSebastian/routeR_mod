import { apiError, requireActive } from "@/lib/server/auth";
import { getDb } from "@/lib/server/models";
import type { SidebarData } from "@/lib/app-data";
import { docAlerts, type VehicleDocs } from "@/lib/trip-status";

/** a menü jelvényei: jóváhagyásra váró regisztrációk (admin) és az elmúlt 24 óra sofőr-megnyitásai */
export async function GET() {
  try {
    const u = await requireActive();
    const { User, DriverLink, Trip, Settings } = await getDb();
    const [pending, opened24h, recent, lastTrip, settings, active] = await Promise.all([
      u.role === "admin" ? User.countDocuments({ status: "pending" }) : Promise.resolve(0),
      DriverLink.countDocuments({ userId: u._id, lastOpenedAt: { $gte: new Date(Date.now() - 86400_000) } }),
      Trip.find({ userId: u._id, createdAt: { $gte: new Date(Date.now() - 30 * 86400_000) } }).select("summary.roadKm summary.totalEur").limit(1000).lean(),
      Trip.findOne({ userId: u._id }).sort({ updatedAt: -1 }).select("name").lean(),
      Settings.findOne({ userId: u._id }).select("data.fleet").lean(),
      Trip.countDocuments({ userId: u._id, status: "active" }),
    ]);
    const fleet = Array.isArray(settings?.data?.fleet) ? (settings.data.fleet as { name: string; docs?: VehicleDocs }[]) : [];
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Budapest" });
    const docs = docAlerts(fleet, today, 30).slice(0, 6).map((a) => ({ vehicle: a.vehicle, label: a.label, days: a.days }));
    const sum = (k: "roadKm" | "totalEur") => recent.reduce((s, t) => s + (Number(t.summary?.[k]) || 0), 0);
    const data: SidebarData = {
      pending, opened24h,
      month: { trips: recent.length, km: Math.round(sum("roadKm")), eur: Math.round(sum("totalEur")) },
      ...(docs.length ? { docs } : {}), active,
      ...(lastTrip ? { last: { id: String(lastTrip._id), name: lastTrip.name } } : {}),
    };
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return apiError(e);
  }
}
