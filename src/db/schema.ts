import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { PetSpecies, PetTemperament, TreatType } from "../lib/pets";
import type { RoomId } from "../lib/room-slots";
import type { AvatarKey } from "./catalog";

export const partnerSlugEnum = pgEnum("partner_slug", ["you", "partner"]);
export const awakeStatusEnum = pgEnum("awake_status", ["awake", "asleep"]);
export const relationshipTypeEnum = pgEnum("relationship_type", [
  "couple",
  "friends",
  "family",
  "roommates",
]);
export const chapterTypeEnum = pgEnum("chapter_type", [
  "countdown",
  "open_ended",
  "living_together",
  "next_trip",
]);
export const petSpeciesEnum = pgEnum("pet_species", [
  "duck",
  "cat",
  "bunny",
  "frog",
  "corgi",
]);
export const petTemperamentEnum = pgEnum("pet_temperament", ["bold", "shy", "sleepy"]);
export const petStageEnum = pgEnum("pet_stage", [
  "egg",
  "duckling",
  "young",
  "teen",
  "adult",
  "baby",
  "grown",
]);
export const activityTypeEnum = pgEnum("activity_type", [
  "checkin",
  "photo",
  "prompt",
  "moment",
  "pet",
  "treat",
  "feast",
  "gift",
]);
export const questScopeEnum = pgEnum("quest_scope", ["daily", "weekly"]);
export const treatTypeEnum = pgEnum("treat_type", [
  "kibble",
  "warm_treat",
  "sweet_berry",
  "cake_slice",
  "warm_milk",
  "dumpling",
  "biscuit",
]);
export const giftKindEnum = pgEnum("gift_kind", ["note", "photo", "treat"]);

export type PartnerSlug = (typeof partnerSlugEnum.enumValues)[number];
export type HouseRelationshipType = (typeof relationshipTypeEnum.enumValues)[number];
export type HouseChapterType = (typeof chapterTypeEnum.enumValues)[number];
export type StoredPetStage = (typeof petStageEnum.enumValues)[number];
export type StoredActivityType = (typeof activityTypeEnum.enumValues)[number];
export type GiftKind = (typeof giftKindEnum.enumValues)[number];

/** Browser PushSubscription#toJSON() shape, stored for Web Push. */
export interface StoredPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
}

export interface PromptAnswerRecord {
  text: string;
  answeredAt: string;
}

export interface FormerPromptAnswerRecord {
  authorName: string;
  text: string;
  answeredAt: string;
}

export interface PromptEntriesAnswers {
  you?: PromptAnswerRecord;
  partner?: PromptAnswerRecord;
  formerAnswers?: FormerPromptAnswerRecord[];
}

/** Secret-pick -> partner-names basket waiting in the homestead. */
export interface PendingAdoptionRecord {
  thresholdIndex: number;
  pickedByMemberId: string;
  species: PetSpecies;
  coat: string;
  temperament: PetTemperament;
  pickedAt: string;
}

export interface VinylSongRecord {
  title: string;
  artist: string;
  url: string;
  setBySlug: PartnerSlug;
  setAt: string;
}

export interface FeastTrayRecord {
  treatA: TreatType;
  placedByMemberId: string;
  placedBySlug: PartnerSlug;
  placedAt: string;
  treatB?: TreatType;
  completedByMemberId?: string;
  completedBySlug?: PartnerSlug;
  completedRecipe?: string;
  completedRecipeName?: string;
  completedAt?: string;
  seenByMemberIds?: string[];
}

export interface ChapterSummaryRecord {
  fullBowls: number;
  streak: number;
  longestStreak: number;
  petNames: string[];
  photoCount: number;
  trophyKey: string | null;
}

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const houses = pgTable(
  "houses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    houseName: text("house_name").notNull().default("Cozy Homestead"),
    relationshipType: relationshipTypeEnum("relationship_type").notNull().default("couple"),
    chapterType: chapterTypeEnum("chapter_type").notNull().default("countdown"),
    chapterTitle: text("chapter_title").notNull().default("Our Chapter"),
    chapterStartDate: timestamp("chapter_start_date", { withTimezone: true }).notNull(),
    chapterEndDate: timestamp("chapter_end_date", { withTimezone: true }),
    currentStreak: integer("current_streak").notNull().default(0),
    longestStreak: integer("longest_streak").notNull().default(0),
    lastStreakCycle: date("last_streak_cycle", { mode: "string" }),
    lifetimeFullBowls: integer("lifetime_full_bowls").notNull().default(0),
    freezeTokens: integer("freeze_tokens").notNull().default(0),
    starsBalance: integer("stars_balance").notNull().default(0),
    /** Incremented on every house mutation for cheap `?sinceRev=` polling. */
    revision: integer("revision").notNull().default(1),
    soloStarted: boolean("solo_started").notNull().default(false),
    housewarmingUnlocked: boolean("housewarming_unlocked").notNull().default(false),
    pendingAdoption: jsonb("pending_adoption").$type<PendingAdoptionRecord | null>(),
    vinylSong: jsonb("vinyl_song").$type<VinylSongRecord | null>(),
    feastTray: jsonb("feast_tray").$type<FeastTrayRecord | null>(),
    /** Single-use private invite for Partner 2. Cleared once they join. */
    inviteToken: text("invite_token").unique(),
    invitedPartnerName: text("invited_partner_name"),
    invitedPartnerCity: text("invited_partner_city"),
    inviteUsedAt: timestamp("invite_used_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check("houses_freeze_tokens_range", sql`${t.freezeTokens} between 0 and 2`),
    check("houses_stars_nonnegative", sql`${t.starsBalance} >= 0`),
    check("houses_lifetime_bowls_nonnegative", sql`${t.lifetimeFullBowls} >= 0`),
  ],
);

