import FuelManager from "@/components/app/FuelManager";
import { PageHead } from "@/components/app/RouteNet";
import { getUser } from "@/lib/server/auth";
import { readFuelPrefs } from "@/lib/server/fuelprefs";
import { brandList, poiCounts } from "@/lib/server/pois";

export const metadata = { title: "Tankolás" };

export default async function FuelPage() {
  const u = (await getUser())!;
  const prefs = await readFuelPrefs(u._id);
  return (
    <div className="space-y-8">
      <PageHead kicker="Saját kutak és kútláncok" title="Tankolás" sub="Jelöld meg a térképen, hol szoktál tankolni. A tervező ezeknél a kutaknál tervezi a tankolást, és az áraikkal számolja a fuvar költségét – fuvaronként bármikor átírhatod." />
      <FuelManager initial={prefs} brands={brandList.filter(([, n]) => n >= 15)} total={poiCounts.fuel} built={poiCounts.built} />
    </div>
  );
}
