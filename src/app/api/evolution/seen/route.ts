import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { markEvolutionSeen } from "@/lib/server/room-state";
import { asBody, isUuid } from "@/lib/server/validation";
import { badRequest } from "@/lib/server/errors";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const raw = await readJson(request, { allowEmpty: true });
    let petId: string | undefined;
    if (raw && typeof raw === "object" && Object.keys(raw).length > 0) {
      const body = asBody(raw);
      if (body.petId !== undefined && body.petId !== null) {
        if (!isUuid(body.petId)) throw badRequest("petId must be a valid id.");
        petId = body.petId;
      }
    }
    return jsonOk(await markEvolutionSeen(member.id, new Date(), petId));
  });
}
