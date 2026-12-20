import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { logActivity } from "@/lib/server/room-state";
import { parseActivityBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const partner = await requirePartner();
    const input = parseActivityBody(await readJson(request));
    return jsonOk(await logActivity(partner.id, input));
  });
}
