import { authenticatePartner, startSession } from "@/lib/auth";
import { handle, jsonError, jsonOk, readJson } from "@/lib/server/http";
import { getPartnerSummary, markPartnerSeen } from "@/lib/server/room-state";
import { parseLoginBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const { slug, passcode } = parseLoginBody(await readJson(request));
    const partner = await authenticatePartner(slug, passcode);
    if (!partner) return jsonError(401, "That passcode didn't match. Try again.");

    const now = new Date();
    await startSession(partner);
    await markPartnerSeen(partner.id, now);
    return jsonOk({ partner: await getPartnerSummary({ ...partner, lastSeenAt: now }, now) });
  });
}
