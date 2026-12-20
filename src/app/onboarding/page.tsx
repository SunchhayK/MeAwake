import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OnboardingWizard } from "@/components/OnboardingWizard";
import { getCurrentPartner } from "@/lib/auth";
import { getOnboardingStatus } from "@/lib/server/onboarding";

// Setup state lives in the database, so never serve a cached copy.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Welcome · MeAwake",
};

export default async function OnboardingPage() {
  const status = await getOnboardingStatus();
  if (status.initialized) {
    const partner = await getCurrentPartner();
    redirect(partner ? "/" : "/login");
  }
  return <OnboardingWizard />;
}
