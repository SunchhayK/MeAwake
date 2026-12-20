import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { answerPrompt } from "@/lib/server/room-state";
import { parsePromptAnswerBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const partner = await requirePartner();
    const input = parsePromptAnswerBody(await readJson(request));
    return jsonOk(await answerPrompt(partner.id, input));
  });
}
