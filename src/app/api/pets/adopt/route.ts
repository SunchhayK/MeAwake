import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { adoptPet } from "@/lib/server/room-state";
import { parseAdoptPetBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const input = parseAdoptPetBody(await readJson(request));
    return jsonOk(await adoptPet(member.id, input));
  });
}
