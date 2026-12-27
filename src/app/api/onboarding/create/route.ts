import type { CreateOnboardingResponse } from "@/lib/api-types";
import { startSession } from "@/lib/auth";
import { handle, jsonError, jsonOk, readJson } from "@/lib/server/http";
import { createOnboarding } from "@/lib/server/onboarding";
import {
  DEFAULT_WINDOW_MS,
  checkRateLimit,
  clientIpFromHeaders,
  recordFailedAttempt,
} from "@/lib/server/rate-limit";
import { parseOnboardingBody } from "@/lib/server/validation";

export const runtime = "nodejs";

const CREATE_HOUSE_MAX_ATTEMPTS = 5;

export async function POST(request: Request) {
  return handle(async () => {
    const ip = clientIpFromHeaders(request.headers);
    const rateKey = `onboarding:create:ip:${ip}`;
    const opts = { maxAttempts: CREATE_HOUSE_MAX_ATTEMPTS, windowMs: DEFAULT_WINDOW_MS };
    const limit = checkRateLimit(rateKey, opts);
    if (!limit.allowed) {
      return jsonError(
        429,
        `Too many houses created recently. Try again in ${limit.retryAfterSeconds}s.`,
        { "Retry-After": String(limit.retryAfterSeconds) },
        { retryAfterSeconds: limit.retryAfterSeconds },
      );
    }

    const input = parseOnboardingBody(await readJson(request));
    recordFailedAttempt(rateKey, opts);
    const { partner, inviteToken, joinPath, state } = await createOnboarding(input);
    await startSession(partner);
    return jsonOk<CreateOnboardingResponse>({ inviteToken, joinPath, state }, 201);
  });
}
