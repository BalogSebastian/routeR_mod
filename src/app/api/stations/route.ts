import type { NextRequest } from "next/server";
import { apiError, requireActive } from "@/lib/server/auth";
import { stationsIn } from "@/lib/server/pois";

/** benzinkutak a térképnézetben: ?bbox=w,s,e,n&z=…&brand=…&mask=… */
export async function GET(req: NextRequest) {
  try {
    await requireActive();
    const sp = req.nextUrl.searchParams;
    const b = (sp.get("bbox") ?? "").split(",").map(Number);
    if (b.length !== 4 || b.some((x) => !Number.isFinite(x))) return Response.json({ error: "Hibás térképnézet." }, { status: 400 });
    const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
    const data = stationsIn({
      w: clamp(b[0], -30, 60), s: clamp(b[1], 25, 75), e: clamp(b[2], -30, 60), n: clamp(b[3], 25, 75),
      zoom: clamp(Number(sp.get("z")) || 4, 2, 18), brands: sp.getAll("brand").slice(0, 40), mask: clamp(Math.trunc(Number(sp.get("mask")) || 0), 0, 4095),
    });
    return Response.json(data, { headers: { "Cache-Control": "private, max-age=3600" } });
  } catch (e) {
    return apiError(e);
  }
}
