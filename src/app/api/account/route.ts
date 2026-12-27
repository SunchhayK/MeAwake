import { endSession } from "@/lib/auth";
import { ApiError } from "@/lib/server/errors";
import { handle, jsonError, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import {
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_WINDOW_MS,
  checkRateLimit,
  clearRateLimit,
  recordFailedAttempt,
} from "@/lib/server/rate-limit";
import { deleteHouseAccount } from "@/lib/server/room-state";
import { parseDeleteAccountBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function DELETE(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const rateKey = `account-delete:acct:${member.houseId}:${member.slug}`;
    const opts = { maxAttempts: DEFAULT_MAX_ATTEMPTS, windowMs: DEFAULT_WINDOW_MS };
    const limit = checkRateLimit(rateKey, opts);
    if (!limit.allowed) {
      return jsonError(
        429,
        `Too many attempts. Try again in ${limit.retryAfterSeconds}s.`,
        { "Retry-After": String(limit.retryAfterSeconds) },
        { retryAfterSeconds: limit.retryAfterSeconds },
      );
    }

    const input = parseDeleteAccountBody(await readJson(request, { allowEmpty: true }));
    let result;
    try {
      result = await deleteHouseAccount(member.id, input);
    } catch (error) {
      if (error instanceof ApiError && error.status === 403 && error.message === "Incorrect secret word.") {
        const updated = recordFailedAttempt(rateKey, opts);
        if (!updated.allowed) {
          return jsonError(
            429,
            `Too many attempts. Try again in ${updated.retryAfterSeconds}s.`,
            { "Retry-After": String(updated.retryAfterSeconds) },
            { retryAfterSeconds: updated.retryAfterSeconds },
          );
        }
      }
      throw error;
    }

    clearRateLimit(rateKey);
    await endSession();
    return jsonOk({ ok: true, ...result });
  });
}
