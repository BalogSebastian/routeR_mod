import BoardView, { type BoardTrip } from "@/components/app/BoardView";
import { PageHead } from "@/components/app/RouteNet";
import { tripEnds } from "@/components/app/TripCard";
import type { FleetItem } from "@/components/Planner";
import { cetNow } from "@/lib/bans";
import { getUser } from "@/lib/server/auth";
import { getDb } from "@/lib/server/models";
import { asStatus } from "@/lib/trip-status";

export const metadata = { title: "Beosztás" };
export const dynamic = "force-dynamic";

const sig = (v: unknown) => JSON.stringify(Object.entries((v ?? {}) as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)));
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

export default async function BoardPage() {
  const u = (await getUser())!;
  const { Trip, Settings } = await getDb();
  const [rows, settings] = await Promise.all([
    Trip.find({ userId: u._id }).sort({ updatedAt: -1 }).limit(1000).select("name summary waypoints vehicle options status vehicleName").lean(),
    Settings.findOne({ userId: u._id }).select("data.fleet").lean(),
  ]);
  const fleet = (settings?.data?.fleet as FleetItem[] | undefined) ?? [];
  const fleetSig = new Map(fleet.map((f) => [sig(f.v), f.name]));
  let undated = 0;
  const trips: BoardTrip[] = [];
  for (const t of rows) {
    if (t.status === "cancelled") continue;
    const dep = (t.options as { departure?: string })?.departure, arr = t.summary?.arrival as string | undefined;
    // csak az kerül a táblára, aminek van tervezett indulása és érkezése
    if (!dep || !arr || !ISO.test(dep) || !ISO.test(arr) || arr.slice(0, 16) <= dep.slice(0, 16)) { undated++; continue; }
    const v = t.vehicle as { weight?: number };
    trips.push({
      id: String(t._id), name: t.name, ...tripEnds(t.waypoints), dep: dep.slice(0, 16), arr: arr.slice(0, 16),
      km: Math.round(t.summary.roadKm ?? t.summary.distanceKm ?? 0), eur: Math.round(t.summary.totalEur ?? 0),
      status: asStatus(t.status),
      // a hozzárendelt jármű neve az elsődleges; a régebbi mentéseknél a műszaki adatok alapján párosítunk
      vehicle: (t.vehicleName && fleet.some((f) => f.name === t.vehicleName) ? t.vehicleName : undefined) ?? fleetSig.get(sig(t.vehicle)) ?? (v?.weight ? `${String(v.weight).replace(".", ",")} t jármű (nincs a flottában)` : "Ismeretlen jármű"),
    });
  }
  return (
    <div className="space-y-8">
      <PageHead kicker="Heti tábla járművenként" title="Beosztás" sub="A mentett fuvarok időrendben, járművenként: melyik kamion mikor van úton, melyik szabad, és hol ütközik két fuvar. Közép-európai idő szerint, a fuvarok tervezett indulásával és érkezésével." />
      <BoardView trips={trips} fleet={fleet.map((f) => ({ name: f.name, v: f.v }))} now={cetNow()} undated={undated} />
    </div>
  );
}
