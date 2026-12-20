/**
 * Room state service: builds the RoomStateResponse snapshot and runs every
 * game mutation inside a transaction that locks the single couple_state row,
 * so concurrent actions from both partners serialize cleanly.
 */

import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, max, or, sql } from "drizzle-orm";
import { getDb, type Database } from "@/db";
import { isCatalogIncomplete, otherAvatarKey, seedStaticCatalog } from "@/db/catalog";
import {
  activities,
  coupleState,
  milestones,
  partners,
  promptEntries,
  quests,
  roomItems,
  type CoupleState,
  type Partner,
  type PartnerSlug,
  type Quest,
} from "@/db/schema";
import type {
  ActionFeedback,
  ActivityDTO,
  MilestoneDTO,
  MovePetResponse,
  MutationResponse,
  PartnerSummary,
  PendingInviteDTO,
  QuestDTO,
  RoomItemDTO,
  RoomStateResponse,
} from "@/lib/api-types";
import { getCountdownState, type CountdownState } from "@/lib/game/countdown";
import {
  MAX_LEVEL,
  applyExpGain,
  getActivityReward,
  hasRadiantFlair,
  hatchEgg,
  xpForLevel,
  type ActivityType,
} from "@/lib/game/progression";
import { promptForCycle } from "@/lib/game/prompts";
import { QUEST_CATALOG, applyQuestEvent, buildQuestRows, weeklyCycleDate, type QuestKey } from "@/lib/game/quests";
import { evaluateDailyBowlAndStreak, getLocalCycleDate } from "@/lib/game/streak";
import { addDays, type CycleDate } from "@/lib/game/time";
import { ROOMS, isRoomId, type RoomId } from "@/lib/room-slots";
import { ApiError, badRequest, conflict, notFound } from "./errors";
import {
  FEEDING_ACTIVITY_TYPES,
  activityMessage,
  countdownMilestoneKeys,
  emptyFeedback,
  isFeedingActivity,
  isUnseenEvolution,
  otherSlug,
  pickLatestPartnerNote,
  planEquipChanges,
  planPlacement,
  planUnequip,
  progressMilestoneKeys,
  type ItemChange,
  type PlacementCandidate,
  toPromptDTO,
} from "./room-logic";
import {
  ROOM_TIMEZONE,
  parsePhotoDataUrl,
  type ActivityInput,
  type SettingsInput,
  type ShopInput,
} from "./validation";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Executor = Database | Tx;

const RECENT_ACTIVITY_LIMIT = 30;
const NOTE_CANDIDATE_LIMIT = 20;
export const UPLOADS_PUBLIC_PREFIX = "/uploads";

/** The shared room clock. Quests, prompts, and the streak key off Montreal's 4 AM cycle. */
export function roomCycleDate(now: Date): CycleDate {
  return getLocalCycleDate(now, ROOM_TIMEZONE);
}

// ---------------------------------------------------------------------------
// Loaders

/** Partner 2 is null until they accept the invite link. */
export interface PartnerPair {
  you: Partner;
  partner: Partner | null;
}

const NOT_SET_UP_MESSAGE = "MeAwake isn't set up yet. Open /onboarding to create your room.";

async function loadPartners(exec: Executor): Promise<PartnerPair> {
  const rows = await exec.select().from(partners);
  const you = rows.find((p) => p.slug === "you");
  const partner = rows.find((p) => p.slug === "partner") ?? null;
  if (!you) throw new ApiError(409, NOT_SET_UP_MESSAGE);
  return { you, partner };
}

function findPartner(pair: PartnerPair, partnerId: string): Partner {
  const found = [pair.you, pair.partner].find((p) => p?.id === partnerId);
  if (!found) throw new ApiError(401, "Please sign in again.");
  return found;
}

async function loadCoupleState(exec: Executor, forUpdate = false): Promise<CoupleState> {
  const query = exec.select().from(coupleState).where(eq(coupleState.id, 1));
  const [row] = forUpdate ? await query.for("update") : await query;
  if (!row) throw new ApiError(409, NOT_SET_UP_MESSAGE);
  return row;
}

/** Today's quests and prompt for the room cycle. Safe to call on every read. */
async function ensureDailyRows(exec: Executor, cycleDate: CycleDate): Promise<void> {
  await exec.insert(quests).values(buildQuestRows(cycleDate)).onConflictDoNothing();
  await exec
    .insert(promptEntries)
    .values({ cycleDate, promptText: promptForCycle(cycleDate) })
    .onConflictDoNothing({ target: promptEntries.cycleDate });
}

