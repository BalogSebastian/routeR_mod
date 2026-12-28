import { redirect } from "next/navigation";
import AdminUsers, { type AdminUser } from "@/components/app/AdminUsers";
import { PageHead } from "@/components/app/RouteNet";
import { getUser } from "@/lib/server/auth";
import { getDb } from "@/lib/server/models";
import { listSiteRequests } from "@/lib/server/site-requests";

export const metadata = { title: "Felhasználók" };

export default async function AdminPage() {
  const me = (await getUser())!;
  if (me.role !== "admin") redirect("/app");
  const { User, Trip } = await getDb();
  const [users, counts, requests] = await Promise.all([
    User.find().sort({ createdAt: -1 }).limit(500).select("-passwordHash").lean(),
    Trip.aggregate<{ _id: unknown; n: number }>([{ $group: { _id: "$userId", n: { $sum: 1 } } }]),
    // ha a weboldal adatbázisa nem érhető el, a felhasználólista attól még jelenjen meg
    listSiteRequests().catch((e) => { console.error("A tesotter.com-os kérések nem olvashatók:", (e as Error).message); return []; }),
  ]);
  const by = new Map(counts.map((c) => [String(c._id), c.n]));
  const initial: AdminUser[] = users.map((u) => ({
    id: String(u._id), name: u.name, email: u.email, company: u.company, role: u.role, status: u.status,
    createdAt: new Date(u.createdAt).toISOString(), lastLoginAt: u.lastLoginAt ? new Date(u.lastLoginAt).toISOString() : undefined, trips: by.get(String(u._id)) ?? 0,
  }));
  return (
    <div className="space-y-8">
      <PageHead kicker="Regisztrációk jóváhagyása és jogosultságok" title="Felhasználók" />
      <AdminUsers initial={initial} initialRequests={requests} me={String(me._id)} />
    </div>
  );
}
