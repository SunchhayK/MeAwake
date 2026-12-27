import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { movePetToRoom } from "@/lib/server/room-state";
import { parseMovePetInput } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const input = parseMovePetInput(await readJson(request));
    return jsonOk(await movePetToRoom(member.id, input.room, new Date(), input.petId));
  });
}
