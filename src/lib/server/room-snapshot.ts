/**
 * High-performance consolidated single-query room snapshot loader and coherent
 * revision-keyed in-memory cache for MeAwake houses.
 *
 * Replaces 20 separate SQL round-trips (including 3 unconditional writes per read)
 * with 1 single PostgreSQL CTE query on cache miss and 0 SQL queries on warm
 * steady-state reads, invalidated immediately on every mutation and via
 * Postgres LISTEN/NOTIFY across processes.
 */

import { sql } from "drizzle-orm";
import type { Database } from "@/db";
import type { AvatarKey } from "@/db/catalog";
import type {
  ChapterRow,
  ChapterSummaryRecord,
  FeastTrayRecord,
  GiftKind,
  HiddenGift,
  House,
  HouseChapterType,
  HouseItem,
  HouseMember,
  HouseMilestone,
  HouseRelationshipType,
  PantryTreat,
  PartnerSlug,
  PendingAdoptionRecord,
  PetRow,
  PromptEntriesAnswers,
  PromptEntry,
  Quest,
  StoredActivityType,
  StoredPetStage,
  VinylSongRecord,
} from "@/db/schema";
import type { RoomStateResponse } from "@/lib/api-types";
import { invalidateAuthCache } from "@/lib/auth";
import type { PetSpecies, PetTemperament, TreatType } from "@/lib/pets";
import type { RoomId } from "@/lib/room-slots";
import type { CycleDate } from "@/lib/game/time";
import { registerRemoteInvalidateHook } from "./realtime";
import { getWeatherCacheVersion } from "./weather";

// ---------------------------------------------------------------------------
// Coherent in-memory room & sync caches

const ROOM_CACHE_TTL_MS = 25_000;
const SYNC_CACHE_TTL_MS = 25_000;
const MAX_CACHE_ENTRIES = 400;

interface CachedRoomEntry {
  houseId: string;
  revision: number;
  youTimezone: string;
  partnerTimezone: string | null;
  weatherVersion: number;
  syncToken: string;
  state: RoomStateResponse;
  json?: string;
  expiresAt: number;
}

interface CachedSyncEntry {
  revision: number;
  youTimezone: string;
  partnerTimezone: string | null;
  expiresAt: number;
}

interface SnapshotCacheStore {
  rooms: Map<string, CachedRoomEntry>;
  syncs: Map<string, CachedSyncEntry>;
  hookRegistered: boolean;
}

const globalForSnapshotCache = globalThis as unknown as {
  __meawakeSnapshotCache?: SnapshotCacheStore;
};

function getCacheStore(): SnapshotCacheStore {
  if (!globalForSnapshotCache.__meawakeSnapshotCache) {
    globalForSnapshotCache.__meawakeSnapshotCache = {
      rooms: new Map(),
      syncs: new Map(),
      hookRegistered: false,
    };
  }
  const store = globalForSnapshotCache.__meawakeSnapshotCache;
  if (!store.hookRegistered) {
    store.hookRegistered = true;
    registerRemoteInvalidateHook((houseId, memberId) => {
      invalidateHouseCache(houseId);
      if (memberId) invalidateAuthCache({ memberId });
      else invalidateAuthCache({ houseId });
    });
  }
  return store;
}

export function isSnapshotCacheEnabled(forceCache?: boolean): boolean {
  if (forceCache === true) return true;
  if (forceCache === false) return false;
  return !process.env.VITEST;
}

/** Immediately drops cached snapshots and sync metadata for one house (or all houses). */
export function invalidateHouseCache(houseId?: string): void {
  const store = getCacheStore();
  if (!houseId) {
    store.rooms.clear();
    store.syncs.clear();
    return;
  }
  store.syncs.delete(houseId);
  for (const [memberId, entry] of store.rooms) {
    if (entry.houseId === houseId) {
      store.rooms.delete(memberId);
    }
  }
}

