import { endSession } from "@/lib/auth";
import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { deleteHouseAccount } from "@/lib/server/room-state";
import { parseDeleteAccountBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function DELETE(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const input = parseDeleteAccountBody(await readJson(request, { allowEmpty: true }));
    const result = await deleteHouseAccount(member.id, input);
    await endSession();
    return jsonOk({ ok: true, ...result });
  });
}
