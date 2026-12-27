/**
 * Multi-tenant onboarding and private invite links.
 * Any pair (couple, friends, family, roommates) can create their own house,
 * even when other houses already exist. Day-0 solo start hatches the starter
 * duck immediately while keeping the invite link active for Partner 2.
 */

import { randomBytes } from "node:crypto";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  ensureHouseStarterItems,
  otherAvatarKey,
  unlockHouseMilestones,
  type DbExecutor,
} from "@/db/catalog";
import { houseMembers, houses, pets, promptEntries, quests, type HouseMember } from "@/db/schema";
import type { InvitePreviewDTO, OnboardingStatusDTO, RoomStateResponse } from "@/lib/api-types";
import { hashPasscode, invalidateAuthCache } from "@/lib/auth";
import { promptForCycle } from "@/lib/game/prompts";
import { buildQuestRows } from "@/lib/game/quests";
import { getLocalCycleDate } from "@/lib/game/streak";
import { addDays } from "@/lib/game/time";
import { ApiError, conflict, notFound } from "./errors";
import { publishHouseUpdate } from "./realtime";
import { invalidateHouseCache, invalidateOtherHouseMembers } from "./room-snapshot";
import { buildRoomState, joinPathForToken } from "./room-state";
import { isInviteTokenShape, type OnboardingInput, type PartnerProfileInput } from "./validation";

export const INVITE_INACTIVE_MESSAGE = "This invite link is no longer active.";
const SEEDED_PROMPT_DAYS = 7;

/** 18 random bytes as base64url: a 24-character, URL-safe, 144-bit token. */
export function generateInviteToken(): string {
  return randomBytes(18).toString("base64url");
}

export async function getOnboardingStatus(exec: DbExecutor = getDb()): Promise<OnboardingStatusDTO> {
  const [houseCountRow] = await exec.select({ n: count() }).from(houses);
  const houseCount = houseCountRow?.n ?? 0;
  const rows = await exec
    .select({ slug: houseMembers.slug, n: count() })
    .from(houseMembers)
    .groupBy(houseMembers.slug);
  const partnerCount = rows.reduce((sum, r) => sum + r.n, 0);
  const hasPartner2 = rows.some((r) => r.slug === "partner" && r.n > 0);
  return {
    initialized: houseCount > 0,
    houseCount,
    partnerCount,
    hasPartner2,
  };
}

/** Today's quests and the next week of prompts, scoped to the creator's house and timezone. */
async function seedDailyRows(
  exec: DbExecutor,
  houseId: string,
  relationshipType: OnboardingInput["relationshipType"],
  creatorTimezone: string,
  now: Date,
): Promise<void> {
  const cycleDate = getLocalCycleDate(now, creatorTimezone);
  await exec
    .insert(quests)
    .values(buildQuestRows(cycleDate).map((row) => ({ ...row, houseId })))
    .onConflictDoNothing();
  const promptRows = Array.from({ length: SEEDED_PROMPT_DAYS }, (_, i) => {
    const date = addDays(cycleDate, i);
    return {
      houseId,
      cycleDate: date,
      promptText: promptForCycle(date, relationshipType),
    };
  });
  await exec
    .insert(promptEntries)
    .values(promptRows)
    .onConflictDoNothing({ target: [promptEntries.houseId, promptEntries.cycleDate] });
}

export interface CreateOnboardingResult {
  partner: HouseMember;
  houseId: string;
  inviteToken: string;
  joinPath: string;
  state: RoomStateResponse;
}

/** Creates a brand-new house, Partner 1, starter duck (egg or solo-hatched), starter items, and invite token. */
export async function createOnboarding(
  input: OnboardingInput,
  now: Date = new Date(),
): Promise<CreateOnboardingResult> {
  const passcodeHash = hashPasscode(input.passcode);
  const inviteToken = generateInviteToken();

  const { member, houseId } = await getDb().transaction(async (tx) => {
    const [house] = await tx
      .insert(houses)
      .values({
        houseName: input.houseName,
        relationshipType: input.relationshipType,
        chapterType: input.chapterType,
        chapterTitle: input.chapterTitle,
        chapterStartDate: input.tripStartDate,
        chapterEndDate: input.returnDate,
        soloStarted: input.soloStart,
        housewarmingUnlocked: false,
        inviteToken,
        invitedPartnerName: input.partnerName,
        invitedPartnerCity: input.partnerCityLabel,
        inviteUsedAt: null,
        revision: 1,
      })
      .returning();
    if (!house) throw new ApiError(500, "Could not create your house.");

    const [created] = await tx
      .insert(houseMembers)
      .values({
        houseId: house.id,
        slug: "you",
        name: input.name,
        cityLabel: input.cityLabel,
        timezone: input.timezone,
        avatarKey: input.avatarKey,
        awakeStatus: "awake",
        lastSeenAt: now,
        passcodeHash,
      })
      .returning();
    if (!created) throw new ApiError(500, "Could not create your profile.");

    await tx.insert(pets).values({
      houseId: house.id,
      species: "duck",
      coat: input.petCoat,
      temperament: input.petTemperament,
      name: input.petName,
      stage: input.soloStart ? "duckling" : "egg",
      level: input.soloStart ? 1 : 0,
      exp: 0,
      room: "living",
      isStarter: true,
      eggWarmedBy: input.soloStart ? ["you"] : [],
      stageSeenBy: [],
      namedBySlug: input.petName ? "you" : null,
      adoptedAt: now,
    });

    if (input.soloStart) {
      await unlockHouseMilestones(tx, house.id, ["egg_hatch"], now);
    }

    await ensureHouseStarterItems(tx, house.id, now);
    await seedDailyRows(tx, house.id, input.relationshipType, input.timezone, now);
    return { member: created, houseId: house.id };
  });

  return {
    partner: member,
    houseId,
    inviteToken,
    joinPath: joinPathForToken(inviteToken),
    state: await buildRoomState(member.id, now),
  };
}