/** Evicts cached snapshots for housemates other than `keepMemberId` after a mutation refreshes caller state. */
export function invalidateOtherHouseMembers(houseId: string, keepMemberId: string): void {
  const store = getCacheStore();
  for (const [memberId, entry] of store.rooms) {
    if (entry.houseId === houseId && memberId !== keepMemberId) {
      store.rooms.delete(memberId);
    }
  }
}

export function getCachedRoomSnapshotEntry(
  memberId: string,
  now: Date,
  computeToken: (
    house: { revision: number },
    pair: { you: { timezone: string }; partner: { timezone: string } | null },
    at: Date,
  ) => string,
  forceCache?: boolean,
): CachedRoomEntry | null {
  if (!isSnapshotCacheEnabled(forceCache)) return null;
  const store = getCacheStore();
  const entry = store.rooms.get(memberId);
  if (!entry) return null;
  if (entry.expiresAt <= now.getTime()) {
    store.rooms.delete(memberId);
    return null;
  }
  if (entry.weatherVersion !== getWeatherCacheVersion()) {
    store.rooms.delete(memberId);
    return null;
  }
  const currentToken = computeToken(
    { revision: entry.revision },
    {
      you: { timezone: entry.youTimezone },
      partner: entry.partnerTimezone ? { timezone: entry.partnerTimezone } : null,
    },
    now,
  );
  if (currentToken !== entry.syncToken) {
    store.rooms.delete(memberId);
    return null;
  }
  return entry;
}

export function getCachedRoomSnapshot(
  memberId: string,
  now: Date,
  computeToken: (
    house: { revision: number },
    pair: { you: { timezone: string }; partner: { timezone: string } | null },
    at: Date,
  ) => string,
  forceCache?: boolean,
): RoomStateResponse | null {
  return getCachedRoomSnapshotEntry(memberId, now, computeToken, forceCache)?.state ?? null;
}

export function getCachedRoomJson(
  memberId: string,
  now: Date,
  computeToken: (
    house: { revision: number },
    pair: { you: { timezone: string }; partner: { timezone: string } | null },
    at: Date,
  ) => string,
  forceCache?: boolean,
): string | null {
  const entry = getCachedRoomSnapshotEntry(memberId, now, computeToken, forceCache);
  if (!entry) return null;
  if (!entry.json) entry.json = JSON.stringify(entry.state);
  return entry.json;
}

export function setCachedRoomSnapshot(
  memberId: string,
  input: {
    houseId: string;
    revision: number;
    youTimezone: string;
    partnerTimezone: string | null;
    syncToken: string;
    state: RoomStateResponse;
    now: Date;
  },
  forceCache?: boolean,
): void {
  if (!isSnapshotCacheEnabled(forceCache)) return;
  const store = getCacheStore();
  if (store.rooms.size >= MAX_CACHE_ENTRIES) {
    const oldest = store.rooms.keys().next().value;
    if (oldest) store.rooms.delete(oldest);
  }
  store.rooms.set(memberId, {
    houseId: input.houseId,
    revision: input.revision,
    youTimezone: input.youTimezone,
    partnerTimezone: input.partnerTimezone,
    weatherVersion: getWeatherCacheVersion(),
    syncToken: input.syncToken,
    state: input.state,
    expiresAt: input.now.getTime() + ROOM_CACHE_TTL_MS,
  });
  setCachedSyncMeta(
    input.houseId,
    {
      revision: input.revision,
      youTimezone: input.youTimezone,
      partnerTimezone: input.partnerTimezone,
      now: input.now,
    },
    forceCache,
  );
}

export function getCachedSyncMeta(
  houseId: string,
  now: Date,
  forceCache?: boolean,
): { revision: number; youTimezone: string; partnerTimezone: string | null } | null {
  if (!isSnapshotCacheEnabled(forceCache)) return null;
  const store = getCacheStore();
  const entry = store.syncs.get(houseId);
  if (!entry) return null;
  if (entry.expiresAt <= now.getTime()) {
    store.syncs.delete(houseId);
    return null;
  }
  return {
    revision: entry.revision,
    youTimezone: entry.youTimezone,
    partnerTimezone: entry.partnerTimezone,
  };
}

