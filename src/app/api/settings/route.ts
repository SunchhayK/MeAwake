import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { updateSettings } from "@/lib/server/room-state";
import { parseSettingsBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function PATCH(request: Request) {
  return handle(async () => {
    const partner = await requirePartner();
    const input = parseSettingsBody(await readJson(request));
    return jsonOk(await updateSettings(partner.id, input));
  });
}
