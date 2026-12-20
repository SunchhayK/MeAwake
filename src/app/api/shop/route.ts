import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { shopAction } from "@/lib/server/room-state";
import { parseShopBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const partner = await requirePartner();
    const input = parseShopBody(await readJson(request));
    return jsonOk(await shopAction(partner.id, input));
  });
}
