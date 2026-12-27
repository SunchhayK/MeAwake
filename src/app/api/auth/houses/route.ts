import { count, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { houseMembers, houses, pets } from "@/db/schema";
import { handle, jsonOk } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_LISTED_HOUSES = 5;

/** Non-sensitive house picker for small personal deployments (<= 5 houses). */
export async function GET() {
  return handle(async () => {
    const db = getDb();
    const [countRow] = await db.select({ n: count() }).from(houses);
    const total = countRow?.n ?? 0;
    if (total > MAX_LISTED_HOUSES) {
      return jsonOk({ houses: [], total, restricted: true });
    }
    if (total === 0) {
      return jsonOk({ houses: [], total: 0, restricted: false });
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
          cityLabel: houseMembers.cityLabel,
          timezone: houseMembers.timezone,
          avatarKey: houseMembers.avatarKey,
          awakeStatus: houseMembers.awakeStatus,
        })
        .from(houseMembers),
      db
        .select({
          houseId: pets.houseId,
          name: pets.name,
          stage: pets.stage,
          level: pets.level,
          isStarter: pets.isStarter,
        })
        .from(pets)
        .where(eq(pets.isStarter, true)),
    ]);

    const result = houseRows.map((h) => {
      const members = memberRows.filter((m) => m.houseId === h.id);
      const starter = petRows.find((p) => p.houseId === h.id);
      return {
        id: h.id,
        houseName: h.houseName,
        relationshipType: h.relationshipType,
        invitedPartnerName: members.some((m) => m.slug === "partner") ? null : h.invitedPartnerName,
        members: members.map(({ houseId: _houseId, ...rest }) => rest),
        pet: {
          name: starter?.name ?? null,
          stage: starter?.stage ?? "egg",
          level: starter?.level ?? 0,
          currentStreak: h.currentStreak,
        },
      };
    });

    return jsonOk({ houses: result, total, restricted: false });
  });
}
