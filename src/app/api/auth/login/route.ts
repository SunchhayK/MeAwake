import { authenticatePartner, startSession } from "@/lib/auth";
import { handle, jsonError, jsonOk, readJson } from "@/lib/server/http";
import {
  DEFAULT_WINDOW_MS,
  checkRateLimit,
  clearRateLimit,
  clientIpFromHeaders,
  recordFailedAttempt,
} from "@/lib/server/rate-limit";
import { getPartnerSummary, markPartnerSeen } from "@/lib/server/room-state";
import { parseLoginBody } from "@/lib/server/validation";

export const runtime = "nodejs";

const ACCOUNT_MAX_ATTEMPTS = 8;
const IP_MAX_ATTEMPTS = 20;

export async function POST(request: Request) {
  return handle(async () => {
    const { houseId, slug, passcode } = parseLoginBody(await readJson(request));
    const acctKey = `login:acct:${(houseId ?? "default").toLowerCase()}:${slug}`;
    const ip = clientIpFromHeaders(request.headers);
    const ipKey = `login:ip:${ip}`;
    const acctOpts = { maxAttempts: ACCOUNT_MAX_ATTEMPTS, windowMs: DEFAULT_WINDOW_MS };
    const ipOpts = { maxAttempts: IP_MAX_ATTEMPTS, windowMs: DEFAULT_WINDOW_MS };

    const acctLimit = checkRateLimit(acctKey, acctOpts);
    const ipLimit = checkRateLimit(ipKey, ipOpts);
    if (!acctLimit.allowed || !ipLimit.allowed) {
      const retryAfterSeconds = Math.max(acctLimit.retryAfterSeconds, ipLimit.retryAfterSeconds, 1);
      return jsonError(
        429,
        `Too many sign-in attempts. Try again in ${retryAfterSeconds}s.`,
        { "Retry-After": String(retryAfterSeconds) },
        { retryAfterSeconds },
      );
    }

    const member = await authenticatePartner(slug, passcode, houseId);
    if (!member) {
      const updatedAcct = recordFailedAttempt(acctKey, acctOpts);
      const updatedIp = recordFailedAttempt(ipKey, ipOpts);
      if (!updatedAcct.allowed || !updatedIp.allowed) {
        const retryAfterSeconds = Math.max(
          updatedAcct.retryAfterSeconds,
          updatedIp.retryAfterSeconds,
          1,
        );
        return jsonError(
          429,
          `Too many sign-in attempts. Try again in ${retryAfterSeconds}s.`,
          { "Retry-After": String(retryAfterSeconds) },
          { retryAfterSeconds },
        );
      }
      return jsonError(401, "That passcode didn't match. Try again.");
    }

    clearRateLimit(acctKey);
    const now = new Date();
    await startSession(member);
    await markPartnerSeen(member.id, now);
    return jsonOk({ partner: await getPartnerSummary({ ...member, lastSeenAt: now }, now) });
  });
}
