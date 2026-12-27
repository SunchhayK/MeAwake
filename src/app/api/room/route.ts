import { handle, jsonOk, requirePartner } from "@/lib/server/http";
import { buildRoomState, getHouseRevision } from "@/lib/server/room-state";
import { parseSinceRev } from "@/lib/server/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const { searchParams } = new URL(request.url);
    const sinceRev = parseSinceRev(searchParams);
    if (sinceRev !== null) {
      const revision = await getHouseRevision(member.houseId);
      if (revision !== null && revision === sinceRev) {
        return jsonOk({ unchanged: true, revision });
      }
    }
    return jsonOk(await buildRoomState(member.id));
  });
}