export function setCachedSyncMeta(
  houseId: string,
  input: {
    revision: number;
    youTimezone: string;
    partnerTimezone: string | null;
    now: Date;
  },
  forceCache?: boolean,
): void {
  if (!isSnapshotCacheEnabled(forceCache)) return;
  const store = getCacheStore();
  if (store.syncs.size >= MAX_CACHE_ENTRIES) {
    const oldest = store.syncs.keys().next().value;
    if (oldest) store.syncs.delete(oldest);
  }
  store.syncs.set(houseId, {
    revision: input.revision,
    youTimezone: input.youTimezone,
    partnerTimezone: input.partnerTimezone,
    expiresAt: input.now.getTime() + SYNC_CACHE_TTL_MS,
  });
}

// ---------------------------------------------------------------------------
// Single-query PostgreSQL snapshot loader

export interface RawRecentActivityRow {
  id: string;
  houseId: string;
  partnerId: string;
  authorName: string | null;
  localCycleDate: CycleDate;
  type: StoredActivityType;
  mood: string | null;
  note: string | null;
  photoKey: string | null;
  expEarned: number;
  starsEarned: number;
  createdAt: Date;
  partnerSlug: PartnerSlug;
  partnerName: string;
}

export interface RawNoteRow {
  partnerSlug: PartnerSlug;
  partnerName: string;
  authorName: string | null;
  note: string | null;
  mood: string | null;
  createdAt: Date;
}

export interface RawFlashbackPhotoRow {
  id: string;
  localCycleDate: CycleDate;
  note: string | null;
  photoKey: string | null;
  authorName: string | null;
  createdAt: Date;
  partnerName: string;
}

export interface HouseSnapshotData {
  current: HouseMember;
  you: HouseMember;
  partner: HouseMember | null;
  house: House;
  cycleDate: CycleDate;
  housePets: PetRow[];
  fedCycles: { youCycles: CycleDate[]; partnerCycles: CycleDate[] };
  questRows: Quest[];
  promptRow: PromptEntry | null;
  ownedItemRows: HouseItem[];
  unlockedMilestoneRows: HouseMilestone[];
  recentRows: RawRecentActivityRow[];
  noteRows: RawNoteRow[];
  treatRows: PantryTreat[];
  unfoundGiftRows: HiddenGift[];
  foundGiftRows: HiddenGift[];
  chapterRows: ChapterRow[];
  flashbackPhotos: RawFlashbackPhotoRow[];
  flashbackPrompts: PromptEntry[];
}

function asDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

function asNullableDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  return asDate(value);
}

interface RawSqlPayload {
  house: Record<string, unknown> | null;
  members: Array<Record<string, unknown>>;
  cycle_date: string;
  pets: Array<Record<string, unknown>>;
  fed_cycles: Array<{ partner_id: string; local_cycle_date: string }>;
  quests: Array<Record<string, unknown>>;
  prompt: Record<string, unknown> | null;
  house_items: Array<Record<string, unknown>>;
  house_milestones: Array<Record<string, unknown>>;
  recent_activities: Array<Record<string, unknown>>;
  note_rows: Array<Record<string, unknown>>;
  pantry_treats: Array<Record<string, unknown>>;
  unfound_gifts: Array<Record<string, unknown>>;
  found_gifts: Array<Record<string, unknown>>;
  chapters: Array<Record<string, unknown>>;
  flashback_photos: Array<Record<string, unknown>>;
  flashback_prompts: Array<Record<string, unknown>>;
}

