import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { connect } from "./db";
import { setSharedCache } from "../valhalla";

/**
 * Közös (minden felhasználónak és minden szerverpéldánynak) gyorsítótár az útvonaltervező szerver válaszaihoz.
 * A nyilvános szerver másodpercenként egy kérést enged: ha egy útvonalat (ugyanazzal a járművel) valaki már
 * megtervezett, a következő tervezés a válaszokat innen kapja, a külső szerver megkérdezése nélkül.
 *
 * Rögzített méretű (capped) gyűjtemény: ha megtelik, a legrégebbi bejegyzések maguktól kiesnek, így az
 * adatbázis nem nő korlátlanul. A válaszok tömörítve tárolódnak; MAX_AGE-nél régebbit nem használunk fel
 * (a térképadat frissülhet).
 */
const NAME = "routecache";
const SIZE = 192 * 1024 * 1024;
const MAX_AGE = 3 * 24 * 3600_000;
const MAX_DOC = 3 * 1024 * 1024;

type Doc = { _id: string; z: Buffer; at: Date };
let ready: Promise<import("mongodb").Collection<Doc> | null> | null = null;

function coll() {
  return (ready ??= (async () => {
    try {
      const c = await connect();
      const db = c.db;
      if (!db) return null;
      await db.createCollection(NAME, { capped: true, size: SIZE }).catch(() => {});
      return db.collection<Doc>(NAME);
    } catch {
      ready = null;
      return null;
    }
  })());
}

const id = (k: string) => createHash("sha256").update(k).digest("base64url");
const within = <T>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

let on = false;
/** bekapcsolja a közös gyorsítótárat (csak szerveren, ha van adatbázis) */
export function enableRouteCache() {
  if (on || !(process.env.ROUTER_MONGODB_URI ?? process.env.MONGODB_URI) || process.env.ROUTER_SHARED_CACHE === "0") return;
  on = true;
  setSharedCache({
    get: (k) => within((async () => {
      const c = await coll();
      const d = c && (await c.findOne({ _id: id(k) }));
      if (!d || Date.now() - d.at.getTime() > MAX_AGE) return undefined;
      const buf = Buffer.isBuffer(d.z) ? d.z : Buffer.from((d.z as unknown as { buffer: Uint8Array }).buffer);
      return JSON.parse(gunzipSync(buf).toString("utf8")) as unknown;
    })().catch(() => undefined), 700, undefined),
    set: async (k, v) => {
      try {
        const z = gzipSync(JSON.stringify(v));
        if (z.length > MAX_DOC) return;
        const c = await coll();
        // capped gyűjteményben nincs módosítás: a már meglévő (nem lejárt) kulcsot a duplikált-kulcs hiba jelzi, az nem baj
        await c?.insertOne({ _id: id(k), z, at: new Date() });
      } catch { /* a gyorsítótár hibája soha nem állíthatja meg a tervezést */ }
    },
  });
}
