import { handle, jsonOk, requirePartner } from "@/lib/server/http";
import { buildRoomState, getHouseSyncState } from "@/lib/server/room-state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const { searchParams } = new URL(request.url);
    const rawToken = searchParams.get("sinceToken")?.trim() || null;
    const rawSinceRev = searchParams.get("sinceRev")?.trim() || null;
    // Only skip state rebuild on a full composite syncToken match; plain integers
    // never skip daily rollovers or 15-minute clock/weather ticks.
    const candidateToken =
      rawToken ?? (rawSinceRev && rawSinceRev.includes(":") ? rawSinceRev : null);
    if (candidateToken) {
      const sync = await getHouseSyncState(member.houseId);
      if (sync && sync.syncToken === candidateToken) {
        return jsonOk({
          unchanged: true,
          revision: sync.revision,
          syncToken: sync.syncToken,
        });
      }
    }
    return jsonOk(await buildRoomState(member.id));
  });
}
