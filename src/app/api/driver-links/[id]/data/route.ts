import { getDb } from "@/lib/server/models";
import { clientIp, rateLimit } from "@/lib/server/ratelimit";
import { LINK_ID } from "@/lib/app-data";

type Ctx = { params: Promise<{ id: string }> };

/** A rövid sofőr-link (/s/<id>) útvonal-adata. Belépés nélkül olvasható: a véletlen azonosító a „kulcs”. */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    if (!LINK_ID.test(id)) return Response.json({ error: "Nincs ilyen link." }, { status: 404 });
    if (!(await rateLimit(`dldata:${clientIp(req)}`, 240, 3600)).ok) return Response.json({ error: "Túl sok kérés." }, { status: 429 });
    const { DriverLink } = await getDb();
    const link = await DriverLink.findById(id).select("d").lean();
    if (!link?.d) return Response.json({ error: "Nincs ilyen link." }, { status: 404 });
    return Response.json({ d: link.d }, { headers: { "Cache-Control": "private, max-age=300" } });
  } catch {
    return Response.json({ error: "Átmeneti hiba." }, { status: 503 });
  }
}
