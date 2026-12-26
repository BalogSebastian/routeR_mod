import { redirect } from "next/navigation";
import { hashToken, startSession } from "@/lib/server/auth";
import { getDb } from "@/lib/server/models";
import { clientIp, rateLimit } from "@/lib/server/ratelimit";

/**
 * Belépés nélküli hozzáférés: /go/<token> megnyitásakor a link tulajdonosa be van léptetve
 * (jelszó nélkül), és az irányítópultra kerül. A link bármikor újra használható,
 * visszavonható (accesslinks.revokedAt), és letiltott / nem aktív fiókra nem működik.
 */
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const bad = () => new Response("A hozzáférési link érvénytelen vagy visszavonták.", { status: 404, headers: { "cache-control": "no-store" } });

  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return bad();
  const rl = await rateLimit(`go:ip:${clientIp(req)}`, 40, 900);
  if (!rl.ok) return new Response("Túl sok próbálkozás, várj néhány percet.", { status: 429 });

  const { AccessLink, User } = await getDb();
  const link = await AccessLink.findOne({ tokenHash: hashToken(token), revokedAt: { $exists: false } }).lean();
  if (!link) return bad();
  const user = await User.findById(link.userId).lean();
  if (!user || user.status !== "active") return bad();

  await Promise.all([
    AccessLink.updateOne({ _id: link._id }, { $set: { lastUsedAt: new Date() }, $inc: { uses: 1 } }),
    User.updateOne({ _id: user._id }, { lastLoginAt: new Date() }),
  ]);
  await startSession(user);
  redirect("/app");
}
