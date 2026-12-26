/**
 * Európai benzinkutak és traffipaxok letöltése az OpenStreetMapből (Overpass), 2°-os csempékben.
 * Használat: node scripts/pois-fetch.mjs <csempe-mappa>   →   node scripts/pois-build.mjs <csempe-mappa>
 */
import fs from "node:fs";
const OUT = process.argv[2];
// több nyilvános Overpass-tükör; a letöltés megszakítható és folytatható (a kész csempéket kihagyja)
const EPS = ["https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://overpass-api.de/api/interpreter"];
const tiles = [];
for (let la = 35; la < 61; la += 2) for (let lo = -10; lo < 32; lo += 2) tiles.push([la, lo]);
const d = ([la, lo]) => Math.hypot(la + 1 - 47, (lo + 1 - 19) * 0.7);
tiles.sort((a, b) => d(a) - d(b));
const q = (s, w, n, e) => `[out:json][timeout:170];(nwr["amenity"="fuel"](${s},${w},${n},${e});node["highway"="speed_camera"](${s},${w},${n},${e});relation["type"="enforcement"]["enforcement"~"maxspeed|average_speed"](${s},${w},${n},${e}););out tags center;`;
let idx = 0, done = 0;
async function worker(id) {
  while (idx < tiles.length) {
    const [la, lo] = tiles[idx++];
    const f = `${OUT}/${la}_${lo}.json`;
    if (fs.existsSync(f)) { done++; continue; }
    let ok = false;
    for (let t = 0; t < 8 && !ok; t++) {
      const ep = EPS[(id + t) % EPS.length];
      try {
        const r = await fetch(ep, { method: "POST", body: "data=" + encodeURIComponent(q(la, lo, la + 2, lo + 2)), headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "truck-planner-poi-build/1.0", Accept: "application/json" }, signal: AbortSignal.timeout(190000) });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const j = await r.json();
        if (!Array.isArray(j.elements) || (j.remark && /error|timed out|rejected/i.test(j.remark))) throw new Error(j.remark || "nincs elements");
        fs.writeFileSync(f, JSON.stringify(j.elements));
        done++; ok = true;
        console.log(`ok ${la},${lo} n=${j.elements.length} (${done}/${tiles.length}) ${new URL(ep).host}`);
      } catch (e) {
        console.log(`retry ${la},${lo} #${t}: ${String(e.message).slice(0, 80)}`);
        await new Promise((r) => setTimeout(r, 5000 * (t + 1)));
      }
    }
    if (!ok) console.log(`FAILED ${la},${lo}`);
    await new Promise((r) => setTimeout(r, 1500));
  }
}
await Promise.all([worker(0), worker(1), worker(2)]);
console.log("FINISHED", done, "/", tiles.length);
