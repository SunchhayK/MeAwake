import { handle, jsonOk, requirePartner } from "@/lib/server/http";
import { getMemories } from "@/lib/server/room-state";
import { parseMemoriesQuery } from "@/lib/server/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const { searchParams } = new URL(request.url);
    const query = parseMemoriesQuery(searchParams);
    return jsonOk(await getMemories(member.id, query));
  });
}