/** Unlocks milestones that are still locked. Returns the keys newly unlocked. */
async function unlockMilestones(exec: Executor, keys: readonly string[], now: Date): Promise<string[]> {
  if (keys.length === 0) return [];
  const rows = await exec
    .update(milestones)
    .set({ unlockedAt: now })
    .where(and(inArray(milestones.milestoneKey, [...keys]), isNull(milestones.unlockedAt)))
    .returning({ key: milestones.milestoneKey });
  return rows.map((r) => r.key);
}

/** Puts countdown souvenirs on the shelf and unlocks countdown milestones. */
async function syncCountdownUnlocks(exec: Executor, state: CoupleState, now: Date): Promise<CountdownState> {
  const countdown = getCountdownState(now, state.tripStartDate, state.returnDate);
  if (countdown.souvenirsUnlocked.length > 0) {
    await exec
      .update(roomItems)
      .set({ unlockedAt: now, isEquipped: true })
      .where(and(inArray(roomItems.itemKey, countdown.souvenirsUnlocked), isNull(roomItems.unlockedAt)));
  }
  await unlockMilestones(exec, countdownMilestoneKeys(countdown), now);
  return countdown;
}

interface FedStatus {
  you: boolean;
  partner: boolean;
  count: number;
}

/** Whether each partner fed the pet in their own current 4 AM local cycle. */
async function loadFedStatus(exec: Executor, pair: PartnerPair, now: Date): Promise<FedStatus> {
  const fedBy = (p: Partner) =>
    and(eq(activities.partnerId, p.id), eq(activities.localCycleDate, getLocalCycleDate(now, p.timezone)));
  const rows = await exec
    .select({ partnerId: activities.partnerId, n: count() })
    .from(activities)
    .where(
      and(
        inArray(activities.type, [...FEEDING_ACTIVITY_TYPES]),
        pair.partner ? or(fedBy(pair.you), fedBy(pair.partner)) : fedBy(pair.you),
      ),
    )
    .groupBy(activities.partnerId);
  const fedIds = new Set(rows.filter((r) => r.n > 0).map((r) => r.partnerId));
  const you = fedIds.has(pair.you.id);
  const partner = pair.partner ? fedIds.has(pair.partner.id) : false;
  return { you, partner, count: Number(you) + Number(partner) };
}

/** Room cycle of the most recent feed by anyone, for missed-day moods. */
async function loadLastFedRoomCycle(exec: Executor): Promise<CycleDate | null> {
  const [row] = await exec
    .select({ last: max(activities.createdAt) })
    .from(activities)
    .where(inArray(activities.type, [...FEEDING_ACTIVITY_TYPES]));
  return row?.last ? roomCycleDate(new Date(row.last)) : null;
}

async function loadActiveQuests(exec: Executor, cycleDate: CycleDate, forUpdate = false): Promise<Quest[]> {
  const query = exec
    .select()
    .from(quests)
    .where(
      or(
        and(eq(quests.scope, "daily"), eq(quests.cycleDate, cycleDate)),
        and(eq(quests.scope, "weekly"), eq(quests.cycleDate, weeklyCycleDate(cycleDate))),
      ),
    );
  const rows = forUpdate ? await query.for("update") : await query;
  return sortQuests(rows);
}

const QUEST_ORDER = Object.keys(QUEST_CATALOG) as QuestKey[];

function sortQuests<T extends { scope: string; questKey: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.scope !== b.scope) return a.scope === "daily" ? -1 : 1;
    return QUEST_ORDER.indexOf(a.questKey as QuestKey) - QUEST_ORDER.indexOf(b.questKey as QuestKey);
  });
}

// ---------------------------------------------------------------------------
// DTO mapping

function toPartnerSummary(partner: Partner, fedToday: boolean): PartnerSummary {
  return {
    id: partner.id,
    slug: partner.slug,
    name: partner.name,
    cityLabel: partner.cityLabel,
    timezone: partner.timezone,
    avatarKey: partner.avatarKey,
    awakeStatus: partner.awakeStatus,
    lastSeenAt: partner.lastSeenAt?.toISOString() ?? null,
    fedToday,
    joined: true,
  };
}

export const PENDING_PARTNER_ID = "pending";
const PENDING_PARTNER_TIMEZONE = "Asia/Ho_Chi_Minh";

type InviteFields = Pick<CoupleState, "inviteToken" | "inviteUsedAt" | "invitedPartnerName" | "invitedPartnerCity">;

