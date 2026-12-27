import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { getHouseTimezone, startNextChapter } from "@/lib/server/room-state";
import { parseCreateChapterBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const houseTimezone = await getHouseTimezone(member.houseId);
    const input = parseCreateChapterBody(await readJson(request), houseTimezone);
    return jsonOk(await startNextChapter(member.id, input), 201);
  });
}
