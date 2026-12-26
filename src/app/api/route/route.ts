import { getUser } from "@/lib/server/auth";
import { planRoutes } from "@/lib/planner";
import { ValhallaError } from "@/lib/valhalla";
import type { RouteRequest } from "@/lib/types";
import { enableRouteCache } from "@/lib/server/routecache";

export const maxDuration = 120;

export async function POST(req: Request) {
  { const u = await getUser(); if (!u || u.status !== "active") return Response.json({ error: "Jelentkezz be." }, { status: 401 }); }
  enableRouteCache();
  let body: RouteRequest;
  try {
    body = (await req.json()) as RouteRequest;
  } catch {
    return Response.json({ error: "Hibás kérés." }, { status: 400 });
  }
  if (!Array.isArray(body.waypoints) || body.waypoints.length < 2 || body.waypoints.length > 14) {
    return Response.json({ error: "2–14 útpont szükséges." }, { status: 400 });
  }
  if (body.waypoints.some((w) => !w || !Number.isFinite(w.lat) || !Number.isFinite(w.lon))) {
    return Response.json({ error: "Hibás útpont." }, { status: 400 });
  }
  const xs = body.options?.crossings;
  if (xs !== undefined && (!Array.isArray(xs) || xs.length > 500 || xs.some((c) => !c || !Number.isFinite(c.lat) || !Number.isFinite(c.lon) || !Array.isArray(c.countries) || !Array.isArray(c.requireIn)))) {
    return Response.json({ error: "Hibás határátkelő-lista." }, { status: 400 });
  }
  const fail = (e: unknown): { error: string; status: number } => {
    if (e instanceof ValhallaError) {
      const hint =
        e.code === 442 || e.code === 171
          ? " Lehetséges ok: a jármű méretei/tömege miatt nincs engedélyezett útvonal, vagy az indulási/érkezési pont nem közelíthető meg kamionnal."
          : "";
      const busy = e.status === 429 ? " A routing-szerver most túlterhelt (sok egyidejű kérés) – próbáld újra pár másodperc múlva." : "";
      return { error: e.message + hint + busy, status: e.status };
    }
    console.error(e);
    return { error: "Váratlan hiba az útvonaltervezésben.", status: 500 };
  };

  // --- lépésenkénti válasz (NDJSON): az útvonal azonnal megjelenik, a részletek menet közben töltődnek ---
  if (req.headers.get("accept")?.includes("application/x-ndjson")) {
    const enc = new TextEncoder();
    const t0 = Date.now();
    const stream = new ReadableStream<Uint8Array>({
      async start(ctrl) {
        let open = true;
        const send = (o: unknown) => {
          if (!open) return;
          try { ctrl.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch { open = false; }
        };
        try {
          await planRoutes(body, (e) => send({ ...e, ms: Date.now() - t0 }));
        } catch (e) {
          send({ type: "error", ...fail(e) });
        } finally {
          open = false;
          try { ctrl.close(); } catch { /* a kliens már bontotta */ }
        }
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" },
    });
  }

  try {
    const { routes, exclude } = await planRoutes(body);
    return Response.json({ routes, exclude, source: "Valhalla (OpenStreetMap)" });
  } catch (e) {
    const f = fail(e);
    return Response.json({ error: f.error }, { status: f.status });
  }
}
