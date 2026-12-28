import { apiError, requireAdmin } from "@/lib/server/auth";
import { listSiteRequests } from "@/lib/server/site-requests";

export async function GET() {
  try {
    await requireAdmin();
    return Response.json({ requests: await listSiteRequests() }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return apiError(e);
  }
}
