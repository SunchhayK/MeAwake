import { handle, jsonOk, requirePartner } from "@/lib/server/http";
import { getHouseWeather } from "@/lib/server/room-state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return handle(async () => {
    const member = await requirePartner();
    return jsonOk(await getHouseWeather(member.id));
  });
}
