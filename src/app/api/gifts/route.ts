import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { findGift, hideGift } from "@/lib/server/room-state";
import { parseCreateGiftBody, parseFindGiftBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const input = parseCreateGiftBody(await readJson(request));
    return jsonOk(await hideGift(member.id, input), 201);
  });
}

export async function PATCH(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const { giftId } = parseFindGiftBody(await readJson(request));
    return jsonOk(await findGift(member.id, giftId));
  });
}
