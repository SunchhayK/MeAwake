import { redirect } from "next/navigation";
import { getCurrentPartner } from "@/lib/auth";
import { getOnboardingStatus } from "@/lib/server/onboarding";
import { buildRoomState } from "@/lib/server/room-state";
import { MeAwakeApp } from "@/components/MeAwakeApp";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const partner = await getCurrentPartner();
  if (!partner) {
    const status = await getOnboardingStatus();
    if (!status.initialized) redirect("/onboarding");
    redirect("/login");
  }
  let initialRoom = null;
  try {
    initialRoom = await buildRoomState(partner.id);
  } catch {
    redirect("/login");
  }
  return <MeAwakeApp initialRoom={initialRoom} />;
}