function mapMember(r: Record<string, unknown>): HouseMember {
  return {
    id: String(r.id),
    houseId: String(r.house_id),
    slug: r.slug as PartnerSlug,
    name: String(r.name),
    cityLabel: String(r.city_label),
    timezone: String(r.timezone),
    avatarKey: r.avatar_key as AvatarKey,
    awakeStatus: r.awake_status as "awake" | "asleep",
    lastSeenAt: asNullableDate(r.last_seen_at),
    passcodeHash: "",
    pushSubscription: null,
    createdAt: asDate(r.created_at),
  };
}

function mapHouse(r: Record<string, unknown>): House {
  return {
    id: String(r.id),
    houseName: String(r.house_name),
    relationshipType: r.relationship_type as HouseRelationshipType,
    chapterType: r.chapter_type as HouseChapterType,
    chapterTitle: String(r.chapter_title),
    chapterStartDate: asDate(r.chapter_start_date),
    chapterEndDate: asNullableDate(r.chapter_end_date),
    currentStreak: Number(r.current_streak),
    longestStreak: Number(r.longest_streak),
    lastStreakCycle: (r.last_streak_cycle as string | null) ?? null,
    lifetimeFullBowls: Number(r.lifetime_full_bowls),
    freezeTokens: Number(r.freeze_tokens),
    starsBalance: Number(r.stars_balance),
    revision: Number(r.revision),
    soloStarted: Boolean(r.solo_started),
    housewarmingUnlocked: Boolean(r.housewarming_unlocked),
    pendingAdoption: (r.pending_adoption as PendingAdoptionRecord | null) ?? null,
    vinylSong: (r.vinyl_song as VinylSongRecord | null) ?? null,
    feastTray: (r.feast_tray as FeastTrayRecord | null) ?? null,
    inviteToken: (r.invite_token as string | null) ?? null,
    invitedPartnerName: (r.invited_partner_name as string | null) ?? null,
    invitedPartnerCity: (r.invited_partner_city as string | null) ?? null,
    inviteUsedAt: asNullableDate(r.invite_used_at),
    createdAt: asDate(r.created_at),
    updatedAt: asDate(r.updated_at),
  };
}

function mapPet(r: Record<string, unknown>): PetRow {
  return {
    id: String(r.id),
    houseId: String(r.house_id),
    species: r.species as PetSpecies,
    coat: String(r.coat),
    temperament: r.temperament as PetTemperament,
    name: (r.name as string | null) ?? null,
    stage: r.stage as StoredPetStage,
    level: Number(r.level),
    exp: Number(r.exp),
    room: r.room as RoomId,
    movedBy: (r.moved_by as PartnerSlug | null) ?? null,
    movedAt: asNullableDate(r.moved_at),
    isStarter: Boolean(r.is_starter),
    eggWarmedBy: Array.isArray(r.egg_warmed_by) ? (r.egg_warmed_by as string[]) : [],
    stageSeenBy: Array.isArray(r.stage_seen_by) ? (r.stage_seen_by as string[]) : [],
    equippedHeadKey: (r.equipped_head_key as string | null) ?? null,
    equippedNeckKey: (r.equipped_neck_key as string | null) ?? null,
    fullBowlsWithPet: Number(r.full_bowls_with_pet),
    pickedBySlug: (r.picked_by_slug as PartnerSlug | null) ?? null,
    namedBySlug: (r.named_by_slug as PartnerSlug | null) ?? null,
    favoriteTreatDiscoveredBy: (r.favorite_treat_discovered_by as string | null) ?? null,
    adoptedAt: asDate(r.adopted_at),
    createdAt: asDate(r.created_at),
  };
}

function mapQuest(r: Record<string, unknown>): Quest {
  return {
    id: String(r.id),
    houseId: String(r.house_id),
    cycleDate: String(r.cycle_date),
    scope: r.scope as "daily" | "weekly",
    questKey: String(r.quest_key),
    title: String(r.title),
    target: Number(r.target),
    progress: Number(r.progress),
    expReward: Number(r.exp_reward),
    starsReward: Number(r.stars_reward),
    completedAt: asNullableDate(r.completed_at),
  };
}

