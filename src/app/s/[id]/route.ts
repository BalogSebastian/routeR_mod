import { LINK_ID } from "@/lib/app-data";

type Ctx = { params: Promise<{ id: string }> };

/** Rövid sofőr-link: /s/<id> → a sofőr-oldal (az útvonal-adatot az oldal a szerverről tölti be). */
export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  const url = new URL(req.url);
  const to = new URL("/sofor", url.origin);
  if (LINK_ID.test(id)) to.searchParams.set("l", id);
  if (url.searchParams.get("play") === "1") to.searchParams.set("play", "1");
  return Response.redirect(to, 307);
}
