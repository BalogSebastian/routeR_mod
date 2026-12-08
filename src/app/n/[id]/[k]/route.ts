import { getDb } from "@/lib/server/models";
import { clientIp, rateLimit } from "@/lib/server/ratelimit";
import { decodeTrip, googleLinks } from "@/lib/navlinks";
import { LINK_ID } from "@/lib/app-data";

type Ctx = { params: Promise<{ id: string; k: string }> };

/**
 * Rövid navigációs link: /n/<id>/<szakasz> → a Google Maps navigáció az adott szakaszra
 * (a megállókkal és irányító pontokkal). Hiba esetén a sofőr-oldalra visz.
 */
export async function GET(req: Request, { params }: Ctx) {
  const { id, k } = await params;
  const origin = new URL(req.url).origin;
  const fallback = () => Response.redirect(new URL(LINK_ID.test(id) ? `/sofor?l=${id}` : "/sofor", origin), 307);
  try {
    if (!LINK_ID.test(id)) return fallback();
    if (!(await rateLimit(`dlnav:${clientIp(req)}`, 240, 3600)).ok) return fallback();
    const { DriverLink } = await getDb();
    const link = await DriverLink.findById(id).select("d").lean();
    if (!link?.d) return fallback();
    const trip = await decodeTrip(link.d);
    const links = googleLinks(trip.p);
    const n = Math.max(1, Math.min(links.length, Number(k) || 1));
    const url = links[n - 1]?.url;
    return url ? Response.redirect(url, 302) : fallback();
  } catch {
    return fallback();
  }
}