function mapPrompt(r: Record<string, unknown>): PromptEntry {
  return {
    id: String(r.id),
    houseId: String(r.house_id),
    cycleDate: String(r.cycle_date),
    promptText: String(r.prompt_text),
    answers: (r.answers as PromptEntriesAnswers) ?? {},
  };
}

function mapHouseItem(r: Record<string, unknown>): HouseItem {
  return {
    id: String(r.id),
    houseId: String(r.house_id),
    itemKey: String(r.item_key),
    unlockedAt: asDate(r.unlocked_at),
    isEquipped: Boolean(r.is_equipped),
    placedRoom: (r.placed_room as RoomId | null) ?? null,
    placedSlot: (r.placed_slot as string | null) ?? null,
  };
}

function mapMilestone(r: Record<string, unknown>): HouseMilestone {
  return {
    id: String(r.id),
    houseId: String(r.house_id),
    milestoneKey: String(r.milestone_key),
    unlockedAt: asDate(r.unlocked_at),
    seenByMemberIds: Array.isArray(r.seen_by_member_ids) ? (r.seen_by_member_ids as string[]) : [],
  };
}

function mapTreat(r: Record<string, unknown>): PantryTreat {
  return {
    id: String(r.id),
    houseId: String(r.house_id),
    treatType: r.treat_type as TreatType,
    earnedBySlug: (r.earned_by_slug as PartnerSlug | null) ?? null,
    savedForSlug: (r.saved_for_slug as PartnerSlug | null) ?? null,
    note: (r.note as string | null) ?? null,
    usedAt: asNullableDate(r.used_at),
    fedToPetId: (r.fed_to_pet_id as string | null) ?? null,
    createdAt: asDate(r.created_at),
  };
}

function mapGift(r: Record<string, unknown>): HiddenGift {
  return {
    id: String(r.id),
    houseId: String(r.house_id),
    room: r.room as RoomId,
    hotspotKey: String(r.hotspot_key),
    fromSlug: r.from_slug as PartnerSlug,
    kind: r.kind as GiftKind,
    note: (r.note as string | null) ?? null,
    photoKey: (r.photo_key as string | null) ?? null,
    treatType: (r.treat_type as TreatType | null) ?? null,
    foundAt: asNullableDate(r.found_at),
    foundBySlug: (r.found_by_slug as PartnerSlug | null) ?? null,
    createdAt: asDate(r.created_at),
  };
}

function mapChapter(r: Record<string, unknown>): ChapterRow {
  return {
    id: String(r.id),
    houseId: String(r.house_id),
    chapterType: r.chapter_type as HouseChapterType,
    title: String(r.title),
    startDate: asDate(r.start_date),
    endDate: asNullableDate(r.end_date),
    completedAt: asDate(r.completed_at),
    summaryJson: r.summary_json as ChapterSummaryRecord,
    createdAt: asDate(r.created_at),
  };
}

/**
 * Fetches every table slice needed to build RoomStateResponse in ONE single
 * PostgreSQL CTE round-trip. Returns null if the member or house doesn't exist.
 */
