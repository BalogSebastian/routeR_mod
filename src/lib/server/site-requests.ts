import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { ApiError, hashPassword, hashToken } from "./auth";
import { connect } from "./db";
import { sendInvite } from "./mail";
import { getDb } from "./models";

/**
 * A tesotter.com hozzáférés-kérő űrlapjáról érkező routeR-kérések.
 * Ezek a weboldal adatbázisában (betarequests) vannak, nem a routeR-ben: az érdeklődő ott
 * nem ad meg jelszót, ezért nincs routeR-fiókja. Jóváhagyáskor itt jön létre a fiók,
 * és a felhasználó egy jelszó-beállító linket kap.
 */
const SITE_DB = process.env.SITE_DB_NAME || "tesotterdev";
const INVITE_DAYS = 7;

export interface SiteRequest { id: string; name: string; email: string; company?: string; phone?: string; message?: string; createdAt: string }

interface Row { _id: mongoose.Types.ObjectId; email?: string; name?: string; companyName?: string; phone?: string; message?: string; products?: string[]; createdAt?: Date; routerState?: string }

async function col() {
  const c = await connect();
  return c.useDb(SITE_DB, { useCache: true }).collection<Row>("betarequests");
}

/** a még el nem bírált routeR-kérések (akinek már van routeR-fiókja, az a felhasználók között látszik) */
export async function listSiteRequests(): Promise<SiteRequest[]> {
  const [rows, { User }] = await Promise.all([
    (await col()).find({ products: "router", routerState: { $exists: false } }).sort({ createdAt: -1 }).limit(200).toArray(),
    getDb(),
  ]);
  const emails = rows.map((r) => (r.email ?? "").toLowerCase()).filter(Boolean);
  const have = new Set((await User.find({ email: { $in: emails } }).select("email").lean()).map((u) => u.email));
  return rows.filter((r) => r.email && !have.has(r.email.toLowerCase())).map((r) => ({
    id: String(r._id), name: r.name || r.companyName || r.email!, email: r.email!.toLowerCase(), company: r.companyName || undefined,
    phone: r.phone || undefined, message: r.message || undefined, createdAt: new Date(r.createdAt ?? Date.now()).toISOString(),
  }));
}

async function mark(row: Row, state: "approved" | "dismissed", by: string) {
  const set: Record<string, unknown> = { routerState: state, routerAt: new Date(), routerBy: by };
  // ha csak a routeR-t kérte, a weboldali kérés egésze is lezárul
  if (state === "approved" && row.products?.length === 1) set.status = "approved";
  await (await col()).updateOne({ _id: row._id }, { $set: set });
}

async function find(id: string) {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new ApiError(404, "Nincs ilyen kérés.");
  const row = await (await col()).findOne({ _id: new mongoose.Types.ObjectId(id), products: "router" });
  if (!row?.email) throw new ApiError(404, "Nincs ilyen kérés.");
  return row;
}

/** jóváhagyás: aktív routeR-fiók + jelszó-beállító link e-mailben */
export async function approveSiteRequest(id: string, by: string): Promise<{ mailed: boolean; error?: string }> {
  const row = await find(id);
  const email = row.email!.toLowerCase();
  const name = (row.name || row.companyName || email).trim().slice(0, 80);
  const { User, ResetToken } = await getDb();
  if (await User.exists({ email })) {
    await mark(row, "approved", by);
    throw new ApiError(409, "Ezzel az e-mail címmel már van routeR-fiók: a felhasználók között találod.");
  }
  const user = await User.create({
    name, email, company: row.companyName || undefined, phone: row.phone || undefined,
    // véletlen jelszó: belépni csak a levélben kapott linken beállított jelszóval lehet
    passwordHash: await hashPassword(randomBytes(32).toString("base64url")),
    role: "user", status: "active", approvedAt: new Date(),
  });
  const token = randomBytes(32).toString("base64url");
  await ResetToken.create({ userId: user._id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) });
  await mark(row, "approved", by);
  const r = await sendInvite(email, name, token, INVITE_DAYS);
  return { mailed: r.ok, error: r.error };
}

/** elvetés: levél nem megy ki, a kérés csak eltűnik a listáról */
export async function dismissSiteRequest(id: string, by: string) {
  await mark(await find(id), "dismissed", by);
}