/** Placeholder for Partner 2 while the invite link is still open. */
export function pendingPartnerSummary(couple: InviteFields, you: Pick<Partner, "avatarKey">): PartnerSummary {
  return {
    id: PENDING_PARTNER_ID,
    slug: "partner",
    name: couple.invitedPartnerName ?? "Your Partner",
    cityLabel: couple.invitedPartnerCity ?? "Home",
    timezone: PENDING_PARTNER_TIMEZONE,
    avatarKey: otherAvatarKey(you.avatarKey),
    awakeStatus: "asleep",
    lastSeenAt: null,
    fedToday: false,
    joined: false,
  };
}

export function joinPathForToken(token: string): string {
  return `/join/${token}`;
}

/** The open invite, or null once it was used or cleared. */
export function pendingInviteFor(couple: InviteFields): PendingInviteDTO | null {
  if (!couple.inviteToken || couple.inviteUsedAt) return null;
  return {
    token: couple.inviteToken,
    joinPath: joinPathForToken(couple.inviteToken),
    invitedName: couple.invitedPartnerName ?? "Your Partner",
  };
}

function toQuestDTO(q: Quest): QuestDTO {
  return {
    id: q.id,
    cycleDate: q.cycleDate,
    scope: q.scope,
    questKey: q.questKey,
    title: q.title,
    target: q.target,
    progress: q.progress,
    expReward: q.expReward,
    starsReward: q.starsReward,
    completedAt: q.completedAt?.toISOString() ?? null,
  };
}

/** Public partner shape (never includes the passcode hash). */
export async function getPartnerSummary(partner: Partner, now: Date = new Date()): Promise<PartnerSummary> {
  const db = getDb();
  const cycle = getLocalCycleDate(now, partner.timezone);
  const [row] = await db
    .select({ n: count() })
    .from(activities)
    .where(
      and(
        eq(activities.partnerId, partner.id),
        eq(activities.localCycleDate, cycle),
        inArray(activities.type, [...FEEDING_ACTIVITY_TYPES]),
      ),
    );
  return toPartnerSummary(partner, (row?.n ?? 0) > 0);
}

// ---------------------------------------------------------------------------
// Pet room

export const EGG_STAYS_IN_LIVING_MESSAGE = "The egg stays cozy in 1F Living until it hatches!";

/** The floor the pet is on. The egg never leaves 1F Living. */
export function currentPetRoom(state: Pick<CoupleState, "petStage" | "petRoom">): RoomId {
  if (state.petStage === "egg") return "living";
  return isRoomId(state.petRoom) ? state.petRoom : "living";
}

/** A hatched duck elsewhere in the house comes down to 1F Living to eat at its bowl. */
export function petRoomAfterActivity(
  state: Pick<CoupleState, "petStage" | "petRoom">,
  type: ActivityType,
): RoomId | null {
  if (state.petStage === "egg" || !isFeedingActivity(type)) return null;
  return state.petRoom === "living" ? null : "living";
}

// ---------------------------------------------------------------------------
// Room snapshot

/** Backfills catalog items added after the room was created (e.g. new decorations). */
async function ensureCatalog(exec: Executor, now: Date): Promise<void> {
  const rows = await exec.select({ itemKey: roomItems.itemKey }).from(roomItems);
  if (isCatalogIncomplete(rows.map((r) => r.itemKey))) await seedStaticCatalog(exec, now);
}