export async function loadHouseSnapshotSingleQuery(
  db: Database,
  memberId: string,
  now: Date,
): Promise<HouseSnapshotData | null> {
  const nowIso = now.toISOString();
  const result = await db.execute(sql`
    WITH me AS (
      SELECT
        id,
        house_id,
        slug,
        name,
        city_label,
        timezone,
        avatar_key,
        awake_status,
        last_seen_at,
        created_at,
        (((${nowIso}::timestamptz AT TIME ZONE timezone) - interval '4 hours')::date) AS cdate
      FROM house_members
      WHERE id = ${memberId}::uuid
      LIMIT 1
    ),
    ctx AS (
      SELECT
        me.id AS member_id,
        me.house_id,
        to_char(me.cdate, 'YYYY-MM-DD') AS cycle_date,
        to_char(date_trunc('week', me.cdate::timestamp)::date, 'YYYY-MM-DD') AS week_cycle_date
      FROM me
    )
    SELECT jsonb_build_object(
      'cycle_date', ctx.cycle_date,
      'house', (
        SELECT to_jsonb(h)
        FROM houses h
        WHERE h.id = ctx.house_id
        LIMIT 1
      ),
      'members', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', hm.id,
          'house_id', hm.house_id,
          'slug', hm.slug,
          'name', hm.name,
          'city_label', hm.city_label,
          'timezone', hm.timezone,
          'avatar_key', hm.avatar_key,
          'awake_status', hm.awake_status,
          'last_seen_at', hm.last_seen_at,
          'created_at', hm.created_at
        ))
        FROM house_members hm
        WHERE hm.house_id = ctx.house_id
      ), '[]'::jsonb),
      'pets', COALESCE((
        SELECT jsonb_agg(to_jsonb(p) ORDER BY p.is_starter DESC, p.adopted_at ASC)
        FROM pets p
        WHERE p.house_id = ctx.house_id
      ), '[]'::jsonb),
      'fed_cycles', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('partner_id', fc.partner_id, 'local_cycle_date', fc.local_cycle_date) ORDER BY fc.local_cycle_date DESC)
        FROM (
          SELECT a.partner_id, to_char(a.local_cycle_date, 'YYYY-MM-DD') AS local_cycle_date
          FROM activities a
          WHERE a.house_id = ctx.house_id
            AND a.type IN ('checkin', 'photo', 'prompt', 'moment')
            AND a.author_name IS NULL
          GROUP BY a.partner_id, a.local_cycle_date
          ORDER BY a.local_cycle_date DESC
          LIMIT 400
        ) fc
      ), '[]'::jsonb),
      'quests', COALESCE((
        SELECT jsonb_agg(to_jsonb(q))
        FROM quests q
        WHERE q.house_id = ctx.house_id
          AND (
            (q.scope = 'daily' AND q.cycle_date = ctx.cycle_date::date)
            OR (q.scope = 'weekly' AND q.cycle_date = ctx.week_cycle_date::date)
          )
      ), '[]'::jsonb),
      'prompt', (
        SELECT to_jsonb(pe)
        FROM prompt_entries pe
        WHERE pe.house_id = ctx.house_id
          AND pe.cycle_date = ctx.cycle_date::date
        LIMIT 1
      ),
      'house_items', COALESCE((
        SELECT jsonb_agg(to_jsonb(hi))
        FROM house_items hi
        WHERE hi.house_id = ctx.house_id
      ), '[]'::jsonb),
      'house_milestones', COALESCE((
        SELECT jsonb_agg(to_jsonb(hm2))
        FROM house_milestones hm2
        WHERE hm2.house_id = ctx.house_id
      ), '[]'::jsonb),
      'recent_activities', COALESCE((
        SELECT jsonb_agg(row_data ORDER BY created_at DESC)
        FROM (
          SELECT
            a.created_at,
            jsonb_build_object(
              'id', a.id,
              'house_id', a.house_id,
              'partner_id', a.partner_id,
              'author_name', a.author_name,
              'local_cycle_date', to_char(a.local_cycle_date, 'YYYY-MM-DD'),
              'type', a.type,
              'mood', a.mood,
              'note', a.note,
              'photo_key', a.photo_key,
              'exp_earned', a.exp_earned,
              'stars_earned', a.stars_earned,
              'created_at', a.created_at,
              'partner_slug', m.slug,
              'partner_name', m.name
            ) AS row_data
          FROM activities a
          INNER JOIN house_members m ON a.partner_id = m.id
          WHERE a.house_id = ctx.house_id
            AND a.type <> 'pet'
          ORDER BY a.created_at DESC
          LIMIT 30
        ) ra
      ), '[]'::jsonb),
      'note_rows', COALESCE((
        SELECT jsonb_agg(row_data ORDER BY created_at DESC)
        FROM (
          SELECT
            a.created_at,
            jsonb_build_object(
              'partner_slug', m.slug,
              'partner_name', m.name,
              'author_name', a.author_name,
              'note', a.note,
              'mood', a.mood,
              'created_at', a.created_at
            ) AS row_data
          FROM activities a
          INNER JOIN house_members m ON a.partner_id = m.id
          WHERE a.house_id = ctx.house_id
            AND a.type IN ('checkin', 'photo', 'moment', 'gift')
            AND a.note IS NOT NULL
            AND length(trim(a.note)) > 0
            AND a.author_name IS NULL
          ORDER BY a.created_at DESC
          LIMIT 20
        ) nr
      ), '[]'::jsonb),
      'pantry_treats', COALESCE((
        SELECT jsonb_agg(to_jsonb(pt) ORDER BY pt.created_at DESC)
        FROM pantry_treats pt
        WHERE pt.house_id = ctx.house_id
          AND pt.used_at IS NULL
      ), '[]'::jsonb),
      'unfound_gifts', COALESCE((
        SELECT jsonb_agg(to_jsonb(hg) ORDER BY hg.created_at DESC)
        FROM hidden_gifts hg
        WHERE hg.house_id = ctx.house_id
          AND hg.found_at IS NULL
      ), '[]'::jsonb),
      'found_gifts', COALESCE((
        SELECT jsonb_agg(row_data ORDER BY found_at DESC, created_at DESC)
        FROM (
          SELECT hg.found_at, hg.created_at, to_jsonb(hg) AS row_data
          FROM hidden_gifts hg
          WHERE hg.house_id = ctx.house_id
            AND hg.found_at IS NOT NULL
          ORDER BY hg.found_at DESC, hg.created_at DESC
          LIMIT 20
        ) fg
      ), '[]'::jsonb),
      'chapters', COALESCE((
        SELECT jsonb_agg(to_jsonb(c) ORDER BY c.completed_at DESC)
        FROM chapters c
        WHERE c.house_id = ctx.house_id
      ), '[]'::jsonb),
      'flashback_photos', COALESCE((
        SELECT jsonb_agg(row_data ORDER BY created_at DESC)
        FROM (
          SELECT
            a.created_at,
            jsonb_build_object(
              'id', a.id,
              'local_cycle_date', to_char(a.local_cycle_date, 'YYYY-MM-DD'),
              'note', a.note,
              'photo_key', a.photo_key,
              'author_name', a.author_name,
              'created_at', a.created_at,
              'partner_name', m.name
            ) AS row_data
          FROM activities a
          INNER JOIN house_members m ON a.partner_id = m.id
          WHERE a.house_id = ctx.house_id
            AND a.photo_key IS NOT NULL
          ORDER BY a.created_at DESC
          LIMIT 40
        ) fp
      ), '[]'::jsonb),
      'flashback_prompts', COALESCE((
        SELECT jsonb_agg(row_data ORDER BY cycle_date DESC)
        FROM (
          SELECT pe.cycle_date, to_jsonb(pe) AS row_data
          FROM prompt_entries pe
          WHERE pe.house_id = ctx.house_id
            AND pe.cycle_date < ctx.cycle_date::date
          ORDER BY pe.cycle_date DESC
          LIMIT 40
        ) fpr
      ), '[]'::jsonb)
    ) AS payload
    FROM ctx
  `);

  const row = result.rows[0] as { payload?: RawSqlPayload } | undefined;
  const payload = row?.payload;
  if (!payload || !payload.house) return null;

  const members = (payload.members ?? []).map(mapMember);
  const current = members.find((m) => m.id === memberId);
  const you = members.find((m) => m.slug === "you");
  const partner = members.find((m) => m.slug === "partner") ?? null;
  if (!current || !you) return null;

  const youCycles: CycleDate[] = [];
  const partnerCycles: CycleDate[] = [];
  for (const fc of payload.fed_cycles ?? []) {
    if (fc.partner_id === you.id) youCycles.push(fc.local_cycle_date);
    else if (partner && fc.partner_id === partner.id) partnerCycles.push(fc.local_cycle_date);
  }

  return {
    current,
    you,
    partner,
    house: mapHouse(payload.house),
    cycleDate: payload.cycle_date,
    housePets: (payload.pets ?? []).map(mapPet),
    fedCycles: { youCycles, partnerCycles },
    questRows: (payload.quests ?? []).map(mapQuest),
    promptRow: payload.prompt ? mapPrompt(payload.prompt) : null,
    ownedItemRows: (payload.house_items ?? []).map(mapHouseItem),
    unlockedMilestoneRows: (payload.house_milestones ?? []).map(mapMilestone),
    recentRows: (payload.recent_activities ?? []).map((r) => ({
      id: String(r.id),
      houseId: String(r.house_id),
      partnerId: String(r.partner_id),
      authorName: (r.author_name as string | null) ?? null,
      localCycleDate: String(r.local_cycle_date),
      type: r.type as StoredActivityType,
      mood: (r.mood as string | null) ?? null,
      note: (r.note as string | null) ?? null,
      photoKey: (r.photo_key as string | null) ?? null,
      expEarned: Number(r.exp_earned),
      starsEarned: Number(r.stars_earned),
      createdAt: asDate(r.created_at),
      partnerSlug: r.partner_slug as PartnerSlug,
      partnerName: String(r.partner_name),
    })),
    noteRows: (payload.note_rows ?? []).map((r) => ({
      partnerSlug: r.partner_slug as PartnerSlug,
      partnerName: String(r.partner_name),
      authorName: (r.author_name as string | null) ?? null,
      note: (r.note as string | null) ?? null,
      mood: (r.mood as string | null) ?? null,
      createdAt: asDate(r.created_at),
    })),
    treatRows: (payload.pantry_treats ?? []).map(mapTreat),
    unfoundGiftRows: (payload.unfound_gifts ?? []).map(mapGift),
    foundGiftRows: (payload.found_gifts ?? []).map(mapGift),
    chapterRows: (payload.chapters ?? []).map(mapChapter),
    flashbackPhotos: (payload.flashback_photos ?? []).map((r) => ({
      id: String(r.id),
      localCycleDate: String(r.local_cycle_date),
      note: (r.note as string | null) ?? null,
      photoKey: (r.photo_key as string | null) ?? null,
      authorName: (r.author_name as string | null) ?? null,
      createdAt: asDate(r.created_at),
      partnerName: String(r.partner_name),
    })),
    flashbackPrompts: (payload.flashback_prompts ?? []).map(mapPrompt),
  };
}

/** Single-query sync metadata loader (replaces 2 separate queries on cache miss). */
export async function loadSyncMetaSingleQuery(
  db: Database,
  houseId: string,
): Promise<{ revision: number; youTimezone: string; partnerTimezone: string | null } | null> {
  const result = await db.execute(sql`
    SELECT
      h.revision,
      max(CASE WHEN hm.slug = 'you' THEN hm.timezone END) AS you_tz,
      max(CASE WHEN hm.slug = 'partner' THEN hm.timezone END) AS partner_tz
    FROM houses h
    LEFT JOIN house_members hm ON hm.house_id = h.id
    WHERE h.id = ${houseId}::uuid
    GROUP BY h.id, h.revision
    LIMIT 1
  `);
  const row = result.rows[0] as
    | { revision?: number; you_tz?: string | null; partner_tz?: string | null }
    | undefined;
  if (!row || typeof row.revision !== "number" || !row.you_tz) return null;
  return {
    revision: row.revision,
    youTimezone: row.you_tz,
    partnerTimezone: row.partner_tz ?? null,
  };
}
