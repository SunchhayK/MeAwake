import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { and, count, desc, eq } from "drizzle-orm";
import { LoginForm, type LoginHouse, type LoginPartner } from "@/components/LoginForm";
import { getDb } from "@/db";
import { AVATAR_ASSET_PATH, otherAvatarKey } from "@/db/catalog";
import { houseMembers, houses, pets } from "@/db/schema";
import { isUuid } from "@/lib/server/validation";

// House names, members, and pets change from inside the app, so never serve a cached copy.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in · MeAwake",
};

const MAX_LISTED_HOUSES = 5;

async function loadLoginHouses(filterHouseId?: string): Promise<LoginHouse[]> {
  const db = getDb();
  // Display fields only: never select passcodeHash, inviteToken, pushSubscription, cityLabel, timezone, or awakeStatus here.
  const [houseRows, memberRows, petRows] = await Promise.all([
    filterHouseId
      ? db
          .select({
            id: houses.id,
            houseName: houses.houseName,
            relationshipType: houses.relationshipType,
            currentStreak: houses.currentStreak,
            invitedPartnerName: houses.invitedPartnerName,
          })
          .from(houses)
          .where(eq(houses.id, filterHouseId))
      : db
          .select({
            id: houses.id,
            houseName: houses.houseName,
            relationshipType: houses.relationshipType,
            currentStreak: houses.currentStreak,
            invitedPartnerName: houses.invitedPartnerName,
          })
          .from(houses)
          .orderBy(desc(houses.updatedAt)),
    filterHouseId
      ? db
          .select({
            houseId: houseMembers.houseId,
            slug: houseMembers.slug,
            name: houseMembers.name,
            avatarKey: houseMembers.avatarKey,
          })
          .from(houseMembers)
          .where(eq(houseMembers.houseId, filterHouseId))
      : db
          .select({
            houseId: houseMembers.houseId,
            slug: houseMembers.slug,
            name: houseMembers.name,
            avatarKey: houseMembers.avatarKey,
          })
          .from(houseMembers),
    filterHouseId
      ? db
          .select({
            houseId: pets.houseId,
            name: pets.name,
            stage: pets.stage,
            level: pets.level,
          })
          .from(pets)
          .where(and(eq(pets.isStarter, true), eq(pets.houseId, filterHouseId)))
      : db
          .select({
            houseId: pets.houseId,
            name: pets.name,
            stage: pets.stage,
            level: pets.level,
          })
          .from(pets)
          .where(eq(pets.isStarter, true)),
  ]);

  return houseRows
    .map((h): LoginHouse | null => {
      const members = memberRows.filter((m) => m.houseId === h.id);
      const toLogin = (row: (typeof members)[number]): LoginPartner => ({
        slug: row.slug,
        name: row.name,
        avatarSrc: AVATAR_ASSET_PATH[row.avatarKey],
      });
      const youRow = members.find((m) => m.slug === "you");
      const partnerRow = members.find((m) => m.slug === "partner");
      if (!youRow) return null;

      const starter = petRows.find((p) => p.houseId === h.id);
      return {
        id: h.id,
        houseName: h.houseName,
        relationshipType: h.relationshipType,
        members: {
          you: toLogin(youRow),
          partner: partnerRow ? toLogin(partnerRow) : null,
        },
        invitedPartner: partnerRow
          ? null
          : {
              name: h.invitedPartnerName?.trim() || "your housemate",
              avatarSrc: AVATAR_ASSET_PATH[otherAvatarKey(youRow.avatarKey)],
            },
        pet: {
          petName: starter?.name ?? null,
          petStage: starter?.stage ?? "egg",
          petLevel: starter?.level ?? 0,
          currentStreak: h.currentStreak,
        },
      };
    })
    .filter((h): h is LoginHouse => h !== null);
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const db = getDb();
  const [countRow] = await db.select({ n: count() }).from(houses);
  const total = countRow?.n ?? 0;
  if (total === 0) redirect("/onboarding");

  const params = await searchParams;
  const requestedHouse = typeof params.house === "string" ? params.house.trim() : null;
  const initialSlug = params.as === "partner" ? "partner" : "you";

  if (requestedHouse) {
    if (isUuid(requestedHouse)) {
      const targetHouses = await loadLoginHouses(requestedHouse);
      if (targetHouses.length > 0) {
        return (
          <LoginForm
            houses={targetHouses}
            initialHouseId={targetHouses[0]!.id}
            initialSlug={initialSlug}
          />
        );
      }
    }
    if (total > MAX_LISTED_HOUSES) {
      return (
        <LoginForm
          houses={[]}
          initialHouseId={requestedHouse}
          initialSlug={initialSlug}
          restricted
          missingHouseId={requestedHouse}
        />
      );
    }
  }

  if (total > MAX_LISTED_HOUSES) {
    return (
      <LoginForm
        houses={[]}
        initialHouseId={null}
        initialSlug={initialSlug}
        restricted
      />
    );
  }

  const loginHouses = await loadLoginHouses();
  if (loginHouses.length === 0) redirect("/onboarding");

  return (
    <LoginForm
      houses={loginHouses}
      initialHouseId={requestedHouse}
      initialSlug={initialSlug}
      missingHouseId={requestedHouse}
    />
  );
}
