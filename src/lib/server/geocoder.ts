import { COUNTRY_NAMES } from "../country-names";
/**
 * Geokódolás két ingyenes, OSM-alapú forrással.
 * A Photon (komoot) az elsődleges; ha nem válaszol HEDGE_MS alatt (vagy hibát ad),
 * párhuzamosan a Nominatim is indul, és az első használható válasz nyer.
 * A nyilvános Photon időnként percekig túlterhelt (40+ mp válaszidő) – ez fedi le.
 */

export type GeoResult = { label: string; lon: number; lat: number; cc?: string };

const UA = "tesotter-routeR/1.1 (+https://router-by-tesotter.vercel.app)";
const HEDGE_MS = 1500;
const TOTAL_MS = 12000;

/* ---------- egyszerű memória-gyorsítótár (példányonként) ---------- */
const cache = new Map<string, { at: number; v: GeoResult[] }>();
const TTL = 30 * 60 * 1000;
function cached(key: string) {
  const c = cache.get(key);
  if (c && Date.now() - c.at < TTL) return c.v;
  if (c) cache.delete(key);
  return null;
}
function remember(key: string, v: GeoResult[]) {
  if (!v.length) return;
  cache.set(key, { at: Date.now(), v });
  if (cache.size > 3000) cache.delete(cache.keys().next().value as string);
}

/* ---------- Nominatim: legfeljebb ~1 kérés/mp (használati szabály) ---------- */
let nomNext = 0;
async function nomSlot(signal: AbortSignal) {
  const now = Date.now();
  const at = Math.max(now, nomNext);
  nomNext = at + 1000;
  if (at > now) {
    await new Promise<void>((res, rej) => {
      const t = setTimeout(res, at - now);
      signal.addEventListener("abort", () => { clearTimeout(t); rej(new Error("abort")); }, { once: true });
    });
  }
}

/**
 * Címforma: „irányítószám város, utca házszám, ország” – a fuvarozásban megszokott sorrend
 * (pl. „4400 Nyíregyháza, Petőfi utca 12, Magyarország”). Cég / hely neve elöl, gondolatjellel.
 */
function address(o: { name?: string | null; street?: string | null; house?: string | null; postcode?: string | null; city?: string | null; region?: string | null; cc?: string | null; country?: string | null }) {
  const street = o.street ? `${o.street}${o.house ? " " + o.house : ""}` : null;
  const city = o.city || (!o.street && o.name) || null;
  const place = [o.postcode, city].filter(Boolean).join(" ");
  const country = (o.cc && COUNTRY_NAMES[o.cc.toUpperCase()]) || o.country;
  const line = [place || null, street, !city && !o.postcode ? o.region : null, country].filter(Boolean).join(", ");
  const name = o.name && o.name !== city && o.name !== o.street && o.name !== o.postcode ? o.name : null;
  return name ? `${name} — ${line}` : line;
}
function dedupe(xs: GeoResult[]): GeoResult[] {
  const seen = new Set<string>();
  return xs.filter((x) => { const k = x.label.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

/* ---------- Photon ---------- */
type PhotonFeature = { geometry: { coordinates: [number, number] }; properties: Record<string, string> };
function fromPhoton(features: PhotonFeature[]): GeoResult[] {
  return features.map((f) => {
    const p = f.properties;
    return {
      label: address({ name: p.name, street: p.street, house: p.housenumber, postcode: p.postcode, city: p.city || p.district || p.locality, region: p.state, cc: p.countrycode, country: p.country }),
      lon: f.geometry.coordinates[0],
      lat: f.geometry.coordinates[1],
      cc: p.countrycode?.toUpperCase(),
    };
  });
}
async function photon(url: string, signal: AbortSignal): Promise<GeoResult[]> {
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal });
  if (!r.ok) throw new Error(`photon ${r.status}`);
  const j = (await r.json()) as { features?: PhotonFeature[] };
  return dedupe(fromPhoton(j.features ?? []).filter((x) => x.label));
}

/* ---------- Nominatim ---------- */
type NomItem = {
  lat: string; lon: string; name?: string; display_name?: string;
  address?: Record<string, string>;
};
function fromNominatim(items: NomItem[]): GeoResult[] {
  return items.map((it) => {
    const a = it.address ?? {};
    const city = a.city || a.town || a.village || a.municipality || a.hamlet;
    const name = it.name && it.name !== a.road && it.name !== city ? it.name : null;
    let l = address({ name, street: a.road, house: a.house_number, postcode: a.postcode, city, region: a.county || a.state, cc: a.country_code, country: a.country });
    if (!l) l = it.display_name ?? "";
    return { label: l, lon: +it.lon, lat: +it.lat, cc: a.country_code?.toUpperCase() };
  }).filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lon) && x.label);
}
async function nominatim(url: string, signal: AbortSignal): Promise<GeoResult[]> {
  await nomSlot(signal);
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "hu,en" }, signal });
  if (!r.ok) throw new Error(`nominatim ${r.status}`);
  const j = (await r.json()) as NomItem[] | NomItem | { error?: string };
  if (Array.isArray(j)) return dedupe(fromNominatim(j));
  if ("lat" in j) return fromNominatim([j as NomItem]);
  return [];
}

