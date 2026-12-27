import { apiError, requireActive } from "@/lib/server/auth";
import { fuelPrefsBody, readFuelPrefs } from "@/lib/server/fuelprefs";
import { getDb } from "@/lib/server/models";

/** a felhasználó megszokott kútjai, kútláncai és a tankolási terv beállításai */
export async function GET() {
  try {
    const u = await requireActive();
    return Response.json({ prefs: await readFuelPrefs(u._id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return apiError(e);
  }
}

export async function PUT(req: Request) {
  try {
    const u = await requireActive();
    const fuel = fuelPrefsBody.parse(await req.json().catch(() => ({})));
    const { Settings } = await getDb();
    await Settings.updateOne({ userId: u._id }, { $set: { fuel } }, { upsert: true });
    return Response.json({ prefs: fuel });
  } catch (e) {
    return apiError(e);
  }
}