export async function buildRoomState(currentPartnerId: string, now: Date = new Date()): Promise<RoomStateResponse> {
  const db = getDb();
  const pair = await loadPartners(db);
  const current = findPartner(pair, currentPartnerId);
  const cycleDate = roomCycleDate(now);

  await ensureDailyRows(db, cycleDate);
  await ensureCatalog(db, now);
  const state = await loadCoupleState(db);
  const countdown = await syncCountdownUnlocks(db, state, now);

  const [fed, lastFedCycle, questRows, promptRows, itemRows, milestoneRows, recentRows, noteRows] =
    await Promise.all([
      loadFedStatus(db, pair, now),
      loadLastFedRoomCycle(db),
      loadActiveQuests(db, cycleDate),
      db.select().from(promptEntries).where(eq(promptEntries.cycleDate, cycleDate)).limit(1),
      db.select().from(roomItems).orderBy(asc(roomItems.category), asc(roomItems.price), asc(roomItems.itemKey)),
      db.select().from(milestones),
      db
        .select({ activity: activities, partnerSlug: partners.slug, partnerName: partners.name })
        .from(activities)
        .innerJoin(partners, eq(activities.partnerId, partners.id))
        .orderBy(desc(activities.createdAt))
        .limit(RECENT_ACTIVITY_LIMIT),
      db
        .select({
          partnerSlug: partners.slug,
          partnerName: partners.name,
          note: activities.note,
          mood: activities.mood,
          createdAt: activities.createdAt,
        })
        .from(activities)
        .innerJoin(partners, eq(activities.partnerId, partners.id))
        .where(and(isNotNull(activities.note), sql`length(trim(${activities.note})) > 0`))
        .orderBy(desc(activities.createdAt))
        .limit(NOTE_CANDIDATE_LIMIT),
    ]);

  // Display-only streak evaluation: shows a lapsed streak as 0 without writing.
  const evaluation = evaluateDailyBowlAndStreak({
    cycleDate,
    fed: { you: fed.you, partner: fed.partner },
    state: {
      currentStreak: state.currentStreak,
      longestStreak: state.longestStreak,
      lastStreakCycle: state.lastStreakCycle,
      freezeTokens: state.freezeTokens,
    },
    lastFedCycleDate: lastFedCycle,
  });

  const milestoneOrder = new Map(MILESTONE_ORDER.map((key, i) => [key, i]));
  const promptRow = promptRows[0];
  const note = pickLatestPartnerNote(noteRows, current.slug, now);
  const summaries = {
    you: toPartnerSummary(pair.you, fed.you),
    partner: pair.partner ? toPartnerSummary(pair.partner, fed.partner) : pendingPartnerSummary(state, pair.you),
  };

  return {
    currentPartner: summaries[current.slug],
    partners: summaries,
    couple: {
      tripStartDate: state.tripStartDate.toISOString(),
      returnDate: state.returnDate.toISOString(),
      petName: state.petName,
      petLevel: state.petLevel,
      petExp: state.petExp,
      expForNextLevel: state.petLevel >= MAX_LEVEL ? 0 : xpForLevel(state.petLevel),
      petStage: state.petStage,
      isRadiant: state.petStage === "adult" && hasRadiantFlair(state.petLevel),
      eggWarmedBy: state.eggWarmedBy,
      unseenEvolution: isUnseenEvolution(state.petStage, state.stageSeenBy, current.slug),
      currentStreak: evaluation.state.currentStreak,
      longestStreak: evaluation.state.longestStreak,
      freezeTokens: evaluation.state.freezeTokens,
      starsBalance: state.starsBalance,
      petRoom: currentPetRoom(state),
      petRoomMovedBy: state.petRoomMovedBy === "you" || state.petRoomMovedBy === "partner" ? state.petRoomMovedBy : null,
      petRoomMovedAt: state.petRoomMovedAt?.toISOString() ?? null,
    },
    bowl: { youFed: fed.you, partnerFed: fed.partner, state: evaluation.bowl },
    petMood: evaluation.mood,
    countdown,
    latestPartnerNote: note
      ? {
          partnerName: note.partnerName,
          partnerSlug: note.partnerSlug,
          note: note.note,
          mood: note.mood,
          createdAt: note.createdAt.toISOString(),
        }
      : null,
    quests: questRows.map(toQuestDTO),
    todayPrompt: promptRow ? toPromptDTO(promptRow, current.slug) : null,
    roomItems: itemRows.map(
      (item): RoomItemDTO => ({
        id: item.id,
        itemKey: item.itemKey,
        name: item.name,
        category: item.category,
        slot: item.slot,
        price: item.price,
        assetPath: item.assetPath,
        unlocked: item.unlockedAt !== null,
        isEquipped: item.isEquipped,
        placedRoom: item.placedRoom,
        placedSlot: item.placedSlot,
      }),
    ),
    milestones: [...milestoneRows]
      .sort((a, b) => (milestoneOrder.get(a.milestoneKey) ?? 99) - (milestoneOrder.get(b.milestoneKey) ?? 99))
      .map(
        (m): MilestoneDTO => ({
          id: m.id,
          milestoneKey: m.milestoneKey,
          title: m.title,
          description: m.description,
          unlockedAt: m.unlockedAt?.toISOString() ?? null,
        }),
      ),
    recentActivities: recentRows.map(
      ({ activity, partnerSlug, partnerName }): ActivityDTO => ({
        id: activity.id,
        partnerSlug,
        partnerName,
        localCycleDate: activity.localCycleDate,
        type: activity.type,
        mood: activity.mood,
        note: activity.note,
        photoKey: activity.photoKey,
        expEarned: activity.expEarned,
        starsEarned: activity.starsEarned,
        createdAt: activity.createdAt.toISOString(),
      }),
    ),
    // Only Partner 1 ever sees the invite; it is cleared once Partner 2 joins.
    pendingInvite: !pair.partner && current.slug === "you" ? pendingInviteFor(state) : null,
  };
}

