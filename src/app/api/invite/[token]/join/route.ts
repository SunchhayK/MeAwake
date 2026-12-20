import type { JoinInviteResponse } from "@/lib/api-types";
import { startSession } from "@/lib/auth";
import { handle, jsonOk, readJson } from "@/lib/server/http";
import { joinInvite } from "@/lib/server/onboarding";
import { parseJoinInviteBody } from "@/lib/server/validation";

export const runtime = "nodejs";

export async function POST(request: Request, ctx: { params: Promise<{ token: string }> }) {
  return handle(async () => {
    const { token } = await ctx.params;
    const input = parseJoinInviteBody(await readJson(request));
    const { partner, state } = await joinInvite(token, input);
    await startSession(partner);
    return jsonOk<JoinInviteResponse>({ ok: true, state }, 201);
  });
}
