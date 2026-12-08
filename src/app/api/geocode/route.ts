import { getUser } from "@/lib/server/auth";
import { geocodeReverse, geocodeSearch } from "@/lib/server/geocoder";
import type { NextRequest } from "next/server";

/** címkereső / visszafejtés – Photon, lassúság vagy hiba esetén Nominatim tartalék */
export async function GET(req: NextRequest) {
  { const u = await getUser(); if (!u || u.status !== "active") return Response.json({ error: "Jelentkezz be." }, { status: 401 }); }
  const lat = req.nextUrl.searchParams.get("lat");
  const lon = req.nextUrl.searchParams.get("lon");
  const q = req.nextUrl.searchParams.get("q")?.trim();
  const reverse = lat !== null && lon !== null && Number.isFinite(+lat) && Number.isFinite(+lon);
  if (!reverse && (!q || q.length < 2)) return Response.json({ results: [] });
  try {
    const results = reverse
      ? await geocodeReverse(+lat!, +lon!, !!req.nextUrl.searchParams.get("place"))
      : await geocodeSearch(q!.slice(0, 200));
    return Response.json({ results });
  } catch {
    return Response.json({ results: [], error: "Geokódoló nem érhető el" }, { status: 504 });
  }
}