const MILESTONE_ORDER = [
  "egg_hatch",
  "stage_young",
  "stage_teen",
  "stage_adult",
  "radiant_flair",
  "day_30_souvenir",
  "day_60_souvenir",
  "halfway",
  "day_120_souvenir",
  "day_150_souvenir",
  "streak_7",
  "streak_30",
  "reunion",
];

// ---------------------------------------------------------------------------
// Mutations

async function touchPartner(
  tx: Executor,
  partnerId: string,
  now: Date,
  awakeStatus?: "awake" | "asleep" | null,
): Promise<void> {
  await tx
    .update(partners)
    .set(awakeStatus ? { lastSeenAt: now, awakeStatus } : { lastSeenAt: now })
    .where(eq(partners.id, partnerId));
}

async function respond(partnerId: string, feedback: ActionFeedback, now: Date): Promise<MutationResponse> {
  return { feedback, state: await buildRoomState(partnerId, now) };
}

/** Updates last-seen without any game effect (used on login). */
export async function markPartnerSeen(partnerId: string, now: Date = new Date()): Promise<void> {
  await touchPartner(getDb(), partnerId, now);
}

export async function warmEgg(
  partnerId: string,
  input: { petName: string | null },
  now: Date = new Date(),
): Promise<MutationResponse> {
  const feedback = await getDb().transaction(async (tx) => {
    const pair = await loadPartners(tx);
    const current = findPartner(pair, partnerId);
    const state = await loadCoupleState(tx, true);
    if (state.petStage !== "egg") throw conflict("The egg already hatched!");

    const alreadyWarmed = state.eggWarmedBy.includes(current.slug);
    const warmedBy = Array.from(new Set([...state.eggWarmedBy, current.slug])).filter(
      (slug): slug is PartnerSlug => slug === "you" || slug === "partner",
    );
    const petName = input.petName ?? state.petName;
    await touchPartner(tx, partnerId, now);

    const bothWarmed = warmedBy.includes("you") && warmedBy.includes("partner");
    if (!bothWarmed) {
      await tx.update(coupleState).set({ eggWarmedBy: warmedBy, petName }).where(eq(coupleState.id, 1));
      return emptyFeedback(
        alreadyWarmed
          ? "You already warmed the egg. Waiting for your partner to warm it too."
          : "Egg warmed! Waiting for your partner to warm it too.",
        state.petLevel,
      );
    }

    const hatched = hatchEgg();
    await tx
      .update(coupleState)
      .set({
        eggWarmedBy: warmedBy,
        petName,
        petLevel: hatched.level,
        petExp: hatched.exp,
        petStage: hatched.stage,
        stageSeenBy: [],
      })
      .where(eq(coupleState.id, 1));
    await unlockMilestones(tx, ["egg_hatch"], now);
    const name = petName ? `${petName} hatched` : "The egg hatched";
    return {
      ...emptyFeedback(`${name} into a Lv. 1 Duckling! Quack!`, hatched.level),
      leveledUp: true,
      evolvedTo: hatched.stage,
      hatched: true,
    } satisfies ActionFeedback;
  });
  return respond(partnerId, feedback, now);
}

interface RecordActivityInput {
  partner: Partner;
  pair: PartnerPair;
  state: CoupleState;
  type: ActivityType;
  mood: string | null;
  note: string | null;
  photoKey: string | null;
  awakeStatus: "awake" | "asleep" | null;
  now: Date;
}

/**
 * Logs one activity and applies every side effect: EXP caps, quests, the
 * bowl/streak, EXP and Stars, evolution, and milestones. Call inside a
 * transaction that already holds the couple_state row lock.
 */
