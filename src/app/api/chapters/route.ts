import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { startNextChapter } from "@/lib/server/room-state";
import { parseCreateChapterBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const input = parseCreateChapterBody(await readJson(request), member.timezone);
    return jsonOk(await startNextChapter(member.id, input), 201);
  });
}
