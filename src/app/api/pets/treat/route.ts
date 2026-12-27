import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { handleTreatAction } from "@/lib/server/room-state";
import { parseTreatBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const input = parseTreatBody(await readJson(request));
    return jsonOk(await handleTreatAction(member.id, input));
  });
}
