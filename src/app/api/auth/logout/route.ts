import { endSession } from "@/lib/auth";
import { handle, jsonOk } from "@/lib/server/http";

export const runtime = "nodejs";

export async function POST() {
  return handle(async () => {
    await endSession();
    return jsonOk({ ok: true });
  });
}