/** Public preview of an open invite. Throws 404 for unknown, used, or malformed tokens. */
export async function getInvitePreview(token: string, exec: DbExecutor = getDb()): Promise<InvitePreviewDTO> {
  if (!isInviteTokenShape(token)) throw notFound(INVITE_INACTIVE_MESSAGE);
  const [house] = await exec
    .select()
    .from(houses)
    .where(and(eq(houses.inviteToken, token), isNull(houses.inviteUsedAt)))
    .limit(1);
  if (!house) throw notFound(INVITE_INACTIVE_MESSAGE);

  const [members, housePets] = await Promise.all([
    exec.select().from(houseMembers).where(eq(houseMembers.houseId, house.id)),
    exec.select().from(pets).where(eq(pets.houseId, house.id)),
  ]);
  const inviter = members.find((p) => p.slug === "you");
  if (!inviter || members.some((p) => p.slug === "partner")) {
    throw notFound(INVITE_INACTIVE_MESSAGE);
  }
  const starter = housePets.find((p) => p.isStarter) ?? housePets[0];

  return {
    houseName: house.houseName,
    relationshipType: house.relationshipType,
    chapterType: house.chapterType,
    chapterTitle: house.chapterTitle,
    inviterName: inviter.name,
    inviterCity: inviter.cityLabel,
    inviterAvatarKey: inviter.avatarKey,
    suggestedName: house.invitedPartnerName ?? "",
    suggestedCity: house.invitedPartnerCity ?? "Home",
    suggestedAvatarKey: otherAvatarKey(inviter.avatarKey),
    petName: starter?.name ?? null,
    tripStartDate: house.chapterStartDate.toISOString(),
    returnDate: house.chapterEndDate?.toISOString() ?? null,
    soloStarted: house.soloStarted,
  };
}

export interface JoinInviteResult {
  partner: HouseMember;
  state: RoomStateResponse;
}

/** Redeems a single-use invite: creates Partner 2 in that house and clears the token. */
export async function joinInvite(
  token: string,
  input: PartnerProfileInput,
  now: Date = new Date(),
): Promise<JoinInviteResult> {
  if (!isInviteTokenShape(token)) throw notFound(INVITE_INACTIVE_MESSAGE);
  const passcodeHash = hashPasscode(input.passcode);

  const member = await getDb().transaction(async (tx) => {
    const [house] = await tx
      .select()
      .from(houses)
      .where(eq(houses.inviteToken, token))
      .limit(1)
      .for("update");
    if (!house || house.inviteToken !== token) throw notFound(INVITE_INACTIVE_MESSAGE);
    if (house.inviteUsedAt) throw conflict("This invite was already used. Sign in instead.");
    const [existing] = await tx
      .select({ id: houseMembers.id })
      .from(houseMembers)
      .where(and(eq(houseMembers.houseId, house.id), eq(houseMembers.slug, "partner")))
      .limit(1);
    if (existing) throw conflict("Your housemate already joined. Sign in instead.");

    const [created] = await tx
      .insert(houseMembers)
      .values({
        houseId: house.id,
        slug: "partner",
        name: input.name,
        cityLabel: input.cityLabel,
        timezone: input.timezone,
        avatarKey: input.avatarKey,
        awakeStatus: "awake",
        lastSeenAt: now,
        passcodeHash,
      })
      .returning();
    if (!created) throw new ApiError(500, "Could not create your profile.");

    await tx
      .update(houses)
      .set({
        inviteToken: null,
        inviteUsedAt: now,
        revision: sql`${houses.revision} + 1`,
        updatedAt: now,
      })
      .where(eq(houses.id, house.id));
    return created;
  });

  invalidateAuthCache({ houseId: member.houseId });
  const state = await buildRoomState(member.id, now, { bypassRead: true });
  invalidateOtherHouseMembers(state.house.id, member.id);
  publishHouseUpdate({
    houseId: state.house.id,
    revision: state.house.revision,
    actorSlug: member.slug,
    actorName: member.name,
    kind: "partner_joined",
    celebrate: true,
    summary: `${member.name} joined the homestead! 🎉`,
  });
  return { partner: member, state };
}

/** Replaces the open invite token for the caller's house. Only Partner 1 may do this before Partner 2 joins. */
export async function regenerateInvite(
  member: Pick<HouseMember, "id" | "houseId" | "slug">,
): Promise<{ inviteToken: string; joinPath: string }> {
  if (member.slug !== "you") {
    throw new ApiError(403, "Only the person who created the house can manage the invite.");
  }
  const inviteToken = generateInviteToken();

  await getDb().transaction(async (tx) => {
    const [house] = await tx
      .select()
      .from(houses)
      .where(eq(houses.id, member.houseId))
      .limit(1)
      .for("update");
    if (!house) throw new ApiError(409, "MeAwake isn't set up yet. Open /onboarding to create your room.");
    const [joined] = await tx
      .select({ id: houseMembers.id })
      .from(houseMembers)
      .where(and(eq(houseMembers.houseId, house.id), eq(houseMembers.slug, "partner")))
      .limit(1);
    if (joined || house.inviteUsedAt) throw conflict("Your housemate already joined.");
    await tx
      .update(houses)
      .set({ inviteToken, revision: sql`${houses.revision} + 1`, updatedAt: new Date() })
      .where(eq(houses.id, house.id));
  });

  invalidateHouseCache(member.houseId);
  return { inviteToken, joinPath: joinPathForToken(inviteToken) };
}
