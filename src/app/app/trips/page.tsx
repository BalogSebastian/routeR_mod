import { PageHead } from "@/components/app/RouteNet";
import TripsList from "@/components/app/TripsList";
import { tripEnds, type TripListItem } from "@/components/app/TripCard";
import { getUser } from "@/lib/server/auth";
import { getDb } from "@/lib/server/models";
import { asStatus } from "@/lib/trip-status";

export const metadata = { title: "Fuvaraim" };

export default async function TripsPage() {
  const u = (await getUser())!;
  const { Trip } = await getDb();
  const rows = await Trip.find({ userId: u._id }).sort({ updatedAt: -1 }).limit(200).select("name summary waypoints favorite updatedAt status vehicleName options.offerEur options.departure").lean();
  const trips: TripListItem[] = rows.map((t) => ({ id: String(t._id), name: t.name, updatedAt: new Date(t.updatedAt).toISOString(), summary: t.summary, favorite: !!t.favorite, ...tripEnds(t.waypoints),
    status: asStatus(t.status), vehicleName: t.vehicleName || undefined,
    offer: Number((t.options as { offerEur?: number })?.offerEur) > 0 ? Number((t.options as { offerEur?: number }).offerEur) : undefined,
    departure: typeof (t.options as { departure?: string })?.departure === "string" ? (t.options as { departure: string }).departure.slice(0, 16) : undefined,
  }));
  return (
    <div className="space-y-8">
      <PageHead kicker="Mentett útvonalak és költségek" title="Fuvaraim" />
      <TripsList initial={trips} />
    </div>
  );
}