/* ---------- versenyeztetés ---------- */
async function race(primary: (s: AbortSignal) => Promise<GeoResult[]>, backup: (s: AbortSignal) => Promise<GeoResult[]>) {
  const ctrl = new AbortController();
  const total = setTimeout(() => ctrl.abort(), TOTAL_MS);
  try {
    return await new Promise<GeoResult[]>((resolve, reject) => {
      let pending = 2;
      let started = false;
      let fallbackEmpty: GeoResult[] | null = null;
      const done = (v: GeoResult[]) => { ctrl.abort(); resolve(v); };
      const fail = () => {
        pending--;
        if (pending === 0) fallbackEmpty ? resolve(fallbackEmpty) : reject(new Error("geocoder unavailable"));
      };
      const startBackup = () => {
        if (started) return;
        started = true;
        backup(ctrl.signal).then((v) => (v.length ? done(v) : ((fallbackEmpty = v), fail())), (e) => { if (!ctrl.signal.aborted) console.warn("[geocode] tartalék hiba:", String(e)); fail(); });
      };
      const hedge = setTimeout(startBackup, HEDGE_MS);
      primary(ctrl.signal).then(
        (v) => {
          if (v.length) { clearTimeout(hedge); done(v); }
          else { fallbackEmpty = v; fail(); startBackup(); }
        },
        (e) => { if (!ctrl.signal.aborted) console.warn("[geocode] Photon hiba:", String(e)); fail(); startBackup(); },
      );
    });
  } finally {
    clearTimeout(total);
  }
}

export async function geocodeSearch(q: string): Promise<GeoResult[]> {
  const key = `s:${q.toLowerCase()}`;
  const hit = cached(key);
  if (hit) return hit;
  const enc = encodeURIComponent(q);
  const v = await race(
    (s) => photon(`https://photon.komoot.io/api/?q=${enc}&limit=8`, s),
    (s) => nominatim(`https://nominatim.openstreetmap.org/search?q=${enc}&format=jsonv2&addressdetails=1&limit=6`, s),
  );
  // házszámos keresésnél a tiszta cím kerül előre (az ugyanott lévő cégek / helyek utána), legfeljebb 7 találat
  const plain = v.filter((x) => !x.label.includes(" — "));
  const named = v.filter((x) => x.label.includes(" — "));
  // ha a címen csak cégek / helyek vannak, a puszta cím is választható (az első ilyen találat helyén)
  if (/\d/.test(q) && !plain.length && named.length) plain.push({ ...named[0], label: named[0].label.split(" — ").slice(1).join(" — ") });
  const out = (/\d/.test(q) ? [...plain, ...named] : v).slice(0, 7);
  remember(key, out);
  return out;
}

export async function geocodeReverse(lat: number, lon: number, placeOnly = false): Promise<GeoResult[]> {
  const key = `r:${lat.toFixed(5)},${lon.toFixed(5)}:${placeOnly ? 1 : 0}`;
  const hit = cached(key);
  if (hit) return hit;
  const v = await race(
    (s) => photon(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}${placeOnly ? "&layer=city&layer=locality" : ""}`, s),
    (s) => nominatim(`https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=jsonv2&addressdetails=1&zoom=${placeOnly ? 10 : 18}`, s),
  );
  remember(key, v);
  return v;
}
