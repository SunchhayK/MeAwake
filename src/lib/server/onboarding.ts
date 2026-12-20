/**
 * Onboarding and private invite links. Partner 1 creates the room in the
 * /onboarding wizard; Partner 2 joins through a single-use invite token.
 * Both flows run in transactions so a double submit can't create two rooms
 * or redeem one invite twice.
 */

import { randomBytes } from "node:crypto";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { otherAvatarKey, seedStaticCatalog, type DbExecutor } from "@/db/catalog";
import { coupleState, partners, promptEntries, quests, type Partner } from "@/db/schema";
import type { InvitePreviewDTO, OnboardingStatusDTO, RoomStateResponse } from "@/lib/api-types";
import { hashPasscode } from "@/lib/auth";
import { promptForCycle } from "@/lib/game/prompts";
import { buildQuestRows } from "@/lib/game/quests";
import { addDays } from "@/lib/game/time";
import { ApiError, conflict, notFound } from "./errors";
import { buildRoomState, joinPathForToken, roomCycleDate } from "./room-state";
import { isInviteTokenShape, type OnboardingInput, type PartnerProfileInput } from "./validation";

export const INVITE_INACTIVE_MESSAGE = "This invite link is no longer active.";
const ALREADY_SET_UP_MESSAGE = "MeAwake is already set up. Sign in instead.";
const SEEDED_PROMPT_DAYS = 7;
/** Arbitrary constant key that serializes concurrent onboarding attempts. */
const ONBOARDING_LOCK_KEY = 0x4d65_4177;

/** 18 random bytes as base64url: a 24-character, URL-safe, 144-bit token. */
export function generateInviteToken(): string {
  return randomBytes(18).toString("base64url");
}

export async function getOnboardingStatus(exec: DbExecutor = getDb()): Promise<OnboardingStatusDTO> {
  const rows = await exec.select({ slug: partners.slug, n: count() }).from(partners).groupBy(partners.slug);
  const partnerCount = rows.reduce((sum, r) => sum + r.n, 0);
  return {
    initialized: rows.some((r) => r.slug === "you" && r.n > 0),
    partnerCount,
    hasPartner2: rows.some((r) => r.slug === "partner" && r.n > 0),
  };
}

/** Today's quests and the next week of prompts, so a fresh room is fully playable. */
async function seedDailyRows(exec: DbExecutor, now: Date): Promise<void> {
  const cycleDate = roomCycleDate(now);
  await exec.insert(quests).values(buildQuestRows(cycleDate)).onConflictDoNothing();
  const promptRows = Array.from({ length: SEEDED_PROMPT_DAYS }, (_, i) => {
    const date = addDays(cycleDate, i);
    return { cycleDate: date, promptText: promptForCycle(date) };
  });
  await exec.insert(promptEntries).values(promptRows).onConflictDoNothing({ target: promptEntries.cycleDate });
}

export interface CreateOnboardingResult {
  partner: Partner;
  inviteToken: string;
  joinPath: string;
  state: RoomStateResponse;
}

