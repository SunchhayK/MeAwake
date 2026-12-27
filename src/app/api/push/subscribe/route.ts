import { handle, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { isWebPushConfigured, parsePushSubscription } from "@/lib/server/push";
import { updatePushSubscription } from "@/lib/server/room-state";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const subscription = parsePushSubscription(await readJson(request));
    await updatePushSubscription(member.id, subscription);
    return jsonOk({ ok: true, configured: isWebPushConfigured() });
  });
}

export async function DELETE() {
  return handle(async () => {
    const member = await requirePartner();
    await updatePushSubscription(member.id, null);
    return jsonOk({ ok: true });
  });
}
