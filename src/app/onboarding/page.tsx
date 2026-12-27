import type { Metadata } from "next";
import { OnboardingWizard } from "@/components/OnboardingWizard";
import { getCurrentPartner } from "@/lib/auth";
import { getOnboardingStatus } from "@/lib/server/onboarding";

// Setup state lives in the database, so never serve a cached copy.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Start a Homestead · MeAwake",
};

export default async function OnboardingPage() {
  const [status, partner] = await Promise.all([getOnboardingStatus(), getCurrentPartner()]);
  return <OnboardingWizard hasExistingHouses={status.initialized} isSignedIn={Boolean(partner)} />;
}
