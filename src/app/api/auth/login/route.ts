import { authenticatePartner, startSession } from "@/lib/auth";
import { handle, jsonError, jsonOk, readJson } from "@/lib/server/http";
import {
  checkRateLimit,
  clearRateLimit,
  clientIpFromHeaders,
  recordFailedAttempt,
} from "@/lib/server/rate-limit";
import { getPartnerSummary, markPartnerSeen } from "@/lib/server/room-state";
import { parseLoginBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const { houseId, slug, passcode } = parseLoginBody(await readJson(request));
    const ip = clientIpFromHeaders(request.headers);
    const rateKey = `login:${ip}:${houseId ?? "default"}:${slug}`;
    const limit = checkRateLimit(rateKey);
    if (!limit.allowed) {
      return jsonError(
        429,
        `Too many sign-in attempts. Try again in ${limit.retryAfterSeconds}s.`,
        { "Retry-After": String(limit.retryAfterSeconds) },
        { retryAfterSeconds: limit.retryAfterSeconds },
      );
    }

    const member = await authenticatePartner(slug, passcode, houseId);
    if (!member) {
      const updated = recordFailedAttempt(rateKey);
      if (!updated.allowed) {
        return jsonError(
          429,
          `Too many sign-in attempts. Try again in ${updated.retryAfterSeconds}s.`,
          { "Retry-After": String(updated.retryAfterSeconds) },
          { retryAfterSeconds: updated.retryAfterSeconds },
        );
      }
      return jsonError(401, "That passcode didn't match. Try again.");
    }

    clearRateLimit(rateKey);
    const now = new Date();
    await startSession(member);
    await markPartnerSeen(member.id, now);
    return jsonOk({ partner: await getPartnerSummary({ ...member, lastSeenAt: now }, now) });
  });
}