/** Creates Partner 1, a Lv. 0 egg, the static catalog, and an invite for Partner 2. */
export async function createOnboarding(input: OnboardingInput, now: Date = new Date()): Promise<CreateOnboardingResult> {
  const passcodeHash = hashPasscode(input.passcode);
  const inviteToken = generateInviteToken();

  const partner = await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${ONBOARDING_LOCK_KEY})`);
    const [existing] = await tx.select({ n: count() }).from(partners);
    if ((existing?.n ?? 0) > 0) throw conflict(ALREADY_SET_UP_MESSAGE);

    const [created] = await tx
      .insert(partners)
      .values({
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

    // A leftover couple row without partners (e.g. after manual cleanup) is reset to a fresh egg.
    const fresh = {
      tripStartDate: input.tripStartDate,
      returnDate: input.returnDate,
      petName: null,
      petLevel: 0,
      petExp: 0,
      petStage: "egg" as const,
      eggWarmedBy: [],
      stageSeenBy: [],
      currentStreak: 0,
      longestStreak: 0,
      lastStreakCycle: null,
      freezeTokens: 0,
      starsBalance: 0,
      inviteToken,
      invitedPartnerName: input.partnerName,
      invitedPartnerCity: input.partnerCityLabel,
      inviteUsedAt: null,
    };
    await tx
      .insert(coupleState)
      .values({ id: 1, ...fresh })
      .onConflictDoUpdate({ target: coupleState.id, set: fresh });

    await seedStaticCatalog(tx, now);
    await seedDailyRows(tx, now);
    return created;
  });

  return {
    partner,
    inviteToken,
    joinPath: joinPathForToken(inviteToken),
    state: await buildRoomState(partner.id, now),
  };
}

/** Public preview of an open invite. Throws 404 for unknown, used, or malformed tokens. */
export async function getInvitePreview(token: string, exec: DbExecutor = getDb()): Promise<InvitePreviewDTO> {
  if (!isInviteTokenShape(token)) throw notFound(INVITE_INACTIVE_MESSAGE);
  const [couple] = await exec
    .select()
    .from(coupleState)
    .where(and(eq(coupleState.inviteToken, token), isNull(coupleState.inviteUsedAt)))
    .limit(1);
  if (!couple) throw notFound(INVITE_INACTIVE_MESSAGE);

  const rows = await exec.select().from(partners);
  const inviter = rows.find((p) => p.slug === "you");
  if (!inviter || rows.some((p) => p.slug === "partner")) throw notFound(INVITE_INACTIVE_MESSAGE);

  return {
    inviterName: inviter.name,
    inviterCity: inviter.cityLabel,
    inviterAvatarKey: inviter.avatarKey,
    suggestedName: couple.invitedPartnerName ?? "",
    suggestedCity: couple.invitedPartnerCity ?? "Home",
    suggestedAvatarKey: otherAvatarKey(inviter.avatarKey),
    petName: couple.petName,
    tripStartDate: couple.tripStartDate.toISOString(),
    returnDate: couple.returnDate.toISOString(),
  };
}

export interface JoinInviteResult {
  partner: Partner;
  state: RoomStateResponse;
}

/** Redeems a single-use invite: creates Partner 2 and clears the token. */
export async function joinInvite(
  token: string,
  input: PartnerProfileInput,
  now: Date = new Date(),
): Promise<JoinInviteResult> {
  if (!isInviteTokenShape(token)) throw notFound(INVITE_INACTIVE_MESSAGE);
  const passcodeHash = hashPasscode(input.passcode);

  const partner = await getDb().transaction(async (tx) => {
    const [couple] = await tx.select().from(coupleState).where(eq(coupleState.id, 1)).for("update");
    if (!couple || couple.inviteToken !== token) throw notFound(INVITE_INACTIVE_MESSAGE);
    if (couple.inviteUsedAt) throw conflict("This invite was already used. Sign in instead.");
    const [existing] = await tx.select({ id: partners.id }).from(partners).where(eq(partners.slug, "partner"));
    if (existing) throw conflict("Your partner already joined. Sign in instead.");

    const [created] = await tx
      .insert(partners)
      .values({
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

    await tx.update(coupleState).set({ inviteToken: null, inviteUsedAt: now }).where(eq(coupleState.id, 1));
    return created;
  });

  return { partner, state: await buildRoomState(partner.id, now) };
}

/** Replaces the open invite token. Only Partner 1 may do this, and only before Partner 2 joins. */
export async function regenerateInvite(partner: Pick<Partner, "id" | "slug">): Promise<{ inviteToken: string; joinPath: string }> {
  if (partner.slug !== "you") throw new ApiError(403, "Only the person who created the room can manage the invite.");
  const inviteToken = generateInviteToken();

  await getDb().transaction(async (tx) => {
    const [couple] = await tx.select().from(coupleState).where(eq(coupleState.id, 1)).for("update");
    if (!couple) throw new ApiError(409, "MeAwake isn't set up yet. Open /onboarding to create your room.");
    const [joined] = await tx.select({ id: partners.id }).from(partners).where(eq(partners.slug, "partner"));
    if (joined || couple.inviteUsedAt) throw conflict("Your partner already joined.");
    await tx.update(coupleState).set({ inviteToken }).where(eq(coupleState.id, 1));
  });

  return { inviteToken, joinPath: joinPathForToken(inviteToken) };
}
