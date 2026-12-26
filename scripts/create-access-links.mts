/**
 * Jelszó nélküli hozzáférési linkek létrehozása.
 * Használat: npx tsx --env-file=.env.local scripts/create-access-links.mts a@ceg.hu b@ceg.hu ...
 *
 * Minden címhez létrehoz egy aktív, "user" szerepű fiókot (ha még nincs), kiad egy új linket,
 * és a korábbi linkjeit visszavonja. A nyers token csak itt, a kimeneten látszik — az adatbázisban csak a hash-e van.
 * Visszavonás: a linkhez tartozó accesslinks dokumentumban revokedAt beállítása (vagy újragenerálás).
 */
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";

const emails = process.argv.slice(2).map((e) => e.trim().toLowerCase()).filter(Boolean);
if (!emails.length) { console.error("Adj meg legalább egy e-mail címet."); process.exit(1); }
const uri = process.env.ROUTER_MONGODB_URI ?? process.env.MONGODB_URI;
if (!uri) { console.error("ROUTER_MONGODB_URI hiányzik."); process.exit(1); }
const site = (process.env.SITE_URL || "https://router-by-tesotter.vercel.app").replace(/\/$/, "");

const c = await mongoose.createConnection(uri, { dbName: process.env.ROUTER_DB_NAME || "routeR", serverSelectionTimeoutMS: 8000 }).asPromise();
const users = c.collection("users");
const links = c.collection("accesslinks");

for (const email of emails) {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { console.error(`✗ Érvénytelen cím: ${email}`); continue; }
  let user = await users.findOne({ email });
  if (!user) {
    const name = email.split("@")[0].replace(/[._-]+/g, " ");
    // véletlen jelszó: a fiókba csak a linkkel lehet belépni (jelszó-visszaállítással később beállítható)
    const passwordHash = await bcrypt.hash(randomBytes(32).toString("hex"), 12);
    const now = new Date();
    const r = await users.insertOne({ email, name, passwordHash, role: "user", status: "active", sessionVersion: 0, createdAt: now, approvedAt: now });
    user = await users.findOne({ _id: r.insertedId });
    console.log(`+ fiók létrehozva: ${email}`);
  } else if (user.status !== "active") {
    await users.updateOne({ _id: user._id }, { $set: { status: "active", approvedAt: new Date() } });
    console.log(`~ fiók aktiválva: ${email}`);
  }
  const token = randomBytes(32).toString("base64url");
  await links.updateMany({ userId: user!._id, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
  await links.insertOne({ userId: user!._id, tokenHash: createHash("sha256").update(token).digest("hex"), label: "link", uses: 0, createdAt: new Date() });
  console.log(`${email}\n  ${site}/go/${token}\n`);
}
await c.close();
