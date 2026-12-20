import { handle, jsonOk } from "@/lib/server/http";
import { getOnboardingStatus } from "@/lib/server/onboarding";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return handle(async () => jsonOk(await getOnboardingStatus()));
}
