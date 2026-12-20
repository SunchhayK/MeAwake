import type { CreateOnboardingResponse } from "@/lib/api-types";
import { startSession } from "@/lib/auth";
import { handle, jsonOk, readJson } from "@/lib/server/http";
import { createOnboarding } from "@/lib/server/onboarding";
import { parseOnboardingBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const input = parseOnboardingBody(await readJson(request));
    const { partner, inviteToken, joinPath, state } = await createOnboarding(input);
    await startSession(partner);
    return jsonOk<CreateOnboardingResponse>({ inviteToken, joinPath, state }, 201);
  });
}
