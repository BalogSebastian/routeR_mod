import { z } from "zod";
import { apiError, requireAdmin } from "@/lib/server/auth";
import { approveSiteRequest, dismissSiteRequest } from "@/lib/server/site-requests";

const schema = z.object({ action: z.enum(["approve", "dismiss"]) });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin();
    const { id } = await params;
    const { action } = schema.parse(await req.json().catch(() => ({})));
    if (action === "dismiss") {
      await dismissSiteRequest(id, admin.email);
      return Response.json({ ok: true });
    }
    const r = await approveSiteRequest(id, admin.email);
    return Response.json({ ok: true, mailed: r.mailed, mailError: r.error });
  } catch (e) {
    return apiError(e);
  }
}
