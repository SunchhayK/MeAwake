import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { getHouseTimezone, updateSettings } from "@/lib/server/room-state";
import { parseSettingsBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function PATCH(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const houseTimezone = await getHouseTimezone(member.houseId);
    const input = parseSettingsBody(await readJson(request), houseTimezone, {
      isHouseCreator: member.slug === "you",
    });
    return jsonOk(await updateSettings(member.id, input));
  });
}