async function recordActivity(tx: Tx, input: RecordActivityInput): Promise<ActionFeedback> {
  const { partner, pair, state, type, now } = input;
  const localCycle = getLocalCycleDate(now, partner.timezone);
  const cycleDate = roomCycleDate(now);
  const hatched = state.petStage !== "egg";

  const [rewardedRow] = await tx
    .select({ n: count() })
    .from(activities)
    .where(
      and(
        eq(activities.partnerId, partner.id),
        eq(activities.localCycleDate, localCycle),
        eq(activities.type, type),
        gt(activities.starsEarned, 0),
      ),
    );
  const reward = getActivityReward(type, rewardedRow?.n ?? 0);
  const activityExp = hatched ? reward.exp : 0;

  await tx.insert(activities).values({
    partnerId: partner.id,
    localCycleDate: localCycle,
    type,
    mood: input.mood,
    note: input.note,
    photoKey: input.photoKey,
    expEarned: activityExp,
    starsEarned: reward.stars,
    createdAt: now,
  });
  await touchPartner(tx, partner.id, now, type === "checkin" ? input.awakeStatus : null);

  // Quests (shared by both partners) progress even when the EXP cap is hit.
  await ensureDailyRows(tx, cycleDate);
  const fed = await loadFedStatus(tx, pair, now);
  const activeQuests = await loadActiveQuests(tx, cycleDate, true);
  const questResult = applyQuestEvent(activeQuests, { type, note: input.note, partnersFed: fed.count }, now);
  for (const [i, quest] of questResult.quests.entries()) {
    const before = activeQuests[i];
    if (before && (before.progress !== quest.progress || before.completedAt !== quest.completedAt)) {
      await tx
        .update(quests)
        .set({ progress: quest.progress, completedAt: quest.completedAt })
        .where(eq(quests.id, quest.id));
    }
  }

  const streak = evaluateDailyBowlAndStreak({
    cycleDate,
    fed: { you: fed.you, partner: fed.partner },
    state: {
      currentStreak: state.currentStreak,
      longestStreak: state.longestStreak,
      lastStreakCycle: state.lastStreakCycle,
      freezeTokens: state.freezeTokens,
    },
    lastFedCycleDate: fed.count > 0 ? cycleDate : await loadLastFedRoomCycle(tx),
  });

  const questExp = hatched ? questResult.reward.exp : 0;
  const gain = applyExpGain(
    { level: state.petLevel, exp: state.petExp, stage: state.petStage },
    activityExp + questExp,
  );
  const starsEarned = reward.stars + questResult.reward.stars + gain.bonusStars;
  const evolvedTo = gain.evolved ? gain.stage : null;
  const mealRoom = petRoomAfterActivity(state, type);

  await tx
    .update(coupleState)
    .set({
      petLevel: gain.level,
      petExp: gain.exp,
      petStage: gain.stage,
      stageSeenBy: evolvedTo ? [] : state.stageSeenBy,
      currentStreak: streak.state.currentStreak,
      longestStreak: streak.state.longestStreak,
      lastStreakCycle: streak.state.lastStreakCycle,
      freezeTokens: streak.state.freezeTokens,
      starsBalance: state.starsBalance + starsEarned,
      ...(mealRoom ? { petRoom: mealRoom, petRoomMovedBy: partner.slug, petRoomMovedAt: now } : {}),
    })
    .where(eq(coupleState.id, 1));

  await unlockMilestones(
    tx,
    progressMilestoneKeys({ stage: gain.stage, level: gain.level, longestStreak: streak.state.longestStreak }),
    now,
  );

  const completedQuests = questResult.completed.map((q) => q.title);
  const leveledUp = gain.levelsGained > 0;
  return {
    expEarned: gain.expApplied,
    starsEarned,
    leveledUp,
    newLevel: gain.level,
    evolvedTo,
    completedQuests,
    message: activityMessage({
      type,
      capped: reward.capped,
      hatched,
      expEarned: gain.expApplied,
      starsEarned,
      evolvedTo,
      leveledUp,
      newLevel: gain.level,
      completedQuests,
    }),
  };
}

function uploadsDir(): string {
  return path.join(process.cwd(), "public", "uploads");
}

/** Writes a validated photo to public/uploads and returns its public key. */
async function savePhoto(dataUrl: string): Promise<{ photoKey: string; filePath: string }> {
  const photo = parsePhotoDataUrl(dataUrl);
  const fileName = `${randomUUID()}.${photo.ext}`;
  const dir = uploadsDir();
  await mkdir(dir, { recursive: true });
  const filePath = path.join(dir, fileName);
  await writeFile(filePath, photo.bytes, { flag: "wx" });
  return { photoKey: `${UPLOADS_PUBLIC_PREFIX}/${fileName}`, filePath };
}

export async function logActivity(
  partnerId: string,
  input: ActivityInput,
  now: Date = new Date(),
): Promise<MutationResponse> {
  const saved = input.type === "photo" && input.photoDataUrl ? await savePhoto(input.photoDataUrl) : null;
  try {
    const feedback = await getDb().transaction(async (tx) => {
      const pair = await loadPartners(tx);
      const partner = findPartner(pair, partnerId);
      const state = await loadCoupleState(tx, true);
      return recordActivity(tx, {
        partner,
        pair,
        state,
        type: input.type,
        mood: input.mood,
        note: input.note,
        photoKey: saved?.photoKey ?? null,
        awakeStatus: input.awakeStatus,
        now,
      });
    });
    return await respond(partnerId, feedback, now);
  } catch (error) {
    if (saved) await unlink(saved.filePath).catch(() => undefined);
    throw error;
  }
}

