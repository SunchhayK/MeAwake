import { endSession } from "@/lib/auth";
import { handle, jsonOk, requirePartner } from "@/lib/server/http";
import { deleteHouseAccount } from "@/lib/server/room-state";

export const runtime = "nodejs";

export async function DELETE() {
  return handle(async () => {
    const member = await requirePartner();
    const result = await deleteHouseAccount(member.id);
    await endSession();
    return jsonOk({ ok: true, ...result });
  });
}
