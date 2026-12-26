import { getUser } from "@/lib/server/auth";
import { poisAlong } from "@/lib/server/pois";

/**
 * Benzinkutak és traffipaxok az útvonal mentén (saját, előre épített európai adatbázisból – azonnali).
 * Bemenet: { line: [lng,lat][] } – az útvonal (ritkított) pontjai.
 */
export async function POST(req: Request) {
  { const u = await getUser(); if (!u || u.status !== "active") return Response.json({ error: "Jelentkezz be." }, { status: 401 }); }
  let body: { line?: [number, number][] };
  try { body = await req.json(); } catch { return Response.json({ error: "Hibás kérés." }, { status: 400 }); }
  const line = (body.line ?? []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).slice(0, 60000);
  if (line.length < 2) return Response.json({ fuel: [], cams: [], parks: [], built: "" });
  // kutak 2 km-ig (a kliens szűr tovább), traffipaxok az út 45 m-es sávjában
  return Response.json(poisAlong(line, 2, 0.045), { headers: { "Cache-Control": "private, max-age=600" } });
}