export async function answerPrompt(
  partnerId: string,
  input: { cycleDate: CycleDate | null; text: string },
  now: Date = new Date(),
): Promise<MutationResponse> {
  const today = roomCycleDate(now);
  const cycleDate = input.cycleDate ?? today;
  // Allow yesterday so an answer typed just before the 4 AM rollover still lands.
  if (cycleDate !== today && cycleDate !== addDays(today, -1)) {
    throw badRequest("You can only answer today's prompt.");
  }

  const feedback = await getDb().transaction(async (tx) => {
    const pair = await loadPartners(tx);
    const partner = findPartner(pair, partnerId);
    const state = await loadCoupleState(tx, true);
    await ensureDailyRows(tx, today);

    const [entry] = await tx
      .select()
      .from(promptEntries)
      .where(eq(promptEntries.cycleDate, cycleDate))
      .limit(1)
      .for("update");
    if (!entry) throw notFound("That prompt doesn't exist.");
    if (entry.answers[partner.slug]) throw conflict("You already answered this prompt.");

    const answers = { ...entry.answers, [partner.slug]: { text: input.text, answeredAt: now.toISOString() } };
    await tx.update(promptEntries).set({ answers }).where(eq(promptEntries.id, entry.id));

    // The answer text stays on the prompt entry, not the activity, so it never leaks via notes.
    const result = await recordActivity(tx, {
      partner,
      pair,
      state,
      type: "prompt",
      mood: null,
      note: null,
      photoKey: null,
      awakeStatus: null,
      now,
    });
    const partnerAnswered = Boolean(answers[otherSlug(partner.slug)]);
    return {
      ...result,
      message: partnerAnswered
        ? `${result.message} Your partner's answer is unlocked!`
        : `${result.message} Their answer will unlock once they reply.`,
    };
  });
  return respond(partnerId, feedback, now);
}

export async function shopAction(
  partnerId: string,
  input: ShopInput,
  now: Date = new Date(),
): Promise<MutationResponse> {
  const feedback = await getDb().transaction(async (tx) => {
    const pair = await loadPartners(tx);
    findPartner(pair, partnerId);
    const state = await loadCoupleState(tx, true);
    const items = await tx.select().from(roomItems).for("update");
    const item = items.find((i) => i.itemKey === input.itemKey);
    if (!item) throw notFound("That item isn't in the shop.");
    const unlocked = item.unlockedAt !== null;
    const isDecor = item.category === "furniture";
    const placement = input.placedRoom && input.placedSlot ? { room: input.placedRoom, slot: input.placedSlot } : null;
    let starsBalance = state.starsBalance;

    if (input.action === "buy") {
      if (unlocked) throw conflict(`You already own the ${item.name}.`);
      if (item.category === "prop" || item.price <= 0) throw badRequest(`The ${item.name} can't be bought.`);
    } else if (!unlocked) {
      throw badRequest(`Unlock the ${item.name} first.`);
    }

    // Plan every change (and validate placement) before spending Stars.
    const candidates = items.map(
      (i): PlacementCandidate => ({
        itemKey: i.itemKey,
        name: i.name,
        category: i.category,
        slot: i.slot,
        unlocked: i.unlockedAt !== null || i.id === item.id,
        isEquipped: i.isEquipped,
        placedRoom: i.placedRoom,
        placedSlot: i.placedSlot,
      }),
    );
    let changes: Array<Pick<ItemChange, "itemKey" | "isEquipped"> & Partial<ItemChange>>;
    if (input.action === "place" && !placement) {
      throw badRequest(`Pick a spot for the ${item.name}.`);
    } else if (placement) {
      changes = planPlacement(candidates, item.itemKey, placement.room, placement.slot);
    } else if (input.action === "unequip") {
      changes = planUnequip(candidates, item.itemKey);
    } else if (isDecor) {
      // Decor without a spot stays in the inventory; equipping needs a slot.
      if (input.action === "equip") throw badRequest(`Pick a spot in one of your rooms for the ${item.name}.`);
      changes = [];
    } else {
      changes = planEquipChanges(candidates, item.itemKey, true);
    }

    if (input.action === "buy") {
      if (starsBalance < item.price) {
        throw badRequest(`You need ${item.price - starsBalance} more Stars for the ${item.name}.`);
      }
      starsBalance -= item.price;
      await tx.update(coupleState).set({ starsBalance }).where(eq(coupleState.id, 1));
      await tx.update(roomItems).set({ unlockedAt: now }).where(eq(roomItems.id, item.id));
    }
    for (const { itemKey, ...set } of changes) {
      await tx.update(roomItems).set(set).where(eq(roomItems.itemKey, itemKey));
    }
    await touchPartner(tx, partnerId, now);

    const where = placement ? ROOMS[placement.room].label : null;
    const displaced = changes
      .filter((c) => c.itemKey !== item.itemKey && c.placedRoom === null)
      .map((c) => items.find((i) => i.itemKey === c.itemKey)?.name)
      .filter(Boolean);
    const swapNote = displaced.length > 0 ? ` The ${displaced.join(" and ")} went back to your inventory.` : "";
    let message: string;
    if (input.action === "buy") {
      message = where
        ? `Bought the ${item.name} for ${item.price} Stars and placed it in the ${where}!`
        : isDecor
          ? `Bought the ${item.name} for ${item.price} Stars! Pick a spot for it in your rooms.`
          : `Bought the ${item.name} for ${item.price} Stars! It's in the room now.`;
    } else if (input.action === "place") {
      message = `Placed the ${item.name} in the ${where}.`;
    } else if (input.action === "equip") {
      message = `Equipped the ${item.name}.`;
    } else {
      message = `Put away the ${item.name}.`;
    }
    return emptyFeedback(message + swapNote, state.petLevel);
  });
  return respond(partnerId, feedback, now);
}