export const houseMembers = pgTable(
  "house_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    houseId: uuid("house_id")
      .notNull()
      .references(() => houses.id, { onDelete: "cascade" }),
    slug: partnerSlugEnum("slug").notNull(),
    name: text("name").notNull(),
    cityLabel: text("city_label").notNull(),
    timezone: text("timezone").notNull(),
    /** Avatar sprite key; see AVATAR_ASSET_PATH in ./catalog. Duplicates allowed. */
    avatarKey: text("avatar_key").$type<AvatarKey>().notNull().default("beanie"),
    awakeStatus: awakeStatusEnum("awake_status").notNull().default("asleep"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    passcodeHash: text("passcode_hash").notNull(),
    pushSubscription: jsonb("push_subscription").$type<StoredPushSubscription | null>(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("house_members_house_slug_uq").on(t.houseId, t.slug),
    index("house_members_house_idx").on(t.houseId),
  ],
);

/** Alias for readability in places referring to house members as partners. */
export const partners = houseMembers;

export const pets = pgTable(
  "pets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    houseId: uuid("house_id")
      .notNull()
      .references(() => houses.id, { onDelete: "cascade" }),
    species: petSpeciesEnum("species").notNull(),
    coat: text("coat").notNull(),
    temperament: petTemperamentEnum("temperament").notNull().default("bold"),
    name: text("name"),
    stage: petStageEnum("stage").notNull().default("egg"),
    level: integer("level").notNull().default(0),
    exp: integer("exp").notNull().default(0),
    room: text("room").$type<RoomId>().notNull().default("living"),
    movedBy: text("moved_by").$type<PartnerSlug | null>(),
    movedAt: timestamp("moved_at", { withTimezone: true }),
    isStarter: boolean("is_starter").notNull().default(false),
    eggWarmedBy: jsonb("egg_warmed_by").$type<string[]>().notNull().default([]),
    stageSeenBy: jsonb("stage_seen_by").$type<string[]>().notNull().default([]),
    equippedHeadKey: text("equipped_head_key"),
    equippedNeckKey: text("equipped_neck_key"),
    fullBowlsWithPet: integer("full_bowls_with_pet").notNull().default(0),
    pickedBySlug: text("picked_by_slug").$type<PartnerSlug | null>(),
    namedBySlug: text("named_by_slug").$type<PartnerSlug | null>(),
    favoriteTreatDiscoveredBy: text("favorite_treat_discovered_by"),
    adoptedAt: timestamp("adopted_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("pets_house_species_uq").on(t.houseId, t.species),
    index("pets_house_idx").on(t.houseId),
  ],
);

export const activities = pgTable(
  "activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    houseId: uuid("house_id")
      .notNull()
      .references(() => houses.id, { onDelete: "cascade" }),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => houseMembers.id, { onDelete: "cascade" }),
    /** Preserves the original author's name if they leave the house. */
    authorName: text("author_name"),
    localCycleDate: date("local_cycle_date", { mode: "string" }).notNull(),
    type: activityTypeEnum("type").notNull(),
    mood: text("mood"),
    note: text("note"),
    photoKey: text("photo_key"),
    expEarned: integer("exp_earned").notNull().default(0),
    starsEarned: integer("stars_earned").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index("activities_house_partner_cycle_idx").on(t.houseId, t.partnerId, t.localCycleDate),
    index("activities_house_created_idx").on(t.houseId, t.createdAt),
    index("activities_house_photo_key_idx").on(t.houseId, t.photoKey),
  ],
);

export const quests = pgTable(
  "quests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    houseId: uuid("house_id")
      .notNull()
      .references(() => houses.id, { onDelete: "cascade" }),
    cycleDate: date("cycle_date", { mode: "string" }).notNull(),
    scope: questScopeEnum("scope").notNull(),
    questKey: text("quest_key").notNull(),
    title: text("title").notNull(),
    target: integer("target").notNull(),
    progress: integer("progress").notNull().default(0),
    expReward: integer("exp_reward").notNull().default(0),
    starsReward: integer("stars_reward").notNull().default(0),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("quests_house_scope_cycle_key_uq").on(t.houseId, t.scope, t.cycleDate, t.questKey)],
);

