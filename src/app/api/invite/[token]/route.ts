import { handle, jsonOk } from "@/lib/server/http";
import { getInvitePreview } from "@/lib/server/onboarding";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: { params: Promise<{ token: string }> }) {
  return handle(async () => {
    const { token } = await ctx.params;
    return jsonOk(await getInvitePreview(token));
  });
}
