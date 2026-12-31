/**
 * Multi-tenant room state service: builds RoomStateResponse snapshots and runs
 * every house mutation inside a transaction locking that house's row so
 * concurrent actions from both housemates serialize cleanly.
 */

import { randomBytes } from "node:crypto";
import { and, count, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { getDb, type Database } from "@/db";
import {
  MILESTONE_CATALOG,
  ROOM_ITEM_CATALOG,
  STARTER_ITEM_KEYS,
  ensureHouseStarterItems,
  findCatalogItem,
  otherAvatarKey,
  unlockHouseMilestones,
} from "@/db/catalog";
import {
  activities,
  chapters,
  hiddenGifts,
  houseItems,
  houseMembers,
  houseMilestones,
  houses,
  pantryTreats,
  pets,
  promptEntries,
  quests,
  type ChapterRow,
  type FeastTrayRecord,
  type HiddenGift,
  type House,
  type HouseItem,
  type HouseMember,
  type PartnerSlug,
  type PantryTreat,
  type PetRow,
  type PromptEntriesAnswers,
  type PromptEntry,
  type Quest,
  type StoredPushSubscription,
} from "@/db/schema";
import type {
  ActionFeedback,
  ActivityDTO,
  CatFlashbackDTO,
  ChapterArchiveDTO,
  HiddenGiftSummaryDTO,
  HouseWeatherDTO,
  HouseUpdateKind,
  MemoriesResponse,
  MilestoneDTO,
  MovePetResponse,
  MutationResponse,
  PantryTreatDTO,
  PartnerSummary,
  PendingAdoptionDTO,
  PendingInviteDTO,
  PetDTO,
  PromptDTO,
  QuestDTO,
  RoomItemDTO,
  RoomStateResponse,
} from "@/lib/api-types";
import { invalidateAuthCache, verifyPasscode } from "@/lib/auth";
import { getChapterState, type ChapterState } from "@/lib/game/countdown";
import {
  MAX_LEVEL,
  applyExpGain,
  getActivityReward,
  getBonusReward,
  hasRadiantFlair,
  hatchEgg,
  xpForLevel,
  type ActivityType,
  type PetStage,
} from "@/lib/game/progression";
import { promptForCycle } from "@/lib/game/prompts";
import {
  QUEST_CATALOG,
  applyQuestEvent,
  buildQuestRows,
  weeklyCycleDate,
  type QuestKey,
} from "@/lib/game/quests";
import { evaluatePairBowlDates, getLocalCycleDate } from "@/lib/game/streak";
import {
  addDays,
  cycleDateToDayNumber,
  formatCycleDate,
  getZonedParts,
  isValidTimeZone,
  zonedTimeToUtc,
  type CycleDate,
} from "@/lib/game/time";
import {
  PET_SPECIES,
  SPECIES_CATALOG,
  TREAT_META,
  availableAdoptionSlots,
  companionStageForBowls,
  feastRecipeForPair,
  isFavoriteTreat,
  nextAdoptionThreshold,
  treatRewardForActivity,
  type PetSpecies,
  type TreatType,
} from "@/lib/pets";
import { ROOMS, ROOM_IDS, effectivePlacement, isRoomId, wingForRoom, type RoomId } from "@/lib/room-slots";
import { ApiError, badRequest, conflict, notFound } from "./errors";
import { sendPartnerPush } from "./push";
import {
  FEEDING_ACTIVITY_TYPES,
  activityMessage,
  countdownMilestoneKeys,
  emptyFeedback,
  isFeedingActivity,
  isUnseenEvolution,
  otherSlug,
  pickLatestPartnerNote,
  planPlacement,
  planUnequip,
  progressMilestoneKeys,
  toPromptDTO,
  type ItemChange,
  type PlacementCandidate,
} from "./room-logic";
import {
  UPLOADS_PUBLIC_PREFIX,
  deleteUploadedPhoto,
  saveUploadedPhoto,
  validatePhotoFilename,
} from "./uploads";
import type {
  ActivityInput,
  AdoptPetInput,
  CreateChapterInput,
  CreateGiftInput,
  DeleteAccountInput,
  MemoriesQuery,
  SettingsInput,
  ShopInput,
  TreatActionInput,
} from "./validation";
import { MAX_PASSCODE_LENGTH, parsePhotoDataUrl } from "./validation";
import {
  getCachedCityWeather,
  getCityWeather,
} from "./weather";
import { publishHouseUpdate } from "./realtime";
import {
  getCachedRoomSnapshot,
  getCachedSyncMeta,
  invalidateHouseCache,
  invalidateOtherHouseMembers,
  loadHouseSnapshotSingleQuery,
  loadSyncMetaSingleQuery,
  setCachedRoomSnapshot,
  setCachedSyncMeta,
  type RawFlashbackPhotoRow,
} from "./room-snapshot";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Executor = Database | Tx;

const RECENT_ACTIVITY_LIMIT = 30;
const NOTE_CANDIDATE_LIMIT = 20;
const MAX_PETS_PER_ROOM = 2;
const ADOPTION_REVEAL_STARS = 20;
const FAVORITE_DISCOVERY_BONUS = { exp: 15, stars: 10 } as const;
const FEAST_COMPLETION_REWARD = { exp: 35, stars: 15 } as const;
const GIFT_FOUND_REWARD = { exp: 10, stars: 5 } as const;
const FED_HISTORY_LIMIT = 400;
const ROOM_WEATHER_TIMEOUT_MS = 500;
const SYNC_TOKEN_BUCKET_MS = 15 * 60 * 1000;
/**
 * Daily cap for hiding gifts per member per local cycle. Note: `BONUS_DAILY_CAPS.gift`
 * in `progression.ts` is 2 for EXP rewards (locked by progression tests); we allow
 * hiding up to 3 surprises per day.
 */
const MAX_HIDDEN_GIFTS_PER_DAY = 3;
const SHELF_SLOTS = ["shelf_1", "shelf_2", "shelf_3", "shelf_4"] as const;
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export { UPLOADS_PUBLIC_PREFIX };

/** Formats a plain YYYY-MM-DD date in the given IANA timezone without UTC off-by-one shifts. */
export function formatDayInTimeZone(date: Date, timeZone: string): CycleDate {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const parts = getZonedParts(date, safeTz);
  return formatCycleDate(parts.year, parts.month, parts.day);
}

/** Deterministic composite polling token capturing revision, member local dates, and 15-min bucket. */
export function computeSyncToken(
  house: Pick<House, "revision">,
  pair: { you: Pick<HouseMember, "timezone">; partner: Pick<HouseMember, "timezone"> | null },
  now: Date = new Date(),
): string {
  const youCycle = getLocalCycleDate(now, pair.you.timezone);
  const partnerCycle = pair.partner ? getLocalCycleDate(now, pair.partner.timezone) : "none";
  const bucket = Math.floor(now.getTime() / SYNC_TOKEN_BUCKET_MS);
  return `${house.revision}:${youCycle}:${partnerCycle}:${bucket}`;
}

function formatShortCycleDate(cycleDate: CycleDate): string {
  const [yearStr, monthStr, dayStr] = cycleDate.split("-");
  const monthIdx = Number(monthStr) - 1;
  const day = Number(dayStr);
  const month = SHORT_MONTHS[monthIdx];
  if (!yearStr || !month || !Number.isFinite(day) || day < 1) return cycleDate;
  return `${month} ${day}`;
}

/** A house member's 4:00 AM local cycle date. */
export function memberCycleDate(member: Pick<HouseMember, "timezone">, now: Date): CycleDate {
  return getLocalCycleDate(now, member.timezone);
}

// ---------------------------------------------------------------------------
// Loaders

export interface HouseMemberPair {
  you: HouseMember;
  partner: HouseMember | null;
}

const NOT_SET_UP_MESSAGE = "MeAwake isn't set up yet. Open /onboarding to create your room.";

async function loadHouse(exec: Executor, houseId: string, forUpdate = false): Promise<House> {
  const query = exec.select().from(houses).where(eq(houses.id, houseId)).limit(1);
  const [row] = forUpdate ? await query.for("update") : await query;
  if (!row) throw new ApiError(409, NOT_SET_UP_MESSAGE);
  return row;
}

async function loadHouseMembers(exec: Executor, houseId: string): Promise<HouseMemberPair> {
  const rows = await exec.select().from(houseMembers).where(eq(houseMembers.houseId, houseId));
  const you = rows.find((p) => p.slug === "you");
  const partner = rows.find((p) => p.slug === "partner") ?? null;
  if (!you) throw new ApiError(409, NOT_SET_UP_MESSAGE);
  return { you, partner };
}

/** Creator's IANA timezone, used as the house's canonical timezone for plain YYYY-MM-DD chapter dates. */
export async function getHouseTimezone(houseId: string, exec: Executor = getDb()): Promise<string> {
  const [creator] = await exec
    .select({ timezone: houseMembers.timezone })
    .from(houseMembers)
    .where(and(eq(houseMembers.houseId, houseId), eq(houseMembers.slug, "you")))
    .limit(1);
  if (!creator) throw new ApiError(409, NOT_SET_UP_MESSAGE);
  return creator.timezone;
}

function findMember(pair: HouseMemberPair, memberId: string): HouseMember {
  const found = [pair.you, pair.partner].find((p) => p?.id === memberId);
  if (!found) throw new ApiError(401, "Please sign in again.");
  return found;
}

async function resolveMemberAndHouse(
  exec: Executor,
  memberId: string,
  forUpdate = false,
): Promise<{ member: HouseMember; pair: HouseMemberPair; house: House }> {
  const [me] = await exec.select().from(houseMembers).where(eq(houseMembers.id, memberId)).limit(1);
  if (!me) throw new ApiError(401, "Please sign in again.");
  // Lock the house row first so concurrent mutations serialize cleanly before reading children.
  const house = await loadHouse(exec, me.houseId, forUpdate);
  const pair = await loadHouseMembers(exec, me.houseId);
  const member = findMember(pair, memberId);
  return { member, pair, house };
}

async function loadHousePets(exec: Executor, houseId: string, forUpdate = false): Promise<PetRow[]> {
  const query = exec
    .select()
    .from(pets)
    .where(eq(pets.houseId, houseId))
    .orderBy(desc(pets.isStarter), pets.adoptedAt);
  return forUpdate ? query.for("update") : query;
}

function findStarterPet(housePets: readonly PetRow[]): PetRow {
  const starter = housePets.find((p) => p.isStarter) ?? housePets.find((p) => p.species === "duck");
  if (!starter) throw new ApiError(409, "No starter pet found for this house.");
  return starter;
}

function findTargetPet(housePets: readonly PetRow[], petId?: string): PetRow {
  if (!petId) return findStarterPet(housePets);
  const found = housePets.find((p) => p.id === petId);
  if (!found) throw notFound("Pet not found in your house.");
  return found;
}

/** Today's quests and prompt for this house & cycle date. Safe to call on every read. */
async function ensureDailyRows(
  exec: Executor,
  house: Pick<House, "id" | "relationshipType">,
  cycleDate: CycleDate,
): Promise<void> {
  await exec
    .insert(quests)
    .values(buildQuestRows(cycleDate).map((row) => ({ ...row, houseId: house.id })))
    .onConflictDoNothing();
  await exec
    .insert(promptEntries)
    .values({
      houseId: house.id,
      cycleDate,
      promptText: promptForCycle(cycleDate, house.relationshipType),
    })
    .onConflictDoNothing({ target: [promptEntries.houseId, promptEntries.cycleDate] });
}

/** Unlocks chapter souvenirs safely (avoiding shelf collisions) and chapter milestones. */
async function syncChapterUnlocks(
  exec: Executor,
  house: House,
  now: Date,
  existingItems?: HouseItem[],
  existingMilestones?: { milestoneKey: string }[],
): Promise<{ chapter: ChapterState; insertedItems: HouseItem[]; unlockedMilestoneKeys: string[] }> {
  const chapter = getChapterState({
    now,
    chapterType: house.chapterType,
    title: house.chapterTitle,
    startDate: house.chapterStartDate,
    endDate: house.chapterEndDate,
  });

  let insertedItems: HouseItem[] = [];
  const knownSouvenirs = chapter.souvenirsUnlocked.filter((key) => Boolean(findCatalogItem(key)));
  if (knownSouvenirs.length > 0) {
    const ownedRows =
      existingItems ??
      (await exec.select().from(houseItems).where(eq(houseItems.houseId, house.id)));
    const ownedKeys = new Set(ownedRows.map((row) => row.itemKey));
    const missingSouvenirs = knownSouvenirs.filter((key) => !ownedKeys.has(key));
    if (missingSouvenirs.length > 0) {
      const occupiedShelves = new Set<string>();
      for (const row of ownedRows) {
        const def = findCatalogItem(row.itemKey);
        if (!def) continue;
        const at = effectivePlacement({
          category: def.category,
          slot: def.slot,
          isEquipped: row.isEquipped,
          placedRoom: row.placedRoom,
          placedSlot: row.placedSlot,
        });
        if (at && at.room === "living") occupiedShelves.add(at.slot);
      }

      const toInsert = missingSouvenirs.map((itemKey) => {
        const def = findCatalogItem(itemKey)!;
        const preferredSlot = def.slot && !occupiedShelves.has(def.slot) ? def.slot : null;
        const assignedSlot =
          preferredSlot ?? SHELF_SLOTS.find((slot) => !occupiedShelves.has(slot)) ?? null;
        if (assignedSlot) {
          occupiedShelves.add(assignedSlot);
          return {
            houseId: house.id,
            itemKey,
            unlockedAt: now,
            isEquipped: true,
            placedRoom: "living" as const,
            placedSlot: assignedSlot,
          };
        }
        return {
          houseId: house.id,
          itemKey,
          unlockedAt: now,
          isEquipped: false,
          placedRoom: null,
          placedSlot: null,
        };
      });

      if (toInsert.length > 0) {
        insertedItems = await exec
          .insert(houseItems)
          .values(toInsert)
          .onConflictDoNothing({ target: [houseItems.houseId, houseItems.itemKey] })
          .returning();
      }
    }
  }

  const candidateMilestones = countdownMilestoneKeys(chapter);
  const existingMilestoneSet = existingMilestones
    ? new Set(existingMilestones.map((m) => m.milestoneKey))
    : null;
  const missingMilestones = existingMilestoneSet
    ? candidateMilestones.filter((key) => !existingMilestoneSet.has(key))
    : candidateMilestones;

  const unlockedMilestoneKeys =
    missingMilestones.length > 0
      ? await unlockHouseMilestones(exec, house.id, missingMilestones, now)
      : [];
  return { chapter, insertedItems, unlockedMilestoneKeys };
}

/** Recent distinct feeding cycle dates for both members, safe across 12h+ timezones. */
async function loadRecentFedCycles(
  exec: Executor,
  houseId: string,
  pair: HouseMemberPair,
): Promise<{ youCycles: CycleDate[]; partnerCycles: CycleDate[] }> {
  const rows = await exec
    .select({
      partnerId: activities.partnerId,
      localCycleDate: activities.localCycleDate,
    })
    .from(activities)
    .where(
      and(
        eq(activities.houseId, houseId),
        inArray(activities.type, [...FEEDING_ACTIVITY_TYPES]),
        isNull(activities.authorName),
      ),
    )
    .groupBy(activities.partnerId, activities.localCycleDate)
    .orderBy(desc(activities.localCycleDate))
    .limit(FED_HISTORY_LIMIT);

  const youCycles: CycleDate[] = [];
  const partnerCycles: CycleDate[] = [];
  for (const row of rows) {
    if (row.partnerId === pair.you.id) youCycles.push(row.localCycleDate);
    else if (pair.partner && row.partnerId === pair.partner.id) {
      partnerCycles.push(row.localCycleDate);
    }
  }
  return { youCycles, partnerCycles };
}

function evaluateHouseBowl(
  house: Pick<House, "currentStreak" | "longestStreak" | "lastStreakCycle" | "freezeTokens">,
  pair: HouseMemberPair,
  viewerSlug: PartnerSlug,
  fedCycles: { youCycles: CycleDate[]; partnerCycles: CycleDate[] },
  now: Date,
) {
  const youCycle = memberCycleDate(pair.you, now);
  const partnerCycle = pair.partner ? memberCycleDate(pair.partner, now) : youCycle;
  const viewerCycle = viewerSlug === "you" ? youCycle : partnerCycle;
  const otherCycle = viewerSlug === "you" ? partnerCycle : youCycle;
  const viewerFedCycles = viewerSlug === "you" ? fedCycles.youCycles : fedCycles.partnerCycles;
  const partnerFedCycles = viewerSlug === "you" ? fedCycles.partnerCycles : fedCycles.youCycles;

  const evalResult = evaluatePairBowlDates({
    viewerCycle,
    partnerCycle: otherCycle,
    viewerFedCycles,
    partnerFedCycles,
    state: {
      currentStreak: house.currentStreak,
      longestStreak: house.longestStreak,
      lastStreakCycle: house.lastStreakCycle,
      freezeTokens: house.freezeTokens,
    },
  });

  const youFed = viewerSlug === "you" ? evalResult.viewerFed : evalResult.partnerFed;
  const partnerFed = viewerSlug === "you" ? evalResult.partnerFed : evalResult.viewerFed;
  return { ...evalResult, youFed, partnerFed, count: Number(youFed) + Number(partnerFed) };
}

async function loadActiveQuests(
  exec: Executor,
  houseId: string,
  cycleDate: CycleDate,
  forUpdate = false,
): Promise<Quest[]> {
  const query = exec
    .select()
    .from(quests)
    .where(
      and(
        eq(quests.houseId, houseId),
        or(
          and(eq(quests.scope, "daily"), eq(quests.cycleDate, cycleDate)),
          and(eq(quests.scope, "weekly"), eq(quests.cycleDate, weeklyCycleDate(cycleDate))),
        ),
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

async function bumpRevision(exec: Executor, houseId: string, now: Date): Promise<void> {
  await exec
    .update(houses)
    .set({ revision: sql`${houses.revision} + 1`, updatedAt: now })
    .where(eq(houses.id, houseId));
}

async function awardTreat(
  exec: Executor,
  houseId: string,
  treatType: TreatType,
  earnedBySlug: PartnerSlug | null,
  now: Date,
): Promise<void> {
  await exec.insert(pantryTreats).values({
    houseId,
    treatType,
    earnedBySlug,
    createdAt: now,
  });
}

// ---------------------------------------------------------------------------
// DTO mapping

function toPartnerSummary(member: HouseMember, fedToday: boolean): PartnerSummary {
  return {
    id: member.id,
    slug: member.slug,
    name: member.name,
    cityLabel: member.cityLabel,
    timezone: member.timezone,
    avatarKey: member.avatarKey,
    awakeStatus: member.awakeStatus,
    lastSeenAt: member.lastSeenAt?.toISOString() ?? null,
    fedToday,
    joined: true,
  };
}

export const PENDING_PARTNER_ID = "pending";
const PENDING_PARTNER_TIMEZONE = "UTC";

type InviteFields = Pick<
  House,
  "inviteToken" | "inviteUsedAt" | "invitedPartnerName" | "invitedPartnerCity"
>;

/** Placeholder for Partner 2 while the invite link is still open. */
export function pendingPartnerSummary(
  house: InviteFields,
  you: Pick<HouseMember, "avatarKey" | "timezone">,
): PartnerSummary {
  return {
    id: PENDING_PARTNER_ID,
    slug: "partner",
    name: house.invitedPartnerName ?? "Your Partner",
    cityLabel: house.invitedPartnerCity ?? "Home",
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

export function pendingInviteFor(house: InviteFields): PendingInviteDTO | null {
  if (!house.inviteToken || house.inviteUsedAt) return null;
  return {
    token: house.inviteToken,
    joinPath: joinPathForToken(house.inviteToken),
    invitedName: house.invitedPartnerName ?? "Your Partner",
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

function toPetDTO(pet: PetRow, viewerSlug: PartnerSlug): PetDTO {
  return {
    id: pet.id,
    species: pet.species,
    coat: pet.coat,
    temperament: pet.temperament,
    name: pet.name,
    stage: pet.stage,
    level: pet.level,
    exp: pet.exp,
    expForNextLevel:
      pet.isStarter && pet.level < MAX_LEVEL && pet.stage !== "egg" ? xpForLevel(pet.level) : 0,
    isRadiant: pet.isStarter && pet.stage === "adult" && hasRadiantFlair(pet.level),
    room: currentPetRoom(pet),
    movedBy: pet.movedBy ?? null,
    movedAt: pet.movedAt?.toISOString() ?? null,
    equippedHeadKey: pet.equippedHeadKey ?? null,
    equippedNeckKey: pet.equippedNeckKey ?? null,
    fullBowlsWithPet: pet.fullBowlsWithPet,
    pickedBySlug: pet.pickedBySlug ?? null,
    namedBySlug: pet.namedBySlug ?? null,
    favoriteTreatDiscovered: pet.favoriteTreatDiscoveredBy !== null,
    favoriteTreatDiscoveredBy: pet.favoriteTreatDiscoveredBy ?? null,
    isStarter: pet.isStarter,
    eggWarmedBy: pet.eggWarmedBy,
    unseenEvolution: isUnseenEvolution(pet.stage, pet.stageSeenBy, viewerSlug),
    adoptedAt: pet.adoptedAt.toISOString(),
  };
}

function toPendingAdoptionDTO(
  house: House,
  pair: HouseMemberPair,
  viewer: HouseMember,
): PendingAdoptionDTO | null {
  const pending = house.pendingAdoption;
  if (!pending) return null;
  const picker = [pair.you, pair.partner].find((m) => m?.id === pending.pickedByMemberId) ?? pair.you;
  const isPicker = pending.pickedByMemberId === viewer.id;
  const canReveal = !pair.partner || !isPicker;
  const includeRevealInfo = isPicker || canReveal;
  return {
    thresholdIndex: pending.thresholdIndex,
    pickedByMemberId: pending.pickedByMemberId,
    pickedBySlug: picker.slug,
    pickedByName: picker.name,
    pickedAt: pending.pickedAt,
    canReveal,
    ...(includeRevealInfo
      ? {
          species: pending.species,
          coat: pending.coat,
          temperament: pending.temperament,
        }
      : {}),
  };
}

function toPantryTreatDTO(row: PantryTreat): PantryTreatDTO {
  return {
    id: row.id,
    treatType: row.treatType,
    earnedBySlug: row.earnedBySlug ?? null,
    savedForSlug: row.savedForSlug ?? null,
    note: row.note ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toHiddenGiftDTO(row: HiddenGift, viewerSlug: PartnerSlug): HiddenGiftSummaryDTO {
  const isForViewer = row.fromSlug !== viewerSlug;
  const shouldRevealPayload = row.foundAt !== null || !isForViewer;
  return {
    id: row.id,
    room: isRoomId(row.room) ? row.room : "living",
    hotspotKey: row.hotspotKey,
    fromSlug: row.fromSlug,
    kind: row.kind,
    isForViewer,
    foundAt: row.foundAt?.toISOString() ?? null,
    foundBySlug: row.foundBySlug ?? null,
    createdAt: row.createdAt.toISOString(),
    ...(shouldRevealPayload
      ? {
          note: row.note ?? null,
          photoKey: row.photoKey ?? null,
          treatType: row.treatType ?? null,
        }
      : {}),
  };
}

function toChapterArchiveDTO(row: ChapterRow): ChapterArchiveDTO {
  return {
    id: row.id,
    chapterType: row.chapterType,
    title: row.title,
    startDate: row.startDate.toISOString(),
    endDate: row.endDate?.toISOString() ?? null,
    completedAt: row.completedAt.toISOString(),
    summary: row.summaryJson,
  };
}

/** Public partner shape (never includes the passcode hash). */
export async function getPartnerSummary(member: HouseMember, now: Date = new Date()): Promise<PartnerSummary> {
  const db = getDb();
  const cycle = memberCycleDate(member, now);
  const [row] = await db
    .select({ n: count() })
    .from(activities)
    .where(
      and(
        eq(activities.houseId, member.houseId),
        eq(activities.partnerId, member.id),
        eq(activities.localCycleDate, cycle),
        inArray(activities.type, [...FEEDING_ACTIVITY_TYPES]),
        isNull(activities.authorName),
      ),
    );
  return toPartnerSummary(member, (row?.n ?? 0) > 0);
}

// ---------------------------------------------------------------------------
// Cat Memory Flashback helper

function pickCatFlashback(
  photoRows: readonly RawFlashbackPhotoRow[],
  promptRows: readonly PromptEntry[],
  houseId: string,
  viewerSlug: PartnerSlug,
  viewerCycleDate: CycleDate,
  seedOffset = 0,
): CatFlashbackDTO | null {
  const candidates: CatFlashbackDTO[] = [];
  for (const photo of photoRows) {
    if (!photo.photoKey) continue;
    candidates.push({
      kind: "photo",
      id: photo.id,
      cycleDate: photo.localCycleDate,
      createdAt: photo.createdAt.toISOString(),
      title: photo.note ? photo.note.slice(0, 60) : `Snapshot from ${formatShortCycleDate(photo.localCycleDate)}`,
      note: photo.note,
      photoKey: photo.photoKey,
      partnerName: photo.authorName ?? photo.partnerName,
    });
  }
  for (const prompt of promptRows) {
    const mine = prompt.answers[viewerSlug]?.text ?? null;
    const theirs = prompt.answers[otherSlug(viewerSlug)]?.text ?? null;
    if (!mine && !theirs) continue;
    candidates.push({
      kind: "prompt",
      id: prompt.id,
      cycleDate: prompt.cycleDate,
      createdAt: `${prompt.cycleDate}T12:00:00.000Z`,
      title: `Memory from ${formatShortCycleDate(prompt.cycleDate)}`,
      promptText: prompt.promptText,
      yourAnswer: mine,
      partnerAnswer: theirs,
    });
  }

  if (candidates.length === 0) return null;
  const hash =
    cycleDateToDayNumber(viewerCycleDate) +
    seedOffset +
    houseId.split("").reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const idx = ((hash % candidates.length) + candidates.length) % candidates.length;
  return candidates[idx] ?? null;
}

export async function catMemoryFlashback(
  exec: Executor,
  houseId: string,
  viewerSlug: PartnerSlug,
  viewerCycleDate: CycleDate,
  seedOffset = 0,
): Promise<CatFlashbackDTO | null> {
  const [photoRows, promptRows] = await Promise.all([
    exec
      .select({
        id: activities.id,
        localCycleDate: activities.localCycleDate,
        note: activities.note,
        photoKey: activities.photoKey,
        authorName: activities.authorName,
        createdAt: activities.createdAt,
        partnerName: houseMembers.name,
      })
      .from(activities)
      .innerJoin(houseMembers, eq(activities.partnerId, houseMembers.id))
      .where(and(eq(activities.houseId, houseId), isNotNull(activities.photoKey)))
      .orderBy(desc(activities.createdAt))
      .limit(40),
    exec
      .select()
      .from(promptEntries)
      .where(and(eq(promptEntries.houseId, houseId), lt(promptEntries.cycleDate, viewerCycleDate)))
      .orderBy(desc(promptEntries.cycleDate))
      .limit(40),
  ]);

  return pickCatFlashback(photoRows, promptRows, houseId, viewerSlug, viewerCycleDate, seedOffset);
}

// ---------------------------------------------------------------------------
// Pet room

export const EGG_STAYS_IN_LIVING_MESSAGE = "The egg stays cozy in 1F Living until it hatches!";

/** The floor a pet is on. An unhatched egg never leaves 1F Living. */
export function currentPetRoom(pet: Pick<PetRow, "stage" | "room"> | { petStage: PetStage; petRoom: RoomId }): RoomId {
  const stage = "stage" in pet ? pet.stage : pet.petStage;
  const room = "room" in pet ? pet.room : pet.petRoom;
  if (stage === "egg") return "living";
  return isRoomId(room) ? room : "living";
}

/** A hatched starter duck elsewhere in the house comes down to 1F Living to eat at its bowl. */
export function petRoomAfterActivity(
  state: Pick<PetRow, "stage" | "room"> | { petStage: PetStage; petRoom: RoomId },
  type: ActivityType,
): RoomId | null {
  const stage = "stage" in state ? state.stage : state.petStage;
  const room = "room" in state ? state.room : state.petRoom;
  if (stage === "egg" || !isFeedingActivity(type)) return null;
  return room === "living" ? null : "living";
}

// ---------------------------------------------------------------------------
// Weather helper

export async function getHouseWeather(
  memberId: string,
  options: { timeoutMs?: number } = {},
): Promise<HouseWeatherDTO> {
  if (process.env.NODE_ENV === "test" || Boolean(process.env.VITEST)) {
    return { you: null, partner: null };
  }
  const db = getDb();
  const { pair } = await resolveMemberAndHouse(db, memberId);
  const timeoutMs = options.timeoutMs;
  const [you, partner] = await Promise.all([
    getCityWeather(pair.you.cityLabel, timeoutMs ? { timeoutMs } : undefined),
    pair.partner
      ? getCityWeather(pair.partner.cityLabel, timeoutMs ? { timeoutMs } : undefined)
      : Promise.resolve(null),
  ]);
  return { you, partner };
}

const weatherNotifyTimers = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleCoalescedWeatherNotify(
  houseId: string,
  revision: number,
  actorSlug: PartnerSlug,
  actorName: string,
): void {
  invalidateHouseCache(houseId);
  const prev = weatherNotifyTimers.get(houseId);
  if (prev) clearTimeout(prev);
  weatherNotifyTimers.set(
    houseId,
    setTimeout(() => {
      weatherNotifyTimers.delete(houseId);
      invalidateHouseCache(houseId);
      publishHouseUpdate({
        houseId,
        revision,
        actorSlug,
        actorName,
        kind: "weather",
      });
    }, 350),
  );
}

// ---------------------------------------------------------------------------
// Lightweight revision polling

export async function getHouseRevision(houseId: string): Promise<number | null> {
  const [row] = await getDb()
    .select({ revision: houses.revision })
    .from(houses)
    .where(eq(houses.id, houseId))
    .limit(1);
  return row?.revision ?? null;
}

export async function getHouseSyncState(
  houseId: string,
  nowArg?: Date,
  options?: { useCache?: boolean },
): Promise<{ revision: number; syncToken: string } | null> {
  const now = nowArg ?? new Date();
  const allowCache = options?.useCache ?? (nowArg === undefined ? undefined : false);
  const cached = getCachedSyncMeta(houseId, now, allowCache);
  if (cached) {
    return {
      revision: cached.revision,
      syncToken: computeSyncToken(
        { revision: cached.revision },
        {
          you: { timezone: cached.youTimezone },
          partner: cached.partnerTimezone ? { timezone: cached.partnerTimezone } : null,
        },
        now,
      ),
    };
  }

  const meta = await loadSyncMetaSingleQuery(getDb(), houseId);
  if (!meta) return null;
  setCachedSyncMeta(houseId, { ...meta, now }, allowCache);
  return {
    revision: meta.revision,
    syncToken: computeSyncToken(
      { revision: meta.revision },
      {
        you: { timezone: meta.youTimezone },
        partner: meta.partnerTimezone ? { timezone: meta.partnerTimezone } : null,
      },
      now,
    ),
  };
}

// ---------------------------------------------------------------------------
// Room snapshot

export async function buildRoomState(
  currentMemberId: string,
  nowArg?: Date,
  options?: { useCache?: boolean; bypassRead?: boolean },
): Promise<RoomStateResponse> {
  const now = nowArg ?? new Date();
  const allowCache = options?.useCache ?? (nowArg === undefined ? undefined : false);

  if (!options?.bypassRead) {
    const cachedState = getCachedRoomSnapshot(currentMemberId, now, computeSyncToken, allowCache);
    if (cachedState) {
      return cachedState;
    }
  }

  const db = getDb();
  const snapshot = await loadHouseSnapshotSingleQuery(db, currentMemberId, now);
  if (!snapshot) {
    // Preserve exact 401 vs 409 error semantics when member or house is missing.
    await resolveMemberAndHouse(db, currentMemberId);
    throw new ApiError(409, NOT_SET_UP_MESSAGE);
  }

  const { current, you, partner, house, fedCycles, recentRows, noteRows, treatRows, unfoundGiftRows, foundGiftRows, chapterRows } = snapshot;
  const pair: HouseMemberPair = { you, partner };
  const cycleDate = memberCycleDate(current, now);
  let { housePets, questRows, promptRow, ownedItemRows, unlockedMilestoneRows } = snapshot;

  // Lazy-heal missing daily rows or starter items ONLY when actually absent (0 writes on steady-state reads!).
  const ownedKeySet = new Set(ownedItemRows.map((row) => row.itemKey));
  const missingStarterItems = STARTER_ITEM_KEYS.some((key) => !ownedKeySet.has(key));
  const expectedQuests = buildQuestRows(cycleDate);
  const existingQuestKeys = new Set(questRows.map((q) => `${q.scope}:${q.questKey}`));
  const missingDailyQuests = expectedQuests.some(
    (q) => !existingQuestKeys.has(`${q.scope}:${q.questKey}`),
  );
  const needsDailyRows =
    snapshot.cycleDate !== cycleDate ||
    !promptRow ||
    missingDailyQuests;

  if (missingStarterItems || needsDailyRows) {
    if (needsDailyRows) {
      await ensureDailyRows(db, house, cycleDate);
    }
    if (missingStarterItems) {
      await ensureHouseStarterItems(db, house.id, now);
    }
    const [reloadedQuests, reloadedPrompts, reloadedItems] = await Promise.all([
      needsDailyRows ? loadActiveQuests(db, house.id, cycleDate) : Promise.resolve(questRows),
      needsDailyRows
        ? db
            .select()
            .from(promptEntries)
            .where(and(eq(promptEntries.houseId, house.id), eq(promptEntries.cycleDate, cycleDate)))
            .limit(1)
        : Promise.resolve(promptRow ? [promptRow] : []),
      missingStarterItems
        ? db.select().from(houseItems).where(eq(houseItems.houseId, house.id))
        : Promise.resolve(ownedItemRows),
    ]);
    questRows = reloadedQuests;
    promptRow = reloadedPrompts[0] ?? null;
    ownedItemRows = reloadedItems;
  } else {
    questRows = sortQuests(questRows);
  }

  // Non-blocking stale-while-revalidate weather lookup: 0ms on read, coalesced SSE refresh when both cities finish.
  const onWeatherFresh = () => {
    scheduleCoalescedWeatherNotify(house.id, house.revision, current.slug, current.name);
  };
  const weather: HouseWeatherDTO =
    process.env.NODE_ENV === "test" || Boolean(process.env.VITEST)
      ? { you: null, partner: null }
      : {
          you: getCachedCityWeather(pair.you.cityLabel, {
            now: now.getTime(),
            onFresh: onWeatherFresh,
          }),
          partner: pair.partner
            ? getCachedCityWeather(pair.partner.cityLabel, {
                now: now.getTime(),
                onFresh: onWeatherFresh,
              })
            : null,
        };

  const flashback = pickCatFlashback(
    snapshot.flashbackPhotos,
    snapshot.flashbackPrompts,
    house.id,
    current.slug,
    cycleDate,
  );

  const {
    chapter,
    insertedItems,
    unlockedMilestoneKeys: newlyUnlockedMilestoneKeys,
  } = await syncChapterUnlocks(db, house, now, ownedItemRows, unlockedMilestoneRows);
  const allOwnedItems = insertedItems.length > 0 ? [...ownedItemRows, ...insertedItems] : ownedItemRows;
  const allMilestoneRows =
    newlyUnlockedMilestoneKeys.length > 0
      ? await db.select().from(houseMilestones).where(eq(houseMilestones.houseId, house.id))
      : unlockedMilestoneRows;
  const evaluation = evaluateHouseBowl(house, pair, current.slug, fedCycles, now);
  const starter = findStarterPet(housePets);

  const ownedByKey = new Map(allOwnedItems.map((row) => [row.itemKey, row]));
  const milestoneByKey = new Map(allMilestoneRows.map((row) => [row.milestoneKey, row]));

  const roomItemDTOs: RoomItemDTO[] = ROOM_ITEM_CATALOG.map((def) => {
    const owned = ownedByKey.get(def.itemKey);
    const wearingPetIds =
      def.category === "hat"
        ? housePets
            .filter((p) => p.equippedHeadKey === def.itemKey || p.equippedNeckKey === def.itemKey)
            .map((p) => p.id)
        : undefined;
    return {
      id: owned?.id ?? def.itemKey,
      itemKey: def.itemKey,
      name: def.name,
      category: def.category,
      slot: def.slot,
      price: def.price,
      assetPath: def.assetPath,
      unlocked: Boolean(owned),
      isEquipped:
        def.category === "hat"
          ? Boolean(wearingPetIds && wearingPetIds.length > 0)
          : Boolean(owned?.isEquipped),
      ...(wearingPetIds ? { equippedPetIds: wearingPetIds } : {}),
      placedRoom: owned?.placedRoom ?? null,
      placedSlot: owned?.placedSlot ?? null,
    };
  }).sort((a, b) => {
    if (a.category !== b.category) return a.category.localeCompare(b.category);
    if (a.price !== b.price) return a.price - b.price;
    return a.itemKey.localeCompare(b.itemKey);
  });

  const milestoneDTOs: MilestoneDTO[] = MILESTONE_CATALOG.map((def) => {
    const row = milestoneByKey.get(def.milestoneKey);
    return {
      id: row?.id ?? def.milestoneKey,
      milestoneKey: def.milestoneKey,
      title: def.title,
      description: def.description,
      unlockedAt: row?.unlockedAt.toISOString() ?? null,
    };
  });

  const note = pickLatestPartnerNote(
    noteRows.map((row) => ({
      partnerSlug: row.authorName ? ("partner" as const) : row.partnerSlug,
      partnerName: row.authorName ?? row.partnerName,
      note: row.note,
      mood: row.mood,
      createdAt: row.createdAt,
    })),
    current.slug,
    now,
  );
  const summaries = {
    you: toPartnerSummary(pair.you, evaluation.youFed),
    partner: pair.partner
      ? toPartnerSummary(pair.partner, evaluation.partnerFed)
      : pendingPartnerSummary(house, pair.you),
  };

  // Visible gifts: all unfound gifts (never truncated) plus the 20 most recent found gifts.
  const visibleGifts = [...unfoundGiftRows, ...foundGiftRows].map((g) => toHiddenGiftDTO(g, current.slug));

  const houseTimezone = pair.you.timezone;
  const chapterStartDay = formatDayInTimeZone(house.chapterStartDate, houseTimezone);
  const chapterEndDay = house.chapterEndDate
    ? formatDayInTimeZone(house.chapterEndDate, houseTimezone)
    : null;
  const syncToken = computeSyncToken(house, pair, now);

  const starterStage = starter.stage === "baby" || starter.stage === "grown" ? "duckling" : starter.stage;

  const state: RoomStateResponse = {
    currentPartner: summaries[current.slug],
    partners: summaries,
    house: {
      id: house.id,
      houseName: house.houseName,
      relationshipType: house.relationshipType,
      revision: house.revision,
      syncToken,
      houseTimezone,
      chapterStartDay,
      chapterEndDay,
      starsBalance: house.starsBalance,
      currentStreak: evaluation.state.currentStreak,
      longestStreak: evaluation.state.longestStreak,
      lifetimeFullBowls: house.lifetimeFullBowls,
      freezeTokens: evaluation.state.freezeTokens,
      soloStarted: house.soloStarted,
      housewarmingUnlocked: house.housewarmingUnlocked,
      vinylSong: house.vinylSong ?? null,
      pendingAdoption: toPendingAdoptionDTO(house, pair, current),
      feastTray: house.feastTray ?? null,
      chapter,
      pastChapters: chapterRows.map(toChapterArchiveDTO),
      weather,
    },
    couple: {
      tripStartDate: house.chapterStartDate.toISOString(),
      returnDate: house.chapterEndDate?.toISOString() ?? null,
      petName: starter.name,
      petLevel: starter.level,
      petExp: starter.exp,
      expForNextLevel: starter.level >= MAX_LEVEL ? 0 : xpForLevel(starter.level),
      petStage: starterStage,
      isRadiant: starterStage === "adult" && hasRadiantFlair(starter.level),
      eggWarmedBy: starter.eggWarmedBy,
      unseenEvolution: isUnseenEvolution(starter.stage, starter.stageSeenBy, current.slug),
      currentStreak: evaluation.state.currentStreak,
      longestStreak: evaluation.state.longestStreak,
      freezeTokens: evaluation.state.freezeTokens,
      starsBalance: house.starsBalance,
      petRoom: currentPetRoom(starter),
      petRoomMovedBy: starter.movedBy ?? null,
      petRoomMovedAt: starter.movedAt?.toISOString() ?? null,
    },
    pets: housePets.map((p) => toPetDTO(p, current.slug)),
    availableAdoptionCount: availableAdoptionSlots(
      house.lifetimeFullBowls,
      housePets.length,
      house.housewarmingUnlocked,
    ),
    nextAdoptionAt: nextAdoptionThreshold(housePets.length),
    pantryTreats: treatRows.map(toPantryTreatDTO),
    hiddenGifts: visibleGifts,
    catFlashback: flashback,
    bowl: {
      youFed: evaluation.youFed,
      partnerFed: evaluation.partnerFed,
      state: evaluation.bowl,
      activeCycle: evaluation.activeCycle,
      lastCompletedCycle: evaluation.state.lastStreakCycle,
    },
    petMood: evaluation.mood,
    countdown: chapter,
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
    roomItems: roomItemDTOs,
    milestones: milestoneDTOs,
    recentActivities: recentRows.map(
      (row): ActivityDTO => ({
        id: row.id,
        partnerSlug: row.authorName ? "partner" : row.partnerSlug,
        partnerName: row.authorName ?? row.partnerName,
        localCycleDate: row.localCycleDate,
        type: row.type,
        mood: row.mood,
        note: row.note,
        photoKey: row.photoKey,
        expEarned: row.expEarned,
        starsEarned: row.starsEarned,
        createdAt: row.createdAt.toISOString(),
      }),
    ),
    pendingInvite: !pair.partner && current.slug === "you" ? pendingInviteFor(house) : null,
  };

  setCachedRoomSnapshot(
    currentMemberId,
    {
      houseId: house.id,
      revision: house.revision,
      youTimezone: pair.you.timezone,
      partnerTimezone: pair.partner?.timezone ?? null,
      syncToken,
      state,
      now,
    },
    allowCache,
  );
  return state;
}

// ---------------------------------------------------------------------------
// Memories Archive

export async function getMemories(
  memberId: string,
  query: MemoriesQuery,
  now: Date = new Date(),
): Promise<MemoriesResponse> {
  const db = getDb();
  const { member, house } = await resolveMemberAndHouse(db, memberId);
  const viewerCycle = memberCycleDate(member, now);

  const conditions = [eq(activities.houseId, house.id), ne(activities.type, "pet")];
  if (query.filter === "photos") {
    conditions.push(or(eq(activities.type, "photo"), isNotNull(activities.photoKey))!);
  } else if (query.filter === "prompts") conditions.push(eq(activities.type, "prompt"));
  else if (query.filter === "moments") conditions.push(eq(activities.type, "moment"));

  if (query.cursor) {
    if (query.cursor.id) {
      conditions.push(
        or(
          lt(activities.createdAt, query.cursor.createdAt),
          and(eq(activities.createdAt, query.cursor.createdAt), lt(activities.id, query.cursor.id)),
        )!,
      );
    } else {
      conditions.push(lt(activities.createdAt, query.cursor.createdAt));
    }
  }

  const [activityRows, milestoneRows, promptRows, flashback] = await Promise.all([
    db
      .select({ activity: activities, partnerSlug: houseMembers.slug, partnerName: houseMembers.name })
      .from(activities)
      .innerJoin(houseMembers, eq(activities.partnerId, houseMembers.id))
      .where(and(...conditions))
      .orderBy(desc(activities.createdAt), desc(activities.id))
      .limit(query.limit + 1),
    db
      .select()
      .from(houseMilestones)
      .where(eq(houseMilestones.houseId, house.id))
      .orderBy(desc(houseMilestones.unlockedAt)),
    db
      .select()
      .from(promptEntries)
      .where(
        and(
          eq(promptEntries.houseId, house.id),
          or(
            eq(promptEntries.cycleDate, viewerCycle),
            sql`jsonb_typeof(${promptEntries.answers}->'you') = 'object'`,
            sql`jsonb_typeof(${promptEntries.answers}->'partner') = 'object'`,
          ),
        ),
      )
      .orderBy(desc(promptEntries.cycleDate))
      .limit(1000),
    catMemoryFlashback(db, house.id, member.slug, viewerCycle),
  ]);

  const hasMore = activityRows.length > query.limit;
  const page = hasMore ? activityRows.slice(0, query.limit) : activityRows;
  const last = page[page.length - 1];
  const nextCursor =
    hasMore && last ? `${last.activity.createdAt.toISOString()}|${last.activity.id}` : null;

  const catalogByKey = new Map(MILESTONE_CATALOG.map((m) => [m.milestoneKey, m]));
  const unlockedMilestones: MilestoneDTO[] = milestoneRows
    .map((row): MilestoneDTO | null => {
      const def = catalogByKey.get(row.milestoneKey);
      if (!def) return null;
      return {
        id: row.id,
        milestoneKey: row.milestoneKey,
        title: def.title,
        description: def.description,
        unlockedAt: row.unlockedAt.toISOString(),
      };
    })
    .filter((item): item is MilestoneDTO => item !== null);

  const prompts: PromptDTO[] = promptRows
    .filter((entry) => Boolean(entry.answers?.you || entry.answers?.partner) || entry.cycleDate === viewerCycle)
    .map((entry) => toPromptDTO(entry, member.slug, entry.cycleDate < viewerCycle));

  return {
    filter: query.filter,
    activities: page.map(
      ({ activity, partnerSlug, partnerName }): ActivityDTO => ({
        id: activity.id,
        partnerSlug: activity.authorName ? "partner" : partnerSlug,
        partnerName: activity.authorName ?? partnerName,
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
    nextCursor,
    milestones: unlockedMilestones,
    prompts,
    catFlashback: flashback,
  };
}

// ---------------------------------------------------------------------------
// Photo ownership verification

export async function photoBelongsToMemberHouse(
  member: Pick<HouseMember, "houseId" | "slug">,
  filename: string,
): Promise<boolean> {
  if (!validatePhotoFilename(filename)) return false;
  const photoKey = `${UPLOADS_PUBLIC_PREFIX}/${filename}`;
  const db = getDb();

  const [[activityHit], [giftHit]] = await Promise.all([
    db
      .select({ id: activities.id })
      .from(activities)
      .where(and(eq(activities.houseId, member.houseId), eq(activities.photoKey, photoKey)))
      .limit(1),
    db
      .select({ id: hiddenGifts.id })
      .from(hiddenGifts)
      .where(
        and(
          eq(hiddenGifts.houseId, member.houseId),
          eq(hiddenGifts.photoKey, photoKey),
          or(eq(hiddenGifts.fromSlug, member.slug), isNotNull(hiddenGifts.foundAt)),
        ),
      )
      .limit(1),
  ]);

  return Boolean(activityHit || giftHit);
}

// ---------------------------------------------------------------------------
// Mutations

async function touchMember(
  tx: Executor,
  memberId: string,
  now: Date,
  awakeStatus?: "awake" | "asleep" | null,
): Promise<void> {
  await tx
    .update(houseMembers)
    .set(awakeStatus ? { lastSeenAt: now, awakeStatus } : { lastSeenAt: now })
    .where(eq(houseMembers.id, memberId));
}

function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] || fullName;
}

async function respond(
  memberId: string,
  feedback: ActionFeedback,
  now: Date,
  event?: {
    kind: HouseUpdateKind;
    summary?: string | ((state: RoomStateResponse) => string | undefined);
    room?: RoomId;
    petId?: string;
    celebrate?: boolean | ((state: RoomStateResponse) => boolean);
  },
): Promise<MutationResponse> {
  const state = await buildRoomState(memberId, now, { bypassRead: true });
  invalidateOtherHouseMembers(state.house.id, memberId);
  if (event) {
    const summary = typeof event.summary === "function" ? event.summary(state) : event.summary;
    const celebrate = typeof event.celebrate === "function" ? event.celebrate(state) : event.celebrate;
    publishHouseUpdate({
      houseId: state.house.id,
      revision: state.house.revision,
      actorSlug: state.currentPartner.slug,
      actorName: state.currentPartner.name,
      kind: event.kind,
      ...(summary ? { summary } : {}),
      ...(event.room ? { room: event.room } : {}),
      ...(event.petId ? { petId: event.petId } : {}),
      ...(celebrate ? { celebrate: true } : {}),
    });
  }
  return { feedback, state };
}

/** Updates last-seen without any game effect (used on login). */
export async function markPartnerSeen(memberId: string, now: Date = new Date()): Promise<void> {
  await touchMember(getDb(), memberId, now);
}

export async function warmEgg(
  memberId: string,
  input: { petName: string | null; soloHatch?: boolean },
  now: Date = new Date(),
): Promise<MutationResponse> {
  const feedback = await getDb().transaction(async (tx) => {
    const { member, pair, house } = await resolveMemberAndHouse(tx, memberId, true);
    const housePets = await loadHousePets(tx, house.id, true);
    const starter = findStarterPet(housePets);
    if (starter.stage !== "egg") throw conflict("The egg already hatched!");

    const alreadyWarmed = starter.eggWarmedBy.includes(member.slug);
    const warmedBy = Array.from(new Set([...starter.eggWarmedBy, member.slug])).filter(
      (slug): slug is PartnerSlug => slug === "you" || slug === "partner",
    );
    const petName = input.petName ?? starter.name;
    await touchMember(tx, memberId, now);

    const bothWarmed = warmedBy.includes("you") && warmedBy.includes("partner");
    const canSoloHatch = Boolean(input.soloHatch) && !pair.partner;
    if (!bothWarmed && !canSoloHatch) {
      await tx.update(pets).set({ eggWarmedBy: warmedBy, name: petName }).where(eq(pets.id, starter.id));
      await bumpRevision(tx, house.id, now);
      return emptyFeedback(
        alreadyWarmed
          ? "You already warmed the egg. Waiting for your housemate to warm it too."
          : "Egg warmed! Waiting for your housemate to warm it too.",
        starter.level,
      );
    }

    const hatched = hatchEgg();
    await tx
      .update(pets)
      .set({
        eggWarmedBy: warmedBy,
        name: petName,
        level: hatched.level,
        exp: hatched.exp,
        stage: hatched.stage,
        stageSeenBy: [],
        namedBySlug: input.petName ? member.slug : starter.namedBySlug,
      })
      .where(eq(pets.id, starter.id));
    await tx
      .update(houses)
      .set({
        ...(canSoloHatch ? { soloStarted: true } : {}),
        revision: sql`${houses.revision} + 1`,
        updatedAt: now,
      })
      .where(eq(houses.id, house.id));
    await unlockHouseMilestones(tx, house.id, ["egg_hatch"], now);

    const name = petName ? `${petName} hatched` : "The egg hatched";
    return {
      ...emptyFeedback(`${name} into a Lv. 1 Duckling! Quack!`, hatched.level),
      leveledUp: true,
      evolvedTo: hatched.stage,
      hatched: true,
    } satisfies ActionFeedback;
  });
  return respond(memberId, feedback, now, {
    kind: feedback.hatched ? "egg_hatch" : "egg_warm",
    celebrate: Boolean(feedback.hatched),
    summary: (st) =>
      feedback.hatched
        ? `${st.couple.petName?.trim() || "Your duck"} hatched! 🐣`
        : `${firstName(st.currentPartner.name)} warmed the egg! 🔥`,
  });
}

interface RecordActivityInput {
  member: HouseMember;
  pair: HouseMemberPair;
  house: House;
  housePets: PetRow[];
  type: ActivityType;
  mood: string | null;
  note: string | null;
  photoKey: string | null;
  awakeStatus: "awake" | "asleep" | null;
  now: Date;
}

/**
 * Logs one core activity and applies every side effect: EXP caps, pantry treat
 * drops, quests, date-label timezone-safe bowl/streak evaluation, companion
 * growth, evolution, milestones, and revision bump.
 */
async function recordActivity(
  tx: Tx,
  input: RecordActivityInput,
): Promise<{ feedback: ActionFeedback; bowlJustFilled: boolean; completedCycle: CycleDate | null }> {
  const { member, pair, house, housePets, type, now } = input;
  const starter = findStarterPet(housePets);
  const localCycle = memberCycleDate(member, now);
  const hatched = starter.stage !== "egg";

  const [rewardedRow] = await tx
    .select({ n: count() })
    .from(activities)
    .where(
      and(
        eq(activities.houseId, house.id),
        eq(activities.partnerId, member.id),
        eq(activities.localCycleDate, localCycle),
        eq(activities.type, type),
        gt(activities.starsEarned, 0),
        isNull(activities.authorName),
      ),
    );
  const reward = getActivityReward(type, rewardedRow?.n ?? 0);
  const activityExp = hatched ? reward.exp : 0;

  await tx.insert(activities).values({
    houseId: house.id,
    partnerId: member.id,
    localCycleDate: localCycle,
    type,
    mood: input.mood,
    note: input.note,
    photoKey: input.photoKey,
    expEarned: activityExp,
    starsEarned: reward.stars,
    createdAt: now,
  });
  await touchMember(tx, member.id, now, type === "checkin" ? input.awakeStatus : null);

  // Drop pantry treats from rewarded non-pet activities.
  let treatAwarded: TreatType | null = null;
  if (!reward.capped) {
    const dropped = treatRewardForActivity(type);
    if (dropped) {
      await awardTreat(tx, house.id, dropped, member.slug, now);
      treatAwarded = dropped;
    }
  }

  // Evaluate shared bowl with timezone-safe date-label matching.
  const fedCycles = await loadRecentFedCycles(tx, house.id, pair);
  const bowlEval = evaluateHouseBowl(house, pair, member.slug, fedCycles, now);

  // Quests progress even when the EXP cap is hit.
  await ensureDailyRows(tx, house, localCycle);
  const activeQuests = await loadActiveQuests(tx, house.id, localCycle, true);
  const questResult = applyQuestEvent(
    activeQuests,
    { type, note: input.note, partnersFed: isFeedingActivity(type) ? bowlEval.count : undefined },
    now,
  );
  for (const [i, quest] of questResult.quests.entries()) {
    const before = activeQuests[i];
    if (before && (before.progress !== quest.progress || before.completedAt !== quest.completedAt)) {
      await tx
        .update(quests)
        .set({ progress: quest.progress, completedAt: quest.completedAt })
        .where(eq(quests.id, quest.id));
    }
  }

  // Only completed pair bowls (when Partner 2 has joined) increment lifetimeFullBowls & companion growth.
  const completedCount = pair.partner ? bowlEval.newlyCompletedCycles.length : 0;
  const bowlJustFilled = completedCount > 0;
  const completedCycle =
    completedCount > 0
      ? (bowlEval.newlyCompletedCycles[bowlEval.newlyCompletedCycles.length - 1] ?? null)
      : null;
  const nextLifetimeFullBowls = house.lifetimeFullBowls + completedCount;
  const unlockedHousewarming =
    house.soloStarted && !house.housewarmingUnlocked && completedCount > 0;
  const nextHousewarmingUnlocked = house.housewarmingUnlocked || unlockedHousewarming;

  if (completedCount > 0) {
    for (let i = 0; i < completedCount; i += 1) {
      const specialty = treatRewardForActivity("full_bowl");
      if (specialty) {
        await awardTreat(tx, house.id, specialty, null, now);
        treatAwarded = specialty;
      }
    }
    const milestonesToUnlock: string[] = [];
    if (unlockedHousewarming) milestonesToUnlock.push("housewarming");

    for (const pet of housePets) {
      if (pet.isStarter) continue;
      const nextBowls = pet.fullBowlsWithPet + completedCount;
      const nextStage = companionStageForBowls(nextBowls);
      const promoted = pet.stage === "baby" && nextStage === "grown";
      await tx
        .update(pets)
        .set({
          fullBowlsWithPet: nextBowls,
          ...(promoted ? { stage: "grown" as const, stageSeenBy: [] } : {}),
        })
        .where(eq(pets.id, pet.id));
      if (promoted) milestonesToUnlock.push("companion_grown");
    }

    if (milestonesToUnlock.length > 0) {
      await unlockHouseMilestones(tx, house.id, milestonesToUnlock, now);
    }
  }

  const starterStage = (starter.stage === "baby" || starter.stage === "grown"
    ? "duckling"
    : starter.stage) as PetStage;
  const questExp = hatched ? questResult.reward.exp : 0;
  const gain = applyExpGain(
    { level: starter.level, exp: starter.exp, stage: starterStage },
    activityExp + questExp,
  );
  const starsEarned = reward.stars + questResult.reward.stars + gain.bonusStars;
  const evolvedTo = gain.evolved ? gain.stage : null;
  const mealRoom = petRoomAfterActivity(starter, type);

  await tx
    .update(pets)
    .set({
      level: gain.level,
      exp: gain.exp,
      stage: gain.stage,
      stageSeenBy: evolvedTo ? [] : starter.stageSeenBy,
      ...(mealRoom ? { room: mealRoom, movedBy: member.slug, movedAt: now } : {}),
    })
    .where(eq(pets.id, starter.id));

  await tx
    .update(houses)
    .set({
      currentStreak: pair.partner ? bowlEval.state.currentStreak : house.currentStreak,
      longestStreak: pair.partner ? bowlEval.state.longestStreak : house.longestStreak,
      lastStreakCycle: pair.partner ? bowlEval.state.lastStreakCycle : house.lastStreakCycle,
      freezeTokens: pair.partner ? bowlEval.state.freezeTokens : house.freezeTokens,
      lifetimeFullBowls: nextLifetimeFullBowls,
      housewarmingUnlocked: nextHousewarmingUnlocked,
      starsBalance: house.starsBalance + starsEarned,
      revision: sql`${houses.revision} + 1`,
      updatedAt: now,
    })
    .where(eq(houses.id, house.id));

  await unlockHouseMilestones(
    tx,
    house.id,
    progressMilestoneKeys({
      stage: gain.stage,
      level: gain.level,
      longestStreak: pair.partner ? bowlEval.state.longestStreak : house.longestStreak,
    }),
    now,
  );

  const completedQuests = questResult.completed.map((q) => q.title);
  const leveledUp = gain.levelsGained > 0;
  let message = activityMessage({
    type,
    capped: reward.capped,
    hatched,
    expEarned: gain.expApplied,
    starsEarned,
    evolvedTo,
    leveledUp,
    newLevel: gain.level,
    completedQuests,
  });
  if (unlockedHousewarming) {
    message += " Housewarming unlocked! A surprise adoption basket is waiting!";
  }

  return {
    feedback: {
      expEarned: gain.expApplied,
      starsEarned,
      leveledUp,
      newLevel: gain.level,
      evolvedTo,
      completedQuests,
      ...(treatAwarded ? { treatAwarded } : {}),
      message,
    },
    bowlJustFilled,
    completedCycle,
  };
}

function bowlFullSummarySuffix(
  completedCycle: CycleDate | null,
  otherMember: HouseMember | null,
  now: Date,
): string {
  if (!completedCycle) return "";
  if (otherMember && completedCycle < memberCycleDate(otherMember, now)) {
    return " · Yesterday's bowl filled! 🌟";
  }
  return " · Bowl full! 🌾✨";
}

/** Validates and persists a photo to S3 (or local uploads in dev). */
async function savePhoto(dataUrl: string): Promise<{ photoKey: string; filename: string }> {
  const photo = parsePhotoDataUrl(dataUrl);
  return saveUploadedPhoto(photo);
}

export async function logActivity(
  memberId: string,
  input: ActivityInput,
  now: Date = new Date(),
): Promise<MutationResponse> {
  const saved = input.type === "photo" && input.photoDataUrl ? await savePhoto(input.photoDataUrl) : null;
  let result: {
    feedback: ActionFeedback;
    bowlJustFilled: boolean;
    completedCycle: CycleDate | null;
    otherMember: HouseMember | null;
    otherSub: StoredPushSubscription | null;
    memberName: string;
  };
  try {
    result = await getDb().transaction(async (tx) => {
      const { member, pair, house } = await resolveMemberAndHouse(tx, memberId, true);
      const housePets = await loadHousePets(tx, house.id, true);
      const { feedback, bowlJustFilled, completedCycle } = await recordActivity(tx, {
        member,
        pair,
        house,
        housePets,
        type: input.type,
        mood: input.mood,
        note: input.note,
        photoKey: saved?.photoKey ?? null,
        awakeStatus: input.awakeStatus,
        now,
      });
      const other = member.slug === "you" ? pair.partner : pair.you;
      return {
        feedback,
        bowlJustFilled,
        completedCycle,
        otherMember: other ?? null,
        otherSub: other?.pushSubscription ?? null,
        memberName: member.name,
      };
    });
  } catch (error) {
    if (saved) await deleteUploadedPhoto(saved.filename).catch(() => undefined);
    throw error;
  }

  if (isFeedingActivity(input.type) && result.otherSub) {
    const title =
      input.type === "photo"
        ? `${result.memberName} dropped a photo`
        : input.type === "moment"
          ? `${result.memberName} logged a moment`
          : `${result.memberName} checked in`;
    const body =
      input.note ??
      (input.type === "photo"
        ? "Open Memories to see it."
        : input.type === "moment"
          ? "Feast time!"
          : "Their half of the bowl is full!");
    void sendPartnerPush(result.otherSub, { title, body, url: "/" });
  }

  const bowlSuffix = bowlFullSummarySuffix(result.completedCycle, result.otherMember, now);

  return await respond(memberId, result.feedback, now, {
    kind: input.type,
    celebrate: result.bowlJustFilled || result.feedback.leveledUp,
    summary: (st) => {
      const who = firstName(st.currentPartner.name);
      if (input.type === "photo") return `${who} dropped a photo! 📸${bowlSuffix}`;
      if (input.type === "moment") return `${who} logged a shared moment! 🎬${bowlSuffix}`;
      if (input.type === "checkin") {
        const noteBit = input.note ? `: “${input.note.slice(0, 56)}”` : "";
        return bowlSuffix ? `${who} checked in${noteBit}${bowlSuffix}` : `${who} checked in${noteBit} 🌾`;
      }
      return undefined;
    },
  });
}

export async function answerPrompt(
  memberId: string,
  input: { cycleDate: CycleDate | null; text: string },
  now: Date = new Date(),
): Promise<MutationResponse> {
  const { feedback, bowlJustFilled, completedCycle, otherMember, otherSub, memberName } =
    await getDb().transaction(async (tx) => {
      const { member, pair, house } = await resolveMemberAndHouse(tx, memberId, true);
      const housePets = await loadHousePets(tx, house.id, true);
      const today = memberCycleDate(member, now);
      const cycleDate = input.cycleDate ?? today;
      if (cycleDate !== today && cycleDate !== addDays(today, -1)) {
        throw badRequest("You can only answer today's prompt.");
      }

      await ensureDailyRows(tx, house, cycleDate);
      const [entry] = await tx
        .select()
        .from(promptEntries)
        .where(and(eq(promptEntries.houseId, house.id), eq(promptEntries.cycleDate, cycleDate)))
        .limit(1)
        .for("update");
      if (!entry) throw notFound("That prompt doesn't exist.");
      if (entry.answers[member.slug]) throw conflict("You already answered this prompt.");

      const answers = {
        ...entry.answers,
        [member.slug]: { text: input.text, answeredAt: now.toISOString() },
      };
      await tx.update(promptEntries).set({ answers }).where(eq(promptEntries.id, entry.id));

      const {
        feedback: result,
        bowlJustFilled: filled,
        completedCycle: doneCycle,
      } = await recordActivity(tx, {
        member,
        pair,
        house,
        housePets,
        type: "prompt",
        mood: null,
        note: null,
        photoKey: null,
        awakeStatus: null,
        now,
      });
      const other = member.slug === "you" ? pair.partner : pair.you;
      const partnerAnswered = Boolean(answers[otherSlug(member.slug)]);
      return {
        feedback: {
          ...result,
          message: partnerAnswered
            ? `${result.message} Your housemate's answer is unlocked!`
            : `${result.message} Their answer will unlock once they reply.`,
        },
        bowlJustFilled: filled,
        completedCycle: doneCycle,
        otherMember: other ?? null,
        otherSub: other?.pushSubscription ?? null,
        memberName: member.name,
      };
    });

  if (otherSub) {
    void sendPartnerPush(otherSub, {
      title: `${memberName} answered today's prompt`,
      body: "Open the house to read what they wrote.",
      url: "/",
    });
  }

  const bowlSuffix = bowlFullSummarySuffix(completedCycle, otherMember, now);

  return respond(memberId, feedback, now, {
    kind: "prompt",
    celebrate: (st) =>
      bowlJustFilled ||
      feedback.leveledUp ||
      Boolean(st.todayPrompt?.partnerAnswer && st.todayPrompt?.yourAnswer),
    summary: (st) => `${firstName(st.currentPartner.name)} answered today's prompt! 💌${bowlSuffix}`,
  });
}

export async function shopAction(
  memberId: string,
  input: ShopInput,
  now: Date = new Date(),
): Promise<MutationResponse> {
  const feedback = await getDb().transaction(async (tx) => {
    const { house } = await resolveMemberAndHouse(tx, memberId, true);
    const housePets = await loadHousePets(tx, house.id, true);
    const def = findCatalogItem(input.itemKey);
    if (!def) throw notFound("That item isn't in the shop.");

    const ownedRows = await tx
      .select()
      .from(houseItems)
      .where(eq(houseItems.houseId, house.id))
      .for("update");
    const owned = ownedRows.find((row) => row.itemKey === input.itemKey);
    const unlocked = Boolean(owned);
    const isDecor = def.category === "furniture";
    const isHat = def.category === "hat";
    const placement =
      input.placedRoom && input.placedSlot ? { room: input.placedRoom, slot: input.placedSlot } : null;

    if (input.action === "buy") {
      if (unlocked) throw conflict(`You already own the ${def.name}.`);
      if (def.category === "prop" || def.price <= 0) throw badRequest(`The ${def.name} can't be bought.`);
    } else if (!unlocked) {
      throw badRequest(`Unlock the ${def.name} first.`);
    }

    if (isHat) {
      if (input.action === "place" || placement) {
        throw badRequest(`The ${def.name} is worn by a pet rather than placed in a room.`);
      }
      if (input.action === "buy") {
        if (house.starsBalance < def.price) {
          throw badRequest(`You need ${def.price - house.starsBalance} more Stars for the ${def.name}.`);
        }
        await tx
          .update(houses)
          .set({
            starsBalance: house.starsBalance - def.price,
            revision: sql`${houses.revision} + 1`,
            updatedAt: now,
          })
          .where(eq(houses.id, house.id));
        await tx.insert(houseItems).values({
          houseId: house.id,
          itemKey: def.itemKey,
          unlockedAt: now,
          isEquipped: false,
          placedRoom: null,
          placedSlot: null,
        });
      }

      const targetPet = findTargetPet(housePets, input.petId);
      if (input.action === "buy" || input.action === "equip") {
        const slotColumn = def.slot === "neck" ? "equippedNeckKey" : "equippedHeadKey";
        await tx
          .update(pets)
          .set({ [slotColumn]: def.itemKey })
          .where(eq(pets.id, targetPet.id));
      } else if (input.action === "unequip") {
        if (input.petId) {
          const patch: Partial<typeof pets.$inferInsert> = {};
          if (targetPet.equippedHeadKey === def.itemKey) patch.equippedHeadKey = null;
          if (targetPet.equippedNeckKey === def.itemKey) patch.equippedNeckKey = null;
          if (Object.keys(patch).length > 0) {
            await tx.update(pets).set(patch).where(eq(pets.id, targetPet.id));
          }
        } else {
          for (const pet of housePets) {
            const patch: Partial<typeof pets.$inferInsert> = {};
            if (pet.equippedHeadKey === def.itemKey) patch.equippedHeadKey = null;
            if (pet.equippedNeckKey === def.itemKey) patch.equippedNeckKey = null;
            if (Object.keys(patch).length > 0) {
              await tx.update(pets).set(patch).where(eq(pets.id, pet.id));
            }
          }
        }
      }

      if (input.action !== "buy") await bumpRevision(tx, house.id, now);
      await touchMember(tx, memberId, now);

      const petLabel = targetPet.name ?? SPECIES_CATALOG[targetPet.species].label;
      const message =
        input.action === "buy"
          ? `Bought the ${def.name} for ${def.price} Stars and popped it on ${petLabel}!`
          : input.action === "equip"
            ? `${petLabel} is now wearing the ${def.name}!`
            : `Took off the ${def.name}.`;
      return emptyFeedback(message, findStarterPet(housePets).level);
    }

    // Furniture, souvenirs, and props use room slot placement via house_items.
    const ownedMap = new Map(ownedRows.map((row) => [row.itemKey, row]));
    const candidates: PlacementCandidate[] = ROOM_ITEM_CATALOG.map((catalogDef) => {
      const row = ownedMap.get(catalogDef.itemKey);
      return {
        itemKey: catalogDef.itemKey,
        name: catalogDef.name,
        category: catalogDef.category,
        slot: catalogDef.slot,
        unlocked: Boolean(row) || catalogDef.itemKey === def.itemKey,
        isEquipped: Boolean(row?.isEquipped),
        placedRoom: row?.placedRoom ?? null,
        placedSlot: row?.placedSlot ?? null,
      };
    });

    let changes: Array<Pick<ItemChange, "itemKey" | "isEquipped"> & Partial<ItemChange>>;
    if (input.action === "place" && !placement) {
      throw badRequest(`Pick a spot for the ${def.name}.`);
    } else if (placement) {
      changes = planPlacement(candidates, def.itemKey, placement.room, placement.slot);
    } else if (input.action === "unequip") {
      changes = planUnequip(candidates, def.itemKey);
    } else if (isDecor) {
      if (input.action === "equip") throw badRequest(`Pick a spot in one of your rooms for the ${def.name}.`);
      changes = [];
    } else if (def.category === "souvenir") {
      changes = [{ itemKey: def.itemKey, isEquipped: true }];
    } else {
      changes = [{ itemKey: def.itemKey, isEquipped: true }];
    }

    if (input.action === "buy") {
      if (house.starsBalance < def.price) {
        throw badRequest(`You need ${def.price - house.starsBalance} more Stars for the ${def.name}.`);
      }
      await tx
        .update(houses)
        .set({
          starsBalance: house.starsBalance - def.price,
          revision: sql`${houses.revision} + 1`,
          updatedAt: now,
        })
        .where(eq(houses.id, house.id));
      await tx.insert(houseItems).values({
        houseId: house.id,
        itemKey: def.itemKey,
        unlockedAt: now,
        isEquipped: false,
        placedRoom: null,
        placedSlot: null,
      });
    } else {
      await bumpRevision(tx, house.id, now);
    }

    for (const { itemKey, ...set } of changes) {
      await tx
        .update(houseItems)
        .set(set)
        .where(and(eq(houseItems.houseId, house.id), eq(houseItems.itemKey, itemKey)));
    }
    await touchMember(tx, memberId, now);

    const where = placement ? ROOMS[placement.room].label : null;
    const displaced = changes
      .filter((c) => c.itemKey !== def.itemKey && c.placedRoom === null)
      .map((c) => findCatalogItem(c.itemKey)?.name)
      .filter(Boolean);
    const swapNote = displaced.length > 0 ? ` The ${displaced.join(" and ")} went back to your inventory.` : "";
    let message: string;
    if (input.action === "buy") {
      message = where
        ? `Bought the ${def.name} for ${def.price} Stars and placed it in the ${where}!`
        : isDecor
          ? `Bought the ${def.name} for ${def.price} Stars! Pick a spot for it in your rooms.`
          : `Bought the ${def.name} for ${def.price} Stars! It's in the room now.`;
    } else if (input.action === "place") {
      message = `Placed the ${def.name} in the ${where}.`;
    } else if (input.action === "equip") {
      message = `Equipped the ${def.name}.`;
    } else {
      message = `Put away the ${def.name}.`;
    }
    return emptyFeedback(message + swapNote, findStarterPet(housePets).level);
  });
  return respond(memberId, feedback, now, {
    kind: "shop",
    room: input.placedRoom,
    petId: input.petId,
    summary: (st) => {
      const who = firstName(st.currentPartner.name);
      const itemName = findCatalogItem(input.itemKey)?.name ?? "an item";
      if (input.action === "place" && input.placedRoom) {
        return `${who} placed ${itemName} in ${ROOMS[input.placedRoom].label} 🪄`;
      }
      if (input.action === "buy") return `${who} bought ${itemName} 🛍️`;
      if (input.action === "equip") return `${who} equipped ${itemName} ✨`;
      return `${who} tidied away ${itemName}`;
    },
  });
}

/** Moves any hatched pet to another room (all 6 rooms, gentle max 2 pets per room). */
export async function movePetToRoom(
  memberId: string,
  room: RoomId,
  now: Date = new Date(),
  petId?: string,
): Promise<MovePetResponse> {
  const txResult = await getDb().transaction(async (tx) => {
    const { member, house } = await resolveMemberAndHouse(tx, memberId, true);
    const housePets = await loadHousePets(tx, house.id, true);
    const target = findTargetPet(housePets, petId);
    if (target.stage === "egg" && room !== "living") throw conflict(EGG_STAYS_IN_LIVING_MESSAGE);
    if (target.room === room) {
      return {
        moved: false as const,
        petId: target.id,
        petName: target.name ?? SPECIES_CATALOG[target.species].label,
      };
    }

    const occupants = housePets.filter((p) => p.id !== target.id && currentPetRoom(p) === room);
    if (occupants.length >= MAX_PETS_PER_ROOM) {
      throw conflict(
        `${ROOMS[room].label} already has ${MAX_PETS_PER_ROOM} companions keeping it cozy. Move one out first!`,
      );
    }

    await tx
      .update(pets)
      .set({ room, movedBy: member.slug, movedAt: now })
      .where(eq(pets.id, target.id));
    await bumpRevision(tx, house.id, now);
    await touchMember(tx, memberId, now);
    return {
      moved: true as const,
      petId: target.id,
      petName: target.name ?? SPECIES_CATALOG[target.species].label,
    };
  });
  const state = await buildRoomState(memberId, now, { bypassRead: txResult.moved });
  if (txResult.moved) {
    invalidateOtherHouseMembers(state.house.id, memberId);
    publishHouseUpdate({
      houseId: state.house.id,
      revision: state.house.revision,
      actorSlug: state.currentPartner.slug,
      actorName: state.currentPartner.name,
      kind: "pet_move",
      room,
      petId: txResult.petId,
      summary: `${firstName(state.currentPartner.name)} moved ${txResult.petName} to ${ROOMS[room].label} 🐾`,
    });
  }
  return { moved: txResult.moved, state };
}

export async function markEvolutionSeen(
  memberId: string,
  now: Date = new Date(),
  petId?: string,
): Promise<{ ok: true; state: RoomStateResponse }> {
  const changed = await getDb().transaction(async (tx) => {
    const { member, house } = await resolveMemberAndHouse(tx, memberId, true);
    const housePets = await loadHousePets(tx, house.id, true);
    const targets = petId ? [findTargetPet(housePets, petId)] : housePets;
    let didChange = false;
    for (const pet of targets) {
      if (!pet.stageSeenBy.includes(member.slug)) {
        await tx
          .update(pets)
          .set({ stageSeenBy: [...pet.stageSeenBy, member.slug] })
          .where(eq(pets.id, pet.id));
        didChange = true;
      }
    }
    if (didChange) await bumpRevision(tx, house.id, now);
    return didChange;
  });
  const state = await buildRoomState(memberId, now, { bypassRead: changed });
  if (changed) {
    invalidateOtherHouseMembers(state.house.id, memberId);
    publishHouseUpdate({
      houseId: state.house.id,
      revision: state.house.revision,
      actorSlug: state.currentPartner.slug,
      actorName: state.currentPartner.name,
      kind: "evolution",
    });
  }
  return { ok: true, state };
}

// ---------------------------------------------------------------------------
// Adoption ritual: secret pick -> partner lifts the blanket & names

export async function adoptPet(
  memberId: string,
  input: AdoptPetInput,
  now: Date = new Date(),
): Promise<MutationResponse> {
  const { feedback, notify } = await getDb().transaction(async (tx) => {
    const { member, pair, house } = await resolveMemberAndHouse(tx, memberId, true);
    const housePets = await loadHousePets(tx, house.id, true);
    const starter = findStarterPet(housePets);

    if (input.action === "pick") {
      if (house.pendingAdoption) {
        throw conflict("There's already a surprise basket waiting to be opened!");
      }
      const slots = availableAdoptionSlots(
        house.lifetimeFullBowls,
        housePets.length,
        house.housewarmingUnlocked,
      );
      if (slots <= 0) {
        throw conflict("Keep filling full bowls together to unlock the next adoption basket!");
      }
      if (housePets.some((p) => p.species === input.species)) {
        throw conflict(`You already have a ${SPECIES_CATALOG[input.species].label} in your homestead!`);
      }

      await tx
        .update(houses)
        .set({
          pendingAdoption: {
            thresholdIndex: Math.max(0, housePets.length - 1),
            pickedByMemberId: member.id,
            species: input.species,
            coat: input.coat,
            temperament: input.temperament,
            pickedAt: now.toISOString(),
          },
          revision: sql`${houses.revision} + 1`,
          updatedAt: now,
        })
        .where(eq(houses.id, house.id));
      await touchMember(tx, memberId, now);

      const other = member.slug === "you" ? pair.partner : pair.you;
      return {
        feedback: emptyFeedback(
          "You tucked a surprise companion into the basket! Wait for your housemate to lift the blanket and name them.",
          starter.level,
        ),
        notify: other?.pushSubscription
          ? {
              sub: other.pushSubscription,
              title: "A surprise adoption basket arrived!",
              body: `${member.name} tucked a new friend inside. Lift the blanket to meet and name them.`,
            }
          : null,
      };
    }

    // reveal
    const pending = house.pendingAdoption;
    if (!pending) throw conflict("No adoption basket is waiting right now.");
    if (pair.partner && pending.pickedByMemberId === member.id) {
      throw new ApiError(403, "Your housemate gets to lift the blanket and name this little friend!");
    }
    if (housePets.some((p) => p.species === pending.species)) {
      throw conflict(`A ${SPECIES_CATALOG[pending.species].label} is already living here.`);
    }

    const picker = [pair.you, pair.partner].find((m) => m?.id === pending.pickedByMemberId) ?? pair.you;
    const def = SPECIES_CATALOG[pending.species];
    const homeWing = wingForRoom(def.homeRoom);
    const candidateRooms: RoomId[] = [
      def.homeRoom,
      ...ROOM_IDS.filter((r) => r !== def.homeRoom && wingForRoom(r) === homeWing),
      ...ROOM_IDS.filter((r) => wingForRoom(r) !== homeWing),
    ];
    const targetRoom =
      candidateRooms.find(
        (room) => housePets.filter((p) => currentPetRoom(p) === room).length < MAX_PETS_PER_ROOM,
      ) ?? def.homeRoom;

    const [created] = await tx
      .insert(pets)
      .values({
        houseId: house.id,
        species: pending.species,
        coat: pending.coat,
        temperament: pending.temperament,
        name: input.petName,
        stage: "baby",
        level: 1,
        exp: 0,
        room: targetRoom,
        movedBy: member.slug,
        movedAt: now,
        isStarter: false,
        eggWarmedBy: [],
        stageSeenBy: [],
        fullBowlsWithPet: 0,
        pickedBySlug: picker.slug,
        namedBySlug: member.slug,
        adoptedAt: now,
      })
      .returning();
    if (!created) throw new ApiError(500, "Could not welcome your new companion.");

    await tx
      .update(houses)
      .set({
        pendingAdoption: null,
        starsBalance: house.starsBalance + ADOPTION_REVEAL_STARS,
        revision: sql`${houses.revision} + 1`,
        updatedAt: now,
      })
      .where(eq(houses.id, house.id));

    const toUnlock = ["companion_adopted"];
    if (housePets.length + 1 >= PET_SPECIES.length) toUnlock.push("all_pets");
    await unlockHouseMilestones(tx, house.id, toUnlock, now);
    await touchMember(tx, memberId, now);

    return {
      feedback: {
        ...emptyFeedback(
          `Welcome home, ${input.petName}! Your new ${def.label} moved into ${ROOMS[targetRoom].label}! (+${ADOPTION_REVEAL_STARS} Stars)`,
          starter.level,
        ),
        starsEarned: ADOPTION_REVEAL_STARS,
        adoptedPetId: created.id,
      } satisfies ActionFeedback,
      notify: null,
    };
  });

  if (notify) {
    void sendPartnerPush(notify.sub, {
      title: notify.title,
      body: notify.body,
      url: "/",
    });
  }

  return respond(memberId, feedback, now, {
    kind: input.action === "pick" ? "adoption_pick" : "adoption_reveal",
    celebrate: input.action === "reveal",
    petId: feedback.adoptedPetId,
    summary: (st) =>
      input.action === "pick"
        ? `${firstName(st.currentPartner.name)} tucked a surprise friend into the basket! 🧺`
        : `${firstName(st.currentPartner.name)} welcomed ${input.petName} home! 🎉`,
  });
}

// ---------------------------------------------------------------------------
// Pantry treats & Co-op Feast

export async function handleTreatAction(
  memberId: string,
  input: TreatActionInput,
  now: Date = new Date(),
): Promise<MutationResponse> {
  const feedback = await getDb().transaction(async (tx) => {
    const { member, pair, house } = await resolveMemberAndHouse(tx, memberId, true);
    const housePets = await loadHousePets(tx, house.id, true);
    const starter = findStarterPet(housePets);
    const localCycle = memberCycleDate(member, now);

    if (input.action === "save") {
      const [treat] = await tx
        .select()
        .from(pantryTreats)
        .where(
          and(
            eq(pantryTreats.id, input.treatId),
            eq(pantryTreats.houseId, house.id),
            isNull(pantryTreats.usedAt),
          ),
        )
        .limit(1)
        .for("update");
      if (!treat) throw notFound("That treat isn't in your pantry anymore.");

      await tx
        .update(pantryTreats)
        .set({ savedForSlug: otherSlug(member.slug), note: input.note })
        .where(eq(pantryTreats.id, treat.id));
      await bumpRevision(tx, house.id, now);
      await touchMember(tx, memberId, now);
      return emptyFeedback(`Saved ${TREAT_META[treat.treatType].label} for your housemate!`, starter.level);
    }

    if (input.action === "feast_seen") {
      const tray = house.feastTray;
      if (tray && tray.completedAt) {
        const seen = new Set(tray.seenByMemberIds ?? []);
        seen.add(member.id);
        const allSeen = pair.partner ? seen.has(pair.you.id) && seen.has(pair.partner.id) : true;
        await tx
          .update(houses)
          .set({
            feastTray: allSeen ? null : { ...tray, seenByMemberIds: [...seen] },
            revision: sql`${houses.revision} + 1`,
            updatedAt: now,
          })
          .where(eq(houses.id, house.id));
      }
      return emptyFeedback("Feast replay closed.", starter.level);
    }

    if (input.action === "feast_dismiss" || (input.action === "feast" && input.dismiss)) {
      if (house.feastTray?.completedAt) {
        await tx
          .update(houses)
          .set({
            feastTray: null,
            revision: sql`${houses.revision} + 1`,
            updatedAt: now,
          })
          .where(eq(houses.id, house.id));
        await touchMember(tx, memberId, now);
        return emptyFeedback("Feast tray cleared.", starter.level);
      }
      return emptyFeedback("No completed feast to clear.", starter.level);
    }

    if (input.action === "feast") {
      const [treat] = await tx
        .select()
        .from(pantryTreats)
        .where(
          and(
            eq(pantryTreats.id, input.treatId),
            eq(pantryTreats.houseId, house.id),
            isNull(pantryTreats.usedAt),
          ),
        )
        .limit(1)
        .for("update");
      if (!treat) throw notFound("That treat isn't in your pantry anymore.");
      if (treat.savedForSlug && treat.savedForSlug !== member.slug) {
        throw badRequest("You saved that treat for your housemate!");
      }

      const existingTray = house.feastTray;
      const trayOpen = existingTray && !existingTray.completedAt;

      if (!trayOpen) {
        await tx.update(pantryTreats).set({ usedAt: now }).where(eq(pantryTreats.id, treat.id));
        const nextTray: FeastTrayRecord = {
          treatA: treat.treatType,
          placedByMemberId: member.id,
          placedBySlug: member.slug,
          placedAt: now.toISOString(),
          seenByMemberIds: [],
        };
        await tx
          .update(houses)
          .set({
            feastTray: nextTray,
            revision: sql`${houses.revision} + 1`,
            updatedAt: now,
          })
          .where(eq(houses.id, house.id));
        await touchMember(tx, memberId, now);
        return emptyFeedback(
          `Placed ${TREAT_META[treat.treatType].label} on the Feast Tray! Waiting for your housemate to add a treat.`,
          starter.level,
        );
      }

      if (pair.partner && existingTray.placedByMemberId === member.id) {
        throw conflict("You already placed a treat on the tray. Wait for your housemate to add theirs!");
      }

      const recipe = feastRecipeForPair(existingTray.treatA, treat.treatType);
      await tx.update(pantryTreats).set({ usedAt: now }).where(eq(pantryTreats.id, treat.id));

      const hatched = starter.stage !== "egg";
      const starterStage = (starter.stage === "baby" || starter.stage === "grown"
        ? "duckling"
        : starter.stage) as PetStage;
      const baseExp = FEAST_COMPLETION_REWARD.exp + recipe.expBonus;
      const baseStars = FEAST_COMPLETION_REWARD.stars + recipe.starsBonus;
      const expRaw = hatched ? baseExp : 0;

      await tx.insert(activities).values({
        houseId: house.id,
        partnerId: member.id,
        localCycleDate: localCycle,
        type: "feast",
        mood: "thriving",
        note: `${recipe.name}: ${recipe.description}`,
        photoKey: null,
        expEarned: expRaw,
        starsEarned: baseStars,
        createdAt: now,
      });

      await ensureDailyRows(tx, house, localCycle);
      const activeQuests = await loadActiveQuests(tx, house.id, localCycle, true);
      const questResult = applyQuestEvent(activeQuests, { type: "feast" }, now);
      for (const [i, quest] of questResult.quests.entries()) {
        const before = activeQuests[i];
        if (before && (before.progress !== quest.progress || before.completedAt !== quest.completedAt)) {
          await tx
            .update(quests)
            .set({ progress: quest.progress, completedAt: quest.completedAt })
            .where(eq(quests.id, quest.id));
        }
      }

      const gain = applyExpGain(
        { level: starter.level, exp: starter.exp, stage: starterStage },
        expRaw + (hatched ? questResult.reward.exp : 0),
      );
      const starsEarned = baseStars + questResult.reward.stars + gain.bonusStars;
      const evolvedTo = gain.evolved ? gain.stage : null;

      await tx
        .update(pets)
        .set({
          level: gain.level,
          exp: gain.exp,
          stage: gain.stage,
          stageSeenBy: evolvedTo ? [] : starter.stageSeenBy,
        })
        .where(eq(pets.id, starter.id));

      const completedTray: FeastTrayRecord = {
        ...existingTray,
        treatB: treat.treatType,
        completedByMemberId: member.id,
        completedBySlug: member.slug,
        completedRecipe: recipe.key,
        completedRecipeName: recipe.name,
        completedAt: now.toISOString(),
        seenByMemberIds: [member.id],
      };

      await tx
        .update(houses)
        .set({
          feastTray: completedTray,
          starsBalance: house.starsBalance + starsEarned,
          revision: sql`${houses.revision} + 1`,
          updatedAt: now,
        })
        .where(eq(houses.id, house.id));
      await unlockHouseMilestones(
        tx,
        house.id,
        [
          "first_feast",
          ...progressMilestoneKeys({
            stage: gain.stage,
            level: gain.level,
            longestStreak: house.longestStreak,
          }),
        ],
        now,
      );
      await touchMember(tx, memberId, now);

      return {
        expEarned: gain.expApplied,
        starsEarned,
        leveledUp: gain.levelsGained > 0,
        newLevel: gain.level,
        evolvedTo,
        completedQuests: questResult.completed.map((q) => q.title),
        message: `Co-op Feast complete: ${recipe.name}! (+${gain.expApplied} EXP, +${starsEarned} Stars)`,
      } satisfies ActionFeedback;
    }

    // feed
    const targetPet = findTargetPet(housePets, input.petId);
    if (targetPet.stage === "egg") throw conflict("Warm and hatch the egg before feeding treats!");

    let treatType: TreatType = "kibble";
    if (input.treatId) {
      const [treat] = await tx
        .select()
        .from(pantryTreats)
        .where(
          and(
            eq(pantryTreats.id, input.treatId),
            eq(pantryTreats.houseId, house.id),
            isNull(pantryTreats.usedAt),
          ),
        )
        .limit(1)
        .for("update");
      if (!treat) throw notFound("That treat isn't in your pantry anymore.");
      if (treat.savedForSlug && treat.savedForSlug !== member.slug) {
        throw badRequest("You saved that treat for your housemate!");
      }
      treatType = treat.treatType;
      await tx
        .update(pantryTreats)
        .set({ usedAt: now, fedToPetId: targetPet.id })
        .where(eq(pantryTreats.id, treat.id));
    }

    const favorite = isFavoriteTreat(targetPet.species, treatType);
    const firstDiscovery = favorite && !targetPet.favoriteTreatDiscoveredBy;

    const [rewardedToday] = await tx
      .select({ n: count() })
      .from(activities)
      .where(
        and(
          eq(activities.houseId, house.id),
          eq(activities.partnerId, member.id),
          eq(activities.localCycleDate, localCycle),
          eq(activities.type, "treat"),
          gt(activities.starsEarned, 0),
          isNull(activities.authorName),
        ),
      );

    const bonusReward = getBonusReward("treat", rewardedToday?.n ?? 0, { favoriteTreat: favorite });
    const discoveryExp = firstDiscovery ? FAVORITE_DISCOVERY_BONUS.exp : 0;
    const discoveryStars = firstDiscovery ? FAVORITE_DISCOVERY_BONUS.stars : 0;
    const totalBaseExp = starter.stage !== "egg" ? bonusReward.exp + discoveryExp : 0;
    const totalBaseStars = bonusReward.stars + discoveryStars;

    if (firstDiscovery) {
      await tx
        .update(pets)
        .set({ favoriteTreatDiscoveredBy: member.slug })
        .where(eq(pets.id, targetPet.id));
      await unlockHouseMilestones(tx, house.id, ["favorite_treat"], now);
    }

    const petLabel = targetPet.name ?? SPECIES_CATALOG[targetPet.species].label;
    await tx.insert(activities).values({
      houseId: house.id,
      partnerId: member.id,
      localCycleDate: localCycle,
      type: "treat",
      mood: favorite ? "thriving" : null,
      note: firstDiscovery
        ? `Discovered ${petLabel}'s favorite treat: ${TREAT_META[treatType].label}!`
        : `Fed ${TREAT_META[treatType].label} to ${petLabel}.`,
      photoKey: null,
      expEarned: totalBaseExp,
      starsEarned: totalBaseStars,
      createdAt: now,
    });

    await ensureDailyRows(tx, house, localCycle);
    const activeQuests = await loadActiveQuests(tx, house.id, localCycle, true);
    const questResult = applyQuestEvent(activeQuests, { type: "treat" }, now);
    for (const [i, quest] of questResult.quests.entries()) {
      const before = activeQuests[i];
      if (before && (before.progress !== quest.progress || before.completedAt !== quest.completedAt)) {
        await tx
          .update(quests)
          .set({ progress: quest.progress, completedAt: quest.completedAt })
          .where(eq(quests.id, quest.id));
      }
    }

    const starterStage = (starter.stage === "baby" || starter.stage === "grown"
      ? "duckling"
      : starter.stage) as PetStage;
    const gain = applyExpGain(
      { level: starter.level, exp: starter.exp, stage: starterStage },
      totalBaseExp + (starter.stage !== "egg" ? questResult.reward.exp : 0),
    );
    const starsEarned = totalBaseStars + questResult.reward.stars + gain.bonusStars;
    const evolvedTo = gain.evolved ? gain.stage : null;

    await tx
      .update(pets)
      .set({
        level: gain.level,
        exp: gain.exp,
        stage: gain.stage,
        stageSeenBy: evolvedTo ? [] : starter.stageSeenBy,
      })
      .where(eq(pets.id, starter.id));

    await tx
      .update(houses)
      .set({
        starsBalance: house.starsBalance + starsEarned,
        revision: sql`${houses.revision} + 1`,
        updatedAt: now,
      })
      .where(eq(houses.id, house.id));
    await unlockHouseMilestones(
      tx,
      house.id,
      progressMilestoneKeys({
        stage: gain.stage,
        level: gain.level,
        longestStreak: house.longestStreak,
      }),
      now,
    );
    await touchMember(tx, memberId, now);

    const msg = firstDiscovery
      ? `Jackpot! ${TREAT_META[treatType].label} is ${petLabel}'s favorite treat! (+${FAVORITE_DISCOVERY_BONUS.exp} EXP, +${FAVORITE_DISCOVERY_BONUS.stars} Stars bonus!)`
      : favorite
        ? `${petLabel} devoured their favorite ${TREAT_META[treatType].label}!`
        : `${petLabel} happily munched the ${TREAT_META[treatType].label}.`;

    return {
      expEarned: gain.expApplied,
      starsEarned,
      leveledUp: gain.levelsGained > 0,
      newLevel: gain.level,
      evolvedTo,
      completedQuests: questResult.completed.map((q) => q.title),
      favoriteDiscovered: firstDiscovery,
      message: msg,
    } satisfies ActionFeedback;
  });

  const isFeastAction =
    input.action === "feast" || input.action === "feast_seen" || input.action === "feast_dismiss";
  return respond(memberId, feedback, now, {
    kind: isFeastAction ? "feast" : "treat",
    petId: input.action === "feed" ? input.petId : undefined,
    celebrate: (st) =>
      Boolean(feedback.favoriteDiscovered || (input.action === "feast" && st.house.feastTray?.completedAt)),
    summary: (st) => {
      const who = firstName(st.currentPartner.name);
      if (input.action === "save") return `${who} saved a pantry treat for you! 🧺`;
      if (input.action === "feast") {
        return st.house.feastTray?.completedAt
          ? `${who} completed the Co-op Feast: ${st.house.feastTray.completedRecipeName ?? "Picnic"}! 🎉`
          : `${who} placed a treat on the Feast Tray! 🧺`;
      }
      if (input.action === "feed") {
        return feedback.favoriteDiscovered
          ? `${who} discovered a favorite treat! ★`
          : `${who} tossed a tasty treat! 🌾`;
      }
      return undefined;
    },
  });
}

// ---------------------------------------------------------------------------
// Hidden gifts

export async function hideGift(
  memberId: string,
  input: CreateGiftInput,
  now: Date = new Date(),
): Promise<{ gift: HiddenGiftSummaryDTO; feedback: ActionFeedback; state: RoomStateResponse }> {
  const saved = input.kind === "photo" && input.photoDataUrl ? await savePhoto(input.photoDataUrl) : null;
  let result: {
    gift: HiddenGiftSummaryDTO;
    feedback: ActionFeedback;
    otherSub: StoredPushSubscription | null;
    memberName: string;
  };
  try {
    result = await getDb().transaction(async (tx) => {
      const { member, pair, house } = await resolveMemberAndHouse(tx, memberId, true);
      const housePets = await loadHousePets(tx, house.id, true);
      const starter = findStarterPet(housePets);
      const localCycle = memberCycleDate(member, now);

      const cycleStart = zonedTimeToUtc(localCycle, member.timezone, 4, 0);
      const cycleEnd = zonedTimeToUtc(addDays(localCycle, 1), member.timezone, 4, 0);
      const [hiddenTodayRow] = await tx
        .select({ n: count() })
        .from(hiddenGifts)
        .where(
          and(
            eq(hiddenGifts.houseId, house.id),
            eq(hiddenGifts.fromSlug, member.slug),
            gte(hiddenGifts.createdAt, cycleStart),
            lt(hiddenGifts.createdAt, cycleEnd),
          ),
        );
      if ((hiddenTodayRow?.n ?? 0) >= MAX_HIDDEN_GIFTS_PER_DAY) {
        throw conflict(
          `You've already tucked ${MAX_HIDDEN_GIFTS_PER_DAY} surprises today. Save the next one for tomorrow!`,
        );
      }

      const [existingInSpot] = await tx
        .select({ id: hiddenGifts.id })
        .from(hiddenGifts)
        .where(
          and(
            eq(hiddenGifts.houseId, house.id),
            eq(hiddenGifts.room, input.room),
            eq(hiddenGifts.hotspotKey, input.hotspotKey),
            isNull(hiddenGifts.foundAt),
          ),
        )
        .limit(1);
      if (existingInSpot) {
        throw conflict("Something is already tucked in that spot!");
      }

      let treatType: TreatType | null = null;
      if (input.kind === "treat" && input.treatId) {
        const [treat] = await tx
          .select()
          .from(pantryTreats)
          .where(
            and(
              eq(pantryTreats.id, input.treatId),
              eq(pantryTreats.houseId, house.id),
              isNull(pantryTreats.usedAt),
            ),
          )
          .limit(1)
          .for("update");
        if (!treat) throw notFound("That treat isn't in your pantry anymore.");
        treatType = treat.treatType;
        await tx.update(pantryTreats).set({ usedAt: now }).where(eq(pantryTreats.id, treat.id));
      }

      const [gift] = await tx
        .insert(hiddenGifts)
        .values({
          houseId: house.id,
          room: input.room,
          hotspotKey: input.hotspotKey,
          fromSlug: member.slug,
          kind: input.kind,
          note: input.note,
          photoKey: saved?.photoKey ?? null,
          treatType,
          createdAt: now,
        })
        .returning();
      if (!gift) throw new ApiError(500, "Could not hide gift.");

      await ensureDailyRows(tx, house, localCycle);
      const activeQuests = await loadActiveQuests(tx, house.id, localCycle, true);
      const questResult = applyQuestEvent(activeQuests, { type: "gift" }, now);
      for (const [i, quest] of questResult.quests.entries()) {
        const before = activeQuests[i];
        if (before && (before.progress !== quest.progress || before.completedAt !== quest.completedAt)) {
          await tx
            .update(quests)
            .set({ progress: quest.progress, completedAt: quest.completedAt })
            .where(eq(quests.id, quest.id));
        }
      }

      const starterStage = (starter.stage === "baby" || starter.stage === "grown"
        ? "duckling"
        : starter.stage) as PetStage;
      const gain = applyExpGain(
        { level: starter.level, exp: starter.exp, stage: starterStage },
        starter.stage !== "egg" ? questResult.reward.exp : 0,
      );
      const starsEarned = questResult.reward.stars + gain.bonusStars;
      if (gain.expApplied > 0 || gain.levelsGained > 0) {
        await tx
          .update(pets)
          .set({
            level: gain.level,
            exp: gain.exp,
            stage: gain.stage,
            stageSeenBy: gain.evolved ? [] : starter.stageSeenBy,
          })
          .where(eq(pets.id, starter.id));
        await unlockHouseMilestones(
          tx,
          house.id,
          progressMilestoneKeys({
            stage: gain.stage,
            level: gain.level,
            longestStreak: house.longestStreak,
          }),
          now,
        );
      }

      await tx
        .update(houses)
        .set({
          starsBalance: house.starsBalance + starsEarned,
          revision: sql`${houses.revision} + 1`,
          updatedAt: now,
        })
        .where(eq(houses.id, house.id));
      await touchMember(tx, memberId, now);

      const other = member.slug === "you" ? pair.partner : pair.you;
      const feedback: ActionFeedback = {
        expEarned: gain.expApplied,
        starsEarned,
        leveledUp: gain.levelsGained > 0,
        newLevel: gain.level,
        evolvedTo: gain.evolved ? gain.stage : null,
        completedQuests: questResult.completed.map((q) => q.title),
        message: `Surprise hidden in ${ROOMS[input.room].label}! Your housemate will spot it wiggling.`,
      };
      return {
        gift: toHiddenGiftDTO(gift, member.slug),
        feedback,
        otherSub: other?.pushSubscription ?? null,
        memberName: member.name,
      };
    });
  } catch (error) {
    if (saved) await deleteUploadedPhoto(saved.filename).catch(() => undefined);
    throw error;
  }

  if (result.otherSub) {
    void sendPartnerPush(result.otherSub, {
      title: `${result.memberName} hid a surprise!`,
      body: `Look around ${ROOMS[input.room].label} for something wiggling.`,
      url: "/",
    });
  }

  const state = await buildRoomState(memberId, now, { bypassRead: true });
  invalidateOtherHouseMembers(state.house.id, memberId);
  publishHouseUpdate({
    houseId: state.house.id,
    revision: state.house.revision,
    actorSlug: state.currentPartner.slug,
    actorName: state.currentPartner.name,
    kind: "gift_hide",
    summary: `${firstName(state.currentPartner.name)} hid a surprise somewhere in the house! 🎁`,
  });

  return { gift: result.gift, feedback: result.feedback, state };
}

export async function findGift(
  memberId: string,
  giftId: string,
  now: Date = new Date(),
): Promise<{ gift: HiddenGiftSummaryDTO; feedback: ActionFeedback; state: RoomStateResponse }> {
  const result = await getDb().transaction(async (tx) => {
    const { member, pair, house } = await resolveMemberAndHouse(tx, memberId, true);
    const housePets = await loadHousePets(tx, house.id, true);
    const starter = findStarterPet(housePets);
    const localCycle = memberCycleDate(member, now);

    const [gift] = await tx
      .select()
      .from(hiddenGifts)
      .where(and(eq(hiddenGifts.id, giftId), eq(hiddenGifts.houseId, house.id)))
      .limit(1)
      .for("update");
    if (!gift) throw notFound("That hidden gift wasn't found.");
    if (gift.foundAt) throw conflict("This gift was already found!");
    if (pair.partner && gift.fromSlug === member.slug) {
      throw new ApiError(403, "That surprise is hidden for your housemate!");
    }

    const [updated] = await tx
      .update(hiddenGifts)
      .set({ foundAt: now, foundBySlug: member.slug })
      .where(eq(hiddenGifts.id, gift.id))
      .returning();

    if (gift.kind === "treat" && gift.treatType) {
      await tx.insert(pantryTreats).values({
        houseId: house.id,
        treatType: gift.treatType,
        earnedBySlug: gift.fromSlug,
        savedForSlug: member.slug,
        note: gift.note,
        createdAt: now,
      });
    }

    const expRaw = starter.stage !== "egg" ? GIFT_FOUND_REWARD.exp : 0;
    if (gift.kind === "note" || gift.kind === "photo") {
      // Credit the sender (falling back to finder only if sender left).
      const sender = (gift.fromSlug === "you" ? pair.you : pair.partner) ?? member;
      const activityNote = gift.note
        ? `${gift.note} (found by ${member.name})`
        : `Hidden ${gift.kind} found by ${member.name}`;
      await tx.insert(activities).values({
        houseId: house.id,
        partnerId: sender.id,
        localCycleDate: localCycle,
        type: "gift",
        mood: "happy",
        note: activityNote,
        photoKey: gift.photoKey,
        expEarned: expRaw,
        starsEarned: GIFT_FOUND_REWARD.stars,
        createdAt: now,
      });
    }

    const starterStage = (starter.stage === "baby" || starter.stage === "grown"
      ? "duckling"
      : starter.stage) as PetStage;
    const gain = applyExpGain({ level: starter.level, exp: starter.exp, stage: starterStage }, expRaw);
    const starsEarned = GIFT_FOUND_REWARD.stars + gain.bonusStars;

    await tx
      .update(pets)
      .set({
        level: gain.level,
        exp: gain.exp,
        stage: gain.stage,
        stageSeenBy: gain.evolved ? [] : starter.stageSeenBy,
      })
      .where(eq(pets.id, starter.id));

    await tx
      .update(houses)
      .set({
        starsBalance: house.starsBalance + starsEarned,
        revision: sql`${houses.revision} + 1`,
        updatedAt: now,
      })
      .where(eq(houses.id, house.id));
    await unlockHouseMilestones(
      tx,
      house.id,
      [
        "first_gift",
        ...progressMilestoneKeys({
          stage: gain.stage,
          level: gain.level,
          longestStreak: house.longestStreak,
        }),
      ],
      now,
    );
    await touchMember(tx, memberId, now);

    return {
      gift: toHiddenGiftDTO(updated ?? { ...gift, foundAt: now, foundBySlug: member.slug }, member.slug),
      feedback: {
        expEarned: gain.expApplied,
        starsEarned,
        leveledUp: gain.levelsGained > 0,
        newLevel: gain.level,
        evolvedTo: gain.evolved ? gain.stage : null,
        completedQuests: [],
        message: `You found a hidden ${gift.kind} in ${ROOMS[isRoomId(gift.room) ? gift.room : "living"].label}! (+${starsEarned} Stars)`,
      } satisfies ActionFeedback,
    };
  });

  const state = await buildRoomState(memberId, now, { bypassRead: true });
  invalidateOtherHouseMembers(state.house.id, memberId);
  publishHouseUpdate({
    houseId: state.house.id,
    revision: state.house.revision,
    actorSlug: state.currentPartner.slug,
    actorName: state.currentPartner.name,
    kind: "gift_find",
    celebrate: true,
    summary: `${firstName(state.currentPartner.name)} found your hidden gift! 🎁✨`,
  });

  return { ...result, state };
}

// ---------------------------------------------------------------------------
// Chapters

export async function startNextChapter(
  memberId: string,
  input: CreateChapterInput,
  now: Date = new Date(),
): Promise<{ chapter: ChapterArchiveDTO; state: RoomStateResponse }> {
  const archived = await getDb().transaction(async (tx) => {
    const { pair, house } = await resolveMemberAndHouse(tx, memberId, true);
    const housePets = await loadHousePets(tx, house.id);
    const [photoCountRow, chapterFeedRows] = await Promise.all([
      tx
        .select({ n: count() })
        .from(activities)
        .where(
          and(
            eq(activities.houseId, house.id),
            isNotNull(activities.photoKey),
            gte(activities.createdAt, house.chapterStartDate),
          ),
        ),
      tx
        .select({
          partnerId: activities.partnerId,
          localCycleDate: activities.localCycleDate,
        })
        .from(activities)
        .where(
          and(
            eq(activities.houseId, house.id),
            inArray(activities.type, [...FEEDING_ACTIVITY_TYPES]),
            gte(activities.createdAt, house.chapterStartDate),
            isNull(activities.authorName),
          ),
        )
        .groupBy(activities.partnerId, activities.localCycleDate),
    ]);

    const youDays = new Set<string>();
    const partnerDays = new Set<string>();
    for (const row of chapterFeedRows) {
      if (row.partnerId === pair.you.id) youDays.add(row.localCycleDate);
      else if (pair.partner && row.partnerId === pair.partner.id) partnerDays.add(row.localCycleDate);
    }
    let chapterFullBowls = 0;
    for (const day of youDays) {
      if (partnerDays.has(day)) chapterFullBowls += 1;
    }

    const previousWasCountdown =
      house.chapterType === "countdown" || house.chapterType === "next_trip";
    const summary = {
      fullBowls: chapterFullBowls,
      streak: house.currentStreak,
      longestStreak: house.longestStreak,
      petNames: housePets.map((p) => p.name ?? SPECIES_CATALOG[p.species].label),
      photoCount: photoCountRow[0]?.n ?? 0,
      trophyKey: previousWasCountdown ? "souvenir_snow_globe" : "souvenir_golden_duck",
    };

    const [created] = await tx
      .insert(chapters)
      .values({
        houseId: house.id,
        chapterType: house.chapterType,
        title: house.chapterTitle,
        startDate: house.chapterStartDate,
        endDate: house.chapterEndDate,
        completedAt: now,
        summaryJson: summary,
        createdAt: now,
      })
      .returning();
    if (!created) throw new ApiError(500, "Could not archive current chapter.");

    await tx
      .update(houses)
      .set({
        chapterType: input.chapterType,
        chapterTitle: input.title,
        chapterStartDate: input.startDate,
        chapterEndDate: input.endDate,
        revision: sql`${houses.revision} + 1`,
        updatedAt: now,
      })
      .where(eq(houses.id, house.id));
    await touchMember(tx, memberId, now);
    return created;
  });

  const state = await buildRoomState(memberId, now, { bypassRead: true });
  invalidateOtherHouseMembers(state.house.id, memberId);
  publishHouseUpdate({
    houseId: state.house.id,
    revision: state.house.revision,
    actorSlug: state.currentPartner.slug,
    actorName: state.currentPartner.name,
    kind: "chapter",
    celebrate: true,
    summary: `${firstName(state.currentPartner.name)} started a new chapter: ${input.title} 🗺️`,
  });
  return { chapter: toChapterArchiveDTO(archived), state };
}

// ---------------------------------------------------------------------------
// Settings, Push & Account Deletion

export async function updateSettings(
  memberId: string,
  input: SettingsInput,
  now: Date = new Date(),
): Promise<{ state: RoomStateResponse }> {
  await getDb().transaction(async (tx) => {
    const { member, house } = await resolveMemberAndHouse(tx, memberId, true);
    const housePets = await loadHousePets(tx, house.id, true);

    const nextChapterType = input.chapterType ?? house.chapterType;
    const isEvergreen = nextChapterType === "open_ended" || nextChapterType === "living_together";
    const creatorTzChanged =
      member.slug === "you" && input.timezone !== undefined && input.timezone !== member.timezone;
    const nextStart =
      input.tripStartDate !== undefined
        ? input.tripStartDate
        : creatorTzChanged
          ? zonedTimeToUtc(
              formatDayInTimeZone(house.chapterStartDate, member.timezone),
              input.timezone!,
            )
          : house.chapterStartDate;
    const nextEnd =
      input.returnDate !== undefined
        ? input.returnDate
        : creatorTzChanged && house.chapterEndDate
          ? zonedTimeToUtc(
              formatDayInTimeZone(house.chapterEndDate, member.timezone),
              input.timezone!,
            )
          : house.chapterEndDate;

    if (!isEvergreen && !nextEnd) {
      throw badRequest("Return date is required for countdown and next_trip chapters.");
    }
    if (nextEnd && nextEnd.getTime() <= nextStart.getTime()) {
      throw badRequest("Return date must be after the trip start date.");
    }

    if (input.petName !== undefined) {
      const targetPet = findTargetPet(housePets, input.petId);
      await tx
        .update(pets)
        .set({ name: input.petName, namedBySlug: input.petName ? member.slug : targetPet.namedBySlug })
        .where(eq(pets.id, targetPet.id));
    }

    const houseChanges: Partial<typeof houses.$inferInsert> = {
      updatedAt: now,
    };
    if (input.houseName !== undefined) houseChanges.houseName = input.houseName;
    if (input.relationshipType !== undefined) houseChanges.relationshipType = input.relationshipType;
    if (input.chapterType !== undefined) houseChanges.chapterType = input.chapterType;
    if (input.chapterTitle !== undefined) houseChanges.chapterTitle = input.chapterTitle;
    if (input.tripStartDate !== undefined || creatorTzChanged) {
      houseChanges.chapterStartDate = nextStart;
    }
    if (input.returnDate !== undefined || (creatorTzChanged && house.chapterEndDate !== null)) {
      houseChanges.chapterEndDate = nextEnd;
    }
    if (input.vinylSong !== undefined) {
      houseChanges.vinylSong = input.vinylSong
        ? { ...input.vinylSong, setBySlug: member.slug, setAt: now.toISOString() }
        : null;
    }
    await tx
      .update(houses)
      .set({ ...houseChanges, revision: sql`${houses.revision} + 1` })
      .where(eq(houses.id, house.id));

    const memberChanges: Partial<typeof houseMembers.$inferInsert> = { lastSeenAt: now };
    if (input.partnerName !== undefined) memberChanges.name = input.partnerName;
    if (input.cityLabel !== undefined) memberChanges.cityLabel = input.cityLabel;
    if (input.timezone !== undefined) memberChanges.timezone = input.timezone;
    if (input.avatarKey !== undefined) memberChanges.avatarKey = input.avatarKey;
    await tx.update(houseMembers).set(memberChanges).where(eq(houseMembers.id, memberId));
  });
  invalidateAuthCache({ memberId });
  const state = await buildRoomState(memberId, now, { bypassRead: true });
  invalidateOtherHouseMembers(state.house.id, memberId);
  publishHouseUpdate({
    houseId: state.house.id,
    revision: state.house.revision,
    actorSlug: state.currentPartner.slug,
    actorName: state.currentPartner.name,
    kind: "settings",
    invalidateMemberId: memberId,
    summary: input.vinylSong
      ? `${firstName(state.currentPartner.name)} put "${input.vinylSong.title}" on the vinyl player! 🎵`
      : `${firstName(state.currentPartner.name)} updated house settings`,
  });
  return { state };
}

export async function updatePushSubscription(
  memberId: string,
  subscription: StoredPushSubscription | null,
): Promise<void> {
  await getDb()
    .update(houseMembers)
    .set({ pushSubscription: subscription })
    .where(eq(houseMembers.id, memberId));
  invalidateAuthCache({ memberId });
}

export type DeleteAccountResult =
  | { action: "delete"; deletedHouseId: string }
  | { action: "leave"; leftHouseId: string };

export async function deleteHouseAccount(
  memberId: string,
  options: DeleteAccountInput,
  now: Date = new Date(),
): Promise<DeleteAccountResult> {
  const db = getDb();
  const txResult = await db.transaction(async (tx) => {
    const [me] = await tx.select().from(houseMembers).where(eq(houseMembers.id, memberId)).limit(1);
    if (!me) throw new ApiError(401, "Please sign in again.");

    if (
      !options ||
      typeof options.passcode !== "string" ||
      options.passcode.length === 0 ||
      options.passcode.length > MAX_PASSCODE_LENGTH ||
      !verifyPasscode(options.passcode, me.passcodeHash)
    ) {
      throw new ApiError(403, "Incorrect secret word.");
    }

    const house = await loadHouse(tx, me.houseId, true);
    const members = await tx.select().from(houseMembers).where(eq(houseMembers.houseId, house.id));
    const other = members.find((m) => m.id !== me.id) ?? null;
    const action = options.action ?? "delete";

    if (action === "leave") {
      if (me.slug === "you" && other) {
        throw badRequest(
          "As the creator, you can't leave while your housemate is still here. Delete the house instead.",
        );
      }
      if (!other) {
        throw badRequest("You're the last member in this homestead. Choose Delete House instead.");
      }

      // Stamp the departing member's name before reassigning partnerId to the
      // remaining creator so ON DELETE CASCADE preserves history without
      // relabeling old check-ins or photos as the creator's own.
      await tx
        .update(activities)
        .set({
          authorName: sql`coalesce(${activities.authorName}, ${me.name})`,
          partnerId: other.id,
        })
        .where(and(eq(activities.houseId, house.id), eq(activities.partnerId, me.id)));

      // Archive and remove the departing partner's prompt answers so a newly
      // joined housemate never inherits them as their own.
      const promptRows = await tx
        .select()
        .from(promptEntries)
        .where(
          and(
            eq(promptEntries.houseId, house.id),
            sql`jsonb_typeof(${promptEntries.answers}->'partner') = 'object'`,
          ),
        )
        .for("update");
      for (const row of promptRows) {
        const partnerAnswer = row.answers?.partner;
        if (!partnerAnswer) continue;
        const nextAnswers: PromptEntriesAnswers = {};
        if (row.answers.you) nextAnswers.you = row.answers.you;
        nextAnswers.formerAnswers = [
          ...(row.answers.formerAnswers ?? []),
          {
            authorName: me.name,
            text: partnerAnswer.text,
            answeredAt: partnerAnswer.answeredAt,
          },
        ];
        await tx
          .update(promptEntries)
          .set({ answers: nextAnswers })
          .where(eq(promptEntries.id, row.id));
      }

      // Remove unfound hidden gifts (both sent by and waiting for the departing
      // housemate) so a future member never opens private surprises.
      const deletedGifts = await tx
        .delete(hiddenGifts)
        .where(and(eq(hiddenGifts.houseId, house.id), isNull(hiddenGifts.foundAt)))
        .returning({ photoKey: hiddenGifts.photoKey });
      const prefix = `${UPLOADS_PUBLIC_PREFIX}/`;
      const giftFilenames = new Set<string>();
      for (const gift of deletedGifts) {
        if (gift.photoKey && gift.photoKey.startsWith(prefix)) {
          const name = gift.photoKey.slice(prefix.length);
          if (validatePhotoFilename(name)) giftFilenames.add(name);
        }
      }

      // Clear personal save-for notes on unused treats earmarked for the departing partner.
      await tx
        .update(pantryTreats)
        .set({ savedForSlug: null, note: null })
        .where(
          and(
            eq(pantryTreats.houseId, house.id),
            isNull(pantryTreats.usedAt),
            eq(pantryTreats.savedForSlug, "partner"),
          ),
        );

      await tx.delete(houseMembers).where(eq(houseMembers.id, me.id));
      await tx
        .update(houses)
        .set({
          inviteToken: randomBytes(18).toString("base64url"),
          inviteUsedAt: null,
          revision: sql`${houses.revision} + 1`,
          updatedAt: now,
        })
        .where(eq(houses.id, house.id));

      return {
        result: { action: "leave" as const, leftHouseId: house.id },
        filenames: [...giftFilenames],
        houseId: house.id,
        nextRevision: house.revision + 1,
        actorSlug: me.slug,
        actorName: me.name,
      };
    }

    // action === "delete"
    if (me.slug !== "you" && other) {
      throw new ApiError(
        403,
        "Only the creator can delete the entire homestead. Choose Leave House instead.",
      );
    }

    const [activityPhotos, giftPhotos] = await Promise.all([
      tx
        .select({ photoKey: activities.photoKey })
        .from(activities)
        .where(and(eq(activities.houseId, house.id), isNotNull(activities.photoKey))),
      tx
        .select({ photoKey: hiddenGifts.photoKey })
        .from(hiddenGifts)
        .where(and(eq(hiddenGifts.houseId, house.id), isNotNull(hiddenGifts.photoKey))),
    ]);

    const filenames = new Set<string>();
    const prefix = `${UPLOADS_PUBLIC_PREFIX}/`;
    for (const row of [...activityPhotos, ...giftPhotos]) {
      if (row.photoKey && row.photoKey.startsWith(prefix)) {
        const name = row.photoKey.slice(prefix.length);
        if (validatePhotoFilename(name)) filenames.add(name);
      }
    }

    await tx.delete(houses).where(eq(houses.id, house.id));
    return {
      result: { action: "delete" as const, deletedHouseId: house.id },
      filenames: [...filenames],
      houseId: house.id,
      nextRevision: house.revision + 1,
      actorSlug: me.slug,
      actorName: me.name,
    };
  });

  invalidateAuthCache({ houseId: txResult.houseId });
  invalidateHouseCache(txResult.houseId);
  if (txResult.result.action === "leave") {
    publishHouseUpdate({
      houseId: txResult.houseId,
      revision: txResult.nextRevision,
      actorSlug: txResult.actorSlug,
      actorName: txResult.actorName,
      kind: "partner_left",
      invalidateMemberId: memberId,
      summary: `${firstName(txResult.actorName)} left the homestead`,
    });
  }

  if (txResult.filenames.length > 0) {
    // Best-effort cleanup of stored photo blobs after DB cascade completes.
    await Promise.allSettled(txResult.filenames.map((name) => deleteUploadedPhoto(name)));
  }
  return txResult.result;
}
