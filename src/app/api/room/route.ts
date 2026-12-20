import { handle, jsonOk, requirePartner } from "@/lib/server/http";
import { buildRoomState } from "@/lib/server/room-state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return handle(async () => {
    const partner = await requirePartner();
    return jsonOk(await buildRoomState(partner.id));
  });
}
