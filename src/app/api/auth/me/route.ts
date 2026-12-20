import { handle, jsonOk, requirePartner } from "@/lib/server/http";
import { getPartnerSummary } from "@/lib/server/room-state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return handle(async () => {
    const partner = await requirePartner();
    return jsonOk({ partner: await getPartnerSummary(partner) });
  });
}
