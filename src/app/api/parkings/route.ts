import { getUser } from "@/lib/server/auth";
import { overpass } from "@/lib/server/overpass";
import { hasCoverage, parkingsAlong } from "@/lib/server/parkings";
/**
 * Kamionparkolók / pihenőhelyek az útvonal megadott ablakai mentén (OSM, Overpass).
 * Bemenet: { windows: [lng,lat][][] } – minden ablak egy rövid útvonal-szakasz (a megálló előtti ~1 óra).
 */
export const maxDuration = 60;

interface El { id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }

export async function POST(req: Request) {
  { const u = await getUser(); if (!u || u.status !== "active") return Response.json({ error: "Jelentkezz be." }, { status: 401 }); }
  let body: { windows?: [number, number][][] };
  try { body = await req.json(); } catch { return Response.json({ error: "Hibás kérés." }, { status: 400 }); }
  const wins = (body.windows ?? []).filter((w) => Array.isArray(w) && w.length >= 2).slice(0, 12);
  if (!wins.length) return Response.json({ parkings: [] });
  // 1) saját, előre épített európai adatbázis: azonnali, és nem függ a nyilvános Overpass-tükröktől
  const covered = (w: [number, number][]) => hasCoverage(w[0][1], w[0][0]) && hasCoverage(w[w.length - 1][1], w[w.length - 1][0]);
  const seen = new Set<string>();
  const local = wins.filter(covered).flatMap((w) => parkingsAlong(w, 1.5)).filter((r) => {
    const key = `${r.lat}:${r.lon}`;
    return seen.has(key) ? false : (seen.add(key), true);
  }).map((r) => ({ lon: r.lon, lat: r.lat, name: r.name, truck: r.kind === "truck", capacity: r.capacity, services: r.kind === "services", fee: r.fee }));
  const rest = wins.filter((w) => !covered(w));
  if (!rest.length) return Response.json({ parkings: local }, { headers: { "Cache-Control": "private, max-age=600" } });
  // 2) lefedetlen szakaszok: élő Overpass-lekérdezés
  const parts = rest.map((w) => {
    const step = Math.max(1, Math.floor(w.length / 25));
    const pts = w.filter((_, i) => i % step === 0 || i === w.length - 1).map(([x, y]) => `${y.toFixed(5)},${x.toFixed(5)}`).join(",");
    return `nwr["amenity"="parking"]["hgv"~"^(yes|designated)$"](around:1500,${pts});
      nwr["amenity"="parking"]["parking"~"truck|hgv"](around:1500,${pts});
      nwr["highway"~"^(rest_area|services)$"]["hgv"!="no"](around:1200,${pts});`;
  });
  const q = `[out:json][timeout:40];(${parts.join("\n")});out tags center 1500;`;
  try {
    const data = await overpass<El>(q, 45000);
    const parkings = data.elements
      .map((el) => {
        const c = el.center ?? (el.lat !== undefined && el.lon !== undefined ? { lat: el.lat, lon: el.lon } : null);
        if (!c) return null;
        const t = el.tags ?? {};
        const truck = t.hgv === "yes" || t.hgv === "designated" || /truck|hgv/.test(t.parking ?? "") || !!t["capacity:hgv"];
        return {
          lon: c.lon, lat: c.lat,
          name: t.name ?? (t.highway === "services" ? "Autópálya-pihenő (szerviz)" : t.highway === "rest_area" ? "Pihenőhely" : "Kamionparkoló"),
          truck,
          capacity: t["capacity:hgv"] ?? null,
          services: t.highway === "services",
          fee: t.fee ?? null,
        };
      })
      .filter(Boolean);
    return Response.json({ parkings: [...local, ...parkings] }, { headers: { "Cache-Control": "private, max-age=600" } });
  } catch {
    // a lefedett szakaszok találatai így is használhatók
    if (local.length) return Response.json({ parkings: local, partial: true });
    return Response.json({ error: "A parkoló-adatbázis (Overpass) most nem érhető el – próbáld újra később." }, { status: 504 });
  }
}