export const promptEntries = pgTable(
  "prompt_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    houseId: uuid("house_id")
      .notNull()
      .references(() => houses.id, { onDelete: "cascade" }),
    cycleDate: date("cycle_date", { mode: "string" }).notNull(),
    promptText: text("prompt_text").notNull(),
    answers: jsonb("answers")
      .$type<PromptEntriesAnswers>()
      .notNull()
      .default({}),
  },
  (t) => [uniqueIndex("prompt_entries_house_cycle_uq").on(t.houseId, t.cycleDate)],
);

export const houseItems = pgTable(
  "house_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    houseId: uuid("house_id")
      .notNull()
      .references(() => houses.id, { onDelete: "cascade" }),
    itemKey: text("item_key").notNull(),
    unlockedAt: timestamp("unlocked_at", { withTimezone: true }).notNull().defaultNow(),
    isEquipped: boolean("is_equipped").notNull().default(false),
    /** Room the item is placed in; null while it sits in the inventory. */
    placedRoom: text("placed_room").$type<RoomId | null>(),
    /** Slot id within `placedRoom`; see ROOM_SLOTS in @/lib/room-slots. */
    placedSlot: text("placed_slot"),
  },
  (t) => [uniqueIndex("house_items_house_item_uq").on(t.houseId, t.itemKey)],
);

export const houseMilestones = pgTable(
  "house_milestones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    houseId: uuid("house_id")
      .notNull()
      .references(() => houses.id, { onDelete: "cascade" }),
    milestoneKey: text("milestone_key").notNull(),
    unlockedAt: timestamp("unlocked_at", { withTimezone: true }).notNull().defaultNow(),
    seenByMemberIds: jsonb("seen_by_member_ids").$type<string[]>().notNull().default([]),
  },
  (t) => [uniqueIndex("house_milestones_house_milestone_uq").on(t.houseId, t.milestoneKey)],
);

export const pantryTreats = pgTable(
  "pantry_treats",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    houseId: uuid("house_id")
      .notNull()
      .references(() => houses.id, { onDelete: "cascade" }),
    treatType: treatTypeEnum("treat_type").notNull(),
    earnedBySlug: text("earned_by_slug").$type<PartnerSlug | null>(),
    savedForSlug: text("saved_for_slug").$type<PartnerSlug | null>(),
    note: text("note"),
    usedAt: timestamp("used_at", { withTimezone: true }),
    fedToPetId: uuid("fed_to_pet_id").references(() => pets.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("pantry_treats_house_used_idx").on(t.houseId, t.usedAt)],
);

export const hiddenGifts = pgTable(
  "hidden_gifts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    houseId: uuid("house_id")
      .notNull()
      .references(() => houses.id, { onDelete: "cascade" }),
    room: text("room").$type<RoomId>().notNull(),
    hotspotKey: text("hotspot_key").notNull(),
    fromSlug: text("from_slug").$type<PartnerSlug>().notNull(),
    kind: giftKindEnum("kind").notNull(),
    note: text("note"),
    photoKey: text("photo_key"),
    treatType: treatTypeEnum("treat_type"),
    foundAt: timestamp("found_at", { withTimezone: true }),
    foundBySlug: text("found_by_slug").$type<PartnerSlug | null>(),
    createdAt: createdAt(),
  },
  (t) => [
    index("hidden_gifts_house_found_idx").on(t.houseId, t.foundAt),
    index("hidden_gifts_house_photo_idx").on(t.houseId, t.photoKey),
  ],
);

export const chapters = pgTable(
  "chapters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    houseId: uuid("house_id")
      .notNull()
      .references(() => houses.id, { onDelete: "cascade" }),
    chapterType: chapterTypeEnum("chapter_type").notNull(),
    title: text("title").notNull(),
    startDate: timestamp("start_date", { withTimezone: true }).notNull(),
    endDate: timestamp("end_date", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }).notNull().defaultNow(),
    summaryJson: jsonb("summary_json").$type<ChapterSummaryRecord>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("chapters_house_created_idx").on(t.houseId, t.createdAt)],
);

export type House = typeof houses.$inferSelect;
export type NewHouse = typeof houses.$inferInsert;
export type HouseMember = typeof houseMembers.$inferSelect;
export type NewHouseMember = typeof houseMembers.$inferInsert;
export type Partner = HouseMember;
export type NewPartner = NewHouseMember;
export type PetRow = typeof pets.$inferSelect;
export type NewPetRow = typeof pets.$inferInsert;
export type Activity = typeof activities.$inferSelect;
export type NewActivity = typeof activities.$inferInsert;
export type Quest = typeof quests.$inferSelect;
export type PromptEntry = typeof promptEntries.$inferSelect;
export type HouseItem = typeof houseItems.$inferSelect;
export type HouseMilestone = typeof houseMilestones.$inferSelect;
export type PantryTreat = typeof pantryTreats.$inferSelect;
export type HiddenGift = typeof hiddenGifts.$inferSelect;
export type ChapterRow = typeof chapters.$inferSelect;
