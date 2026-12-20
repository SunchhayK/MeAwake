import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm, type LoginPartner, type LoginPet } from "@/components/LoginForm";
import { getDb } from "@/db";
import { AVATAR_ASSET_PATH, otherAvatarKey } from "@/db/catalog";
import { coupleState, partners } from "@/db/schema";
import { getOnboardingStatus } from "@/lib/server/onboarding";

// Partner names and the pet change from inside the app, so never serve a cached copy.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in · MeAwake",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const status = await getOnboardingStatus();
  if (!status.initialized) redirect("/onboarding");

  const params = await searchParams;
  const db = getDb();
  // Display fields only: never select passcodeHash, the invite token, or the push subscription here.
  const [partnerRows, [pet]] = await Promise.all([
    db
      .select({
        slug: partners.slug,
        name: partners.name,
        cityLabel: partners.cityLabel,
        timezone: partners.timezone,
        awakeStatus: partners.awakeStatus,
        avatarKey: partners.avatarKey,
      })
      .from(partners),
    db
      .select({
        petName: coupleState.petName,
        petStage: coupleState.petStage,
        petLevel: coupleState.petLevel,
        currentStreak: coupleState.currentStreak,
        invitedPartnerName: coupleState.invitedPartnerName,
      })
      .from(coupleState)
      .limit(1),
  ]);

  const toLogin = (row: (typeof partnerRows)[number]): LoginPartner => ({
    slug: row.slug,
    name: row.name,
    cityLabel: row.cityLabel,
    timezone: row.timezone,
    awakeStatus: row.awakeStatus,
    avatarSrc: AVATAR_ASSET_PATH[row.avatarKey],
  });
  const you = partnerRows.find((row) => row.slug === "you");
  const partner = partnerRows.find((row) => row.slug === "partner");
  // getOnboardingStatus guarantees Partner 1 exists; this only narrows the type.
  if (!you) redirect("/onboarding");

  const loginPet: LoginPet = {
    petName: pet?.petName ?? null,
    petStage: pet?.petStage ?? "egg",
    petLevel: pet?.petLevel ?? 0,
    currentStreak: pet?.currentStreak ?? 0,
  };
  const initialSlug = params.as === "partner" && partner ? "partner" : "you";

  return (
    <LoginForm
      initialSlug={initialSlug}
      partners={{ you: toLogin(you), partner: partner ? toLogin(partner) : null }}
      invitedPartner={
        partner
          ? null
          : {
              name: pet?.invitedPartnerName?.trim() || "your partner",
              avatarSrc: AVATAR_ASSET_PATH[otherAvatarKey(you.avatarKey)],
            }
      }
      pet={loginPet}
    />
  );
}
