import { handle, jsonOk, requirePartner } from "@/lib/server/http";
import { markEvolutionSeen } from "@/lib/server/room-state";

export const runtime = "nodejs";

export async function POST() {
  return handle(async () => {
    const partner = await requirePartner();
    return jsonOk(await markEvolutionSeen(partner.id));
  });
}
