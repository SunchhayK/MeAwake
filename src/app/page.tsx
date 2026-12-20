import { redirect } from "next/navigation";
import { getCurrentPartner } from "@/lib/auth";
import { getOnboardingStatus } from "@/lib/server/onboarding";
import { MeAwakeApp } from "@/components/MeAwakeApp";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const status = await getOnboardingStatus();
  if (!status.initialized) redirect("/onboarding");
  const partner = await getCurrentPartner();
  if (!partner) redirect("/login");
  return <MeAwakeApp />;
}