/** Moves the shared duck to another floor so both partners see it there. */
export async function movePetToRoom(
  partnerId: string,
  room: RoomId,
  now: Date = new Date(),
): Promise<MovePetResponse> {
  const moved = await getDb().transaction(async (tx) => {
    const pair = await loadPartners(tx);
    const partner = findPartner(pair, partnerId);
    const state = await loadCoupleState(tx, true);
    if (state.petStage === "egg" && room !== "living") throw conflict(EGG_STAYS_IN_LIVING_MESSAGE);
    if (state.petRoom === room) return false;

    await tx
      .update(coupleState)
      .set({ petRoom: room, petRoomMovedBy: partner.slug, petRoomMovedAt: now })
      .where(eq(coupleState.id, 1));
    await touchPartner(tx, partnerId, now);
    return true;
  });
  return { moved, state: await buildRoomState(partnerId, now) };
}

export async function markEvolutionSeen(
  partnerId: string,
  now: Date = new Date(),
): Promise<{ ok: true; state: RoomStateResponse }> {
  await getDb().transaction(async (tx) => {
    const pair = await loadPartners(tx);
    const partner = findPartner(pair, partnerId);
    const state = await loadCoupleState(tx, true);
    if (!state.stageSeenBy.includes(partner.slug)) {
      await tx
        .update(coupleState)
        .set({ stageSeenBy: [...state.stageSeenBy, partner.slug] })
        .where(eq(coupleState.id, 1));
    }
  });
  return { ok: true, state: await buildRoomState(partnerId, now) };
}

export async function updateSettings(
  partnerId: string,
  input: SettingsInput,
  now: Date = new Date(),
): Promise<{ state: RoomStateResponse }> {
  await getDb().transaction(async (tx) => {
    const pair = await loadPartners(tx);
    findPartner(pair, partnerId);
    const state = await loadCoupleState(tx, true);

    const tripStartDate = input.tripStartDate ?? state.tripStartDate;
    const returnDate = input.returnDate ?? state.returnDate;
    if (returnDate.getTime() <= tripStartDate.getTime()) {
      throw badRequest("Return date must be after the trip start date.");
    }

    const coupleChanges: Partial<typeof coupleState.$inferInsert> = {};
    if (input.petName !== undefined) coupleChanges.petName = input.petName;
    if (input.tripStartDate) coupleChanges.tripStartDate = input.tripStartDate;
    if (input.returnDate) coupleChanges.returnDate = input.returnDate;
    if (Object.keys(coupleChanges).length > 0) {
      await tx.update(coupleState).set(coupleChanges).where(eq(coupleState.id, 1));
    }

    const partnerChanges: Partial<typeof partners.$inferInsert> = { lastSeenAt: now };
    if (input.partnerName) partnerChanges.name = input.partnerName;
    if (input.timezone) partnerChanges.timezone = input.timezone;
    await tx.update(partners).set(partnerChanges).where(eq(partners.id, partnerId));
  });
  return { state: await buildRoomState(partnerId, now) };
}

