import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { updateSettings } from "@/lib/server/room-state";
import { parseSettingsBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function PATCH(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const input = parseSettingsBody(await readJson(request), member.timezone);
    return jsonOk(await updateSettings(member.id, input));
  });
}
