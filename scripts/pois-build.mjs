/**
 * Európai benzinkút- és traffipax-adatbázis építése az Overpass-csempékből (OpenStreetMap, ODbL).
 * Letöltés:  node scripts/pois-fetch.mjs <csempe-mappa>
 * Építés:    node scripts/pois-build.mjs <csempe-mappa>
 * Kimenet:   src/data/pois.json
 *   brands: márkanevek (index szerint)
 *   fuel:   [lat, lon, márka-index (-1 = nincs), jelzők, név]
 *   cams:   [lat, lon, sebességhatár (0 = ismeretlen), fajta (0 fix, 1 szakaszmérés)]
 * Jelzők (bit): 1 kamionos · 2 AdBlue · 4 LNG · 8 CNG · 16 éjjel-nappal · 32 DKV · 64 UTA · 128 egyéb flottakártya · 256 automata
 */
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
if (!dir) { console.error("Add meg a csempe-mappát."); process.exit(1); }

/** ismert márkák: [megjelenített név, minta (ékezet nélküli kisbetűs szövegre)] – a sorrend számít */
const KNOWN = [
  ["MOL", /^mol\b|\bmol (nyrt|romania|slovenija|ceska|cesko)|^mol$/], ["Slovnaft", /slovnaft/], ["INA", /^ina\b/], ["Tifon", /tifon/],
  ["OMV", /^omv\b/], ["Avanti", /^avanti\b/], ["Petrom", /petrom\b/], ["Shell", /shell/], ["BP", /^bp\b/], ["Aral", /^aral\b/],
  ["Esso", /^esso\b/], ["TotalEnergies", /^total\b|totalenergies|total access/], ["Eni", /^eni\b|^agip\b|agip|enilive/], ["Orlen", /orlen|^benzina\b|^star\b/],
  ["Lukoil", /lukoil/], ["Avia", /^avia\b/], ["Q8", /^q8\b|q8easy/], ["Circle K", /circle ?k/], ["JET", /^jet\b/], ["Tamoil", /tamoil/],
  ["Repsol", /repsol/], ["Cepsa", /cepsa|moeve/], ["Galp", /^galp\b/], ["Texaco", /texaco/], ["Petrol", /^petrol\b(?! station)/], ["Rompetrol", /rompetrol/],
  ["AS 24", /^as ?24\b/], ["IDS", /^ids\b/], ["Gazprom", /gazprom/], ["NIS Petrol", /^nis\b/], ["EKO", /^eko\b/], ["Crodux", /crodux/],
  ["Turmöl", /turmol/], ["Eurotruck", /eurotruck/], ["Diesel 24", /diesel ?24/], ["BayWa", /baywa/], ["HEM", /^hem\b/], ["Agip", /^agip\b/],
  ["IP", /^ip\b|italiana petroli|^api\b/], ["Esso Express", /esso express/], ["Intermarché", /intermarche/], ["Leclerc", /leclerc/], ["Carrefour", /carrefour/],
  ["Auchan", /auchan/], ["Tesco", /^tesco\b/], ["Moya", /^moya\b/], ["Amic", /^amic\b/], ["Neste", /^neste\b/], ["St1", /^st1\b/], ["Preem", /^preem\b/],
  ["OKQ8", /^okq8\b|^ok\b/], ["Uno-X", /uno-?x/], ["Tankpool24", /tankpool/], ["Westfalen", /westfalen/], ["Raiffeisen", /raiffeisen/], ["Oil!", /^oil!?$/],
  ["Socar", /socar/], ["Migrol", /migrol/], ["Agrola", /agrola/], ["Oplus", /^oplus\b/], ["Mobil Petrol", /mobil petrol/], ["Envi", /^envi\b/],
];
const norm = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const yes = (v) => v === "yes" || v === "designated" || v === "only";
const r5 = (x) => Math.round(x * 1e5) / 1e5;

