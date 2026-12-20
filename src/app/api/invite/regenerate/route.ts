import type { RegenerateInviteResponse } from "@/lib/api-types";
import { handle, jsonOk, requirePartner } from "@/lib/server/http";
import { regenerateInvite } from "@/lib/server/onboarding";

export const runtime = "nodejs";

export async function POST() {
  return handle(async () => {
    const partner = await requirePartner();
    return jsonOk<RegenerateInviteResponse>(await regenerateInvite(partner));
  });
}
