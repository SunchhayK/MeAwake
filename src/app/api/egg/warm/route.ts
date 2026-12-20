import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { warmEgg } from "@/lib/server/room-state";
import { parseEggWarmBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const partner = await requirePartner();
    const input = parseEggWarmBody(await readJson(request, { allowEmpty: true }));
    return jsonOk(await warmEgg(partner.id, input));
  });
}