const seen = new Set();
const fuelRaw = [];
const camRaw = [];
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json") && /^-?\d+_-?\d+\.json$/.test(x))) {
  for (const el of JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))) {
    const c = el.center ?? (el.lat !== undefined ? { lat: el.lat, lon: el.lon } : null);
    if (!c) continue;
    const key = `${el.type}${el.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const t = el.tags ?? {};
    if (t.amenity === "fuel") {
      if (t.access === "private" || t.access === "no" || t.disused === "yes" || t.abandoned === "yes") continue;
      // csak hajóknak / repülőknek szóló kút nem kell
      if ((t.boat === "yes" || t["fuel:avgas"] === "yes" || t.seamark_type) && t.motorcar !== "yes" && t.hgv !== "yes" && !t["fuel:diesel"]) continue;
      if (t["fuel:diesel"] === "no" && t["fuel:HGV_diesel"] !== "yes") continue;
      let flags = 0;
      if (yes(t.hgv) || t["fuel:HGV_diesel"] === "yes") flags |= 1;
      if (t["fuel:adblue"] === "yes") flags |= 2;
      if (t["fuel:lng"] === "yes") flags |= 4;
      if (t["fuel:cng"] === "yes") flags |= 8;
      if (/^24\/7/.test(t.opening_hours ?? "")) flags |= 16;
      if (t["payment:dkv"] === "yes") flags |= 32;
      if (t["payment:uta"] === "yes") flags |= 64;
      if (["routex", "eurowag", "as24", "e100", "ids", "fuel_cards", "fuel_card", "logpay", "morgan_fuels"].some((k) => t[`payment:${k}`] === "yes")) flags |= 128;
      if (t.automated === "yes" || t.self_service === "only") flags |= 256;
      fuelRaw.push({ lat: r5(c.lat), lon: r5(c.lon), raw: (t.brand ?? t.operator ?? t.name ?? "").trim(), name: (t.name ?? "").trim(), flags });
    } else if (t.highway === "speed_camera") {
      camRaw.push({ lat: r5(c.lat), lon: r5(c.lon), v: parseInt(t.maxspeed ?? t["maxspeed:hgv"] ?? "0", 10) || 0, kind: 0 });
    } else if (t.type === "enforcement") {
      camRaw.push({ lat: r5(c.lat), lon: r5(c.lon), v: parseInt(t.maxspeed ?? "0", 10) || 0, kind: t.enforcement === "average_speed" ? 1 : 0, rel: true });
    }
  }
}

// márkák: ismert minta → kanonikus név; egyébként a gyakori (≥ 25) nyers márkanév megmarad
const canon = (raw) => { const n = norm(raw); if (!n) return ""; for (const [name, re] of KNOWN) if (re.test(n)) return name; return null; };
const freq = new Map();
for (const s of fuelRaw) { s.brand = canon(s.raw); if (s.brand === null) freq.set(s.raw, (freq.get(s.raw) ?? 0) + 1); }
const brands = [];
const bIdx = new Map();
const idx = (name) => { if (!bIdx.has(name)) { bIdx.set(name, brands.length); brands.push(name); } return bIdx.get(name); };
for (const [name] of KNOWN) idx(name);
const fuel = fuelRaw.map((s) => {
  let b = -1;
  if (s.brand) b = idx(s.brand);
  else if (s.brand === null && freq.get(s.raw) >= 25 && s.raw.length <= 24) b = idx(s.raw);
  // a név csak akkor kell, ha többet mond a márkánál
  const name = b >= 0 && norm(s.name).startsWith(norm(brands[b]).slice(0, 4)) && s.name.length < brands[b].length + 4 ? "" : s.name.slice(0, 48);
  return [s.lat, s.lon, b, s.flags, name];
});

// traffipaxok: az enforcement-reláció és a hozzá tartozó kamera-pont ne szerepeljen kétszer (60 m-en belül)
const cell = (la, lo) => `${Math.floor(la * 500)}:${Math.floor(lo * 500)}`;
const camGrid = new Map();
const cams = [];
for (const c of camRaw.sort((a, b) => (a.rel ? 1 : 0) - (b.rel ? 1 : 0))) {
  let dup = false;
  if (c.rel) {
    const cy = Math.floor(c.lat * 500), cx = Math.floor(c.lon * 500);
    for (let dy = -1; dy <= 1 && !dup; dy++) for (let dx = -1; dx <= 1 && !dup; dx++) {
      for (const o of camGrid.get(`${cy + dy}:${cx + dx}`) ?? []) {
        if (Math.hypot((o.lat - c.lat) * 110570, (o.lon - c.lon) * 111320 * Math.cos((c.lat * Math.PI) / 180)) < 60) {
          dup = true;
          if (c.kind === 1) o.row[3] = 1;
          if (!o.row[2] && c.v) o.row[2] = c.v;
          break;
        }
      }
    }
  }
  if (dup) continue;
  const row = [c.lat, c.lon, c.v, c.kind];
  cams.push(row);
  const k = cell(c.lat, c.lon);
  (camGrid.get(k) ?? camGrid.set(k, []).get(k)).push({ lat: c.lat, lon: c.lon, row });
}

fs.writeFileSync(new URL("../src/data/pois.json", import.meta.url), JSON.stringify({ built: new Date().toISOString().slice(0, 10), brands, fuel, cams }));
const top = [...fuel.reduce((m, r) => m.set(r[2], (m.get(r[2]) ?? 0) + 1), new Map())].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([i, n]) => `${i < 0 ? "(nincs)" : brands[i]} ${n}`);
console.log(fuel.length, "kút,", cams.length, "traffipax,", brands.length, "márka");
console.log("kamionos:", fuel.filter((r) => r[3] & 1).length, "AdBlue:", fuel.filter((r) => r[3] & 2).length, "LNG:", fuel.filter((r) => r[3] & 4).length, "szakaszmérés:", cams.filter((r) => r[3] === 1).length);
console.log(top.join(" · "));
