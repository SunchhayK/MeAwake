import { and, count, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { houseMembers, houses, pets } from "@/db/schema";
import { badRequest, notFound } from "@/lib/server/errors";
import { handle, jsonOk } from "@/lib/server/http";
import { isUuid } from "@/lib/server/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_LISTED_HOUSES = 5;

function toLoginCard(
  house: {
    id: string;
    houseName: string;
    relationshipType: string;
    currentStreak: number;
    invitedPartnerName: string | null;
  },
  members: Array<{
    slug: "you" | "partner";
    name: string;
    avatarKey: string;
  }>,
  starter: { name: string | null; stage: string; level: number } | undefined,
) {
  const petName = starter?.name ?? null;
  const petStage = starter?.stage ?? "egg";
  const petLevel = starter?.level ?? 0;
  return {
    id: house.id,
    houseName: house.houseName,
    relationshipType: house.relationshipType,
    invitedPartnerName: members.some((m) => m.slug === "partner") ? null : house.invitedPartnerName,
    members: members.map((m) => ({
      slug: m.slug,
      name: m.name,
      avatarKey: m.avatarKey,
    })),
    petLevel,
    petStage,
    petName,
    currentStreak: house.currentStreak,
    pet: {
      name: petName,
      stage: petStage,
      level: petLevel,
      currentStreak: house.currentStreak,
    },
  };
}

/**
 * Anonymous login card lookup.
 * - `?house=<uuid>`: always returns that specific house's minimal login card,
 *   even when 6+ houses exist. Never exposes cityLabel, timezone, or awakeStatus.
 * - No query param: lists minimal cards only when <= 5 houses exist; otherwise
 *   returns `{ hidden: true, restricted: true, houses: [] }`.
 */
export async function GET(request: Request) {
  return handle(async () => {
    const db = getDb();
    const { searchParams } = new URL(request.url);
    const houseParam = searchParams.get("house")?.trim() ?? "";

    if (houseParam.length > 0) {
      if (!isUuid(houseParam)) throw badRequest("house must be a valid id.");
      const [house] = await db
        .select({
          id: houses.id,
          houseName: houses.houseName,
          relationshipType: houses.relationshipType,
          currentStreak: houses.currentStreak,
          invitedPartnerName: houses.invitedPartnerName,
        })
        .from(houses)
        .where(eq(houses.id, houseParam))
        .limit(1);
      if (!house) throw notFound("House not found.");

      const [memberRows, [starter]] = await Promise.all([
        db
          .select({
            slug: houseMembers.slug,
            name: houseMembers.name,
            avatarKey: houseMembers.avatarKey,
          })
          .from(houseMembers)
          .where(eq(houseMembers.houseId, house.id)),
        db
          .select({
            name: pets.name,
            stage: pets.stage,
            level: pets.level,
          })
          .from(pets)
          .where(and(eq(pets.houseId, house.id), eq(pets.isStarter, true)))
          .limit(1),
      ]);

      const card = toLoginCard(house, memberRows, starter);
      return jsonOk({
        houses: [card],
        house: card,
        hidden: false,
        restricted: false,
      });
    }

    const [countRow] = await db.select({ n: count() }).from(houses);
    const total = countRow?.n ?? 0;
    if (total > MAX_LISTED_HOUSES) {
      return jsonOk({ houses: [], total, hidden: true, restricted: true });
    }
    if (total === 0) {
      return jsonOk({ houses: [], total: 0, hidden: false, restricted: false });
    }

    const [houseRows, memberRows, petRows] = await Promise.all([
      db
        .select({
          id: houses.id,
          houseName: houses.houseName,
          relationshipType: houses.relationshipType,
          currentStreak: houses.currentStreak,
          invitedPartnerName: houses.invitedPartnerName,
        })
        .from(houses)
        .orderBy(desc(houses.updatedAt)),
      db
        .select({
          houseId: houseMembers.houseId,
          slug: houseMembers.slug,
          name: houseMembers.name,
          avatarKey: houseMembers.avatarKey,
        })
        .from(houseMembers),
      db
        .select({
          houseId: pets.houseId,
          name: pets.name,
          stage: pets.stage,
          level: pets.level,
        })
        .from(pets)
        .where(eq(pets.isStarter, true)),
    ]);

    const result = houseRows.map((h) => {
      const members = memberRows.filter((m) => m.houseId === h.id);
      const starter = petRows.find((p) => p.houseId === h.id);
      return toLoginCard(h, members, starter);
    });

    return jsonOk({ houses: result, total, hidden: false, restricted: false });
  });
}
