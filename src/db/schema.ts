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
import type { RoomId } from "../lib/room-slots";
import type { AvatarKey } from "./catalog";

export const partnerSlugEnum = pgEnum("partner_slug", ["you", "partner"]);
export const awakeStatusEnum = pgEnum("awake_status", ["awake", "asleep"]);
export const petStageEnum = pgEnum("pet_stage", ["egg", "duckling", "young", "teen", "adult"]);
export const activityTypeEnum = pgEnum("activity_type", [
  "checkin",
  "photo",
  "prompt",
  "moment",
  "pet",
]);
export const questScopeEnum = pgEnum("quest_scope", ["daily", "weekly"]);
export const itemCategoryEnum = pgEnum("item_category", ["hat", "souvenir", "furniture", "prop"]);

export type PartnerSlug = (typeof partnerSlugEnum.enumValues)[number];

/** Browser PushSubscription#toJSON() shape, stored for Phase 2 web push. */
export interface StoredPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
}

export interface PromptAnswerRecord {
  text: string;
  answeredAt: string;
}

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const partners = pgTable("partners", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: partnerSlugEnum("slug").notNull().unique(),
  name: text("name").notNull(),
  cityLabel: text("city_label").notNull(),
  timezone: text("timezone").notNull(),
  /** Avatar sprite key; see AVATAR_ASSET_PATH in ./catalog. */
  avatarKey: text("avatar_key").$type<AvatarKey>().notNull().default("beanie"),
  awakeStatus: awakeStatusEnum("awake_status").notNull().default("asleep"),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  passcodeHash: text("passcode_hash").notNull(),
  pushSubscription: jsonb("push_subscription").$type<StoredPushSubscription | null>(),
  createdAt: createdAt(),
});

/** Single-row table (id = 1) holding the couple's shared progress. */
export const coupleState = pgTable(
  "couple_state",
  {
    id: integer("id").primaryKey().default(1),
    tripStartDate: timestamp("trip_start_date", { withTimezone: true }).notNull(),
    returnDate: timestamp("return_date", { withTimezone: true }).notNull(),
    petName: text("pet_name"),
    petLevel: integer("pet_level").notNull().default(0),
    petExp: integer("pet_exp").notNull().default(0),
    petStage: petStageEnum("pet_stage").notNull().default("egg"),
    eggWarmedBy: jsonb("egg_warmed_by").$type<string[]>().notNull().default([]),
    stageSeenBy: jsonb("stage_seen_by").$type<string[]>().notNull().default([]),
    currentStreak: integer("current_streak").notNull().default(0),
    longestStreak: integer("longest_streak").notNull().default(0),
    lastStreakCycle: date("last_streak_cycle", { mode: "string" }),
    freezeTokens: integer("freeze_tokens").notNull().default(0),
    starsBalance: integer("stars_balance").notNull().default(0),
    /** Floor the duck is on, shared by both partners. The egg always stays in "living". */
    petRoom: text("pet_room").$type<RoomId>().notNull().default("living"),
    petRoomMovedBy: text("pet_room_moved_by").$type<PartnerSlug | null>(),
    petRoomMovedAt: timestamp("pet_room_moved_at", { withTimezone: true }),
    /** Single-use private invite for Partner 2. Cleared once they join. */
    inviteToken: text("invite_token").unique(),
    invitedPartnerName: text("invited_partner_name"),
    invitedPartnerCity: text("invited_partner_city"),
    inviteUsedAt: timestamp("invite_used_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check("couple_state_singleton", sql`${t.id} = 1`),
    check("couple_state_freeze_tokens_range", sql`${t.freezeTokens} between 0 and 2`),
    check("couple_state_stars_nonnegative", sql`${t.starsBalance} >= 0`),
  ],
);

export const activities = pgTable(
  "activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id, { onDelete: "cascade" }),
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
    index("activities_partner_cycle_idx").on(t.partnerId, t.localCycleDate),
    index("activities_cycle_idx").on(t.localCycleDate),
    index("activities_created_idx").on(t.createdAt),
  ],
);

export const quests = pgTable(
  "quests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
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
  (t) => [uniqueIndex("quests_scope_cycle_key_uq").on(t.scope, t.cycleDate, t.questKey)],
);

export const promptEntries = pgTable("prompt_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  cycleDate: date("cycle_date", { mode: "string" }).notNull().unique(),
  promptText: text("prompt_text").notNull(),
  answers: jsonb("answers")
    .$type<Partial<Record<PartnerSlug, PromptAnswerRecord>>>()
    .notNull()
    .default({}),
});

export const roomItems = pgTable("room_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  itemKey: text("item_key").notNull().unique(),
  name: text("name").notNull(),
  category: itemCategoryEnum("category").notNull(),
  slot: text("slot"),
  price: integer("price").notNull().default(0),
  assetPath: text("asset_path").notNull(),
  unlockedAt: timestamp("unlocked_at", { withTimezone: true }),
  isEquipped: boolean("is_equipped").notNull().default(false),
  /** Room the item is placed in; null while it sits in the inventory. */
  placedRoom: text("placed_room").$type<RoomId | null>(),
  /** Slot id within `placedRoom`; see ROOM_SLOTS in @/lib/room-slots. */
  placedSlot: text("placed_slot"),
});

export const milestones = pgTable("milestones", {
  id: uuid("id").primaryKey().defaultRandom(),
  milestoneKey: text("milestone_key").notNull().unique(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  unlockedAt: timestamp("unlocked_at", { withTimezone: true }),
  seenByPartnerIds: jsonb("seen_by_partner_ids").$type<string[]>().notNull().default([]),
});

export type Partner = typeof partners.$inferSelect;
export type NewPartner = typeof partners.$inferInsert;
export type CoupleState = typeof coupleState.$inferSelect;
export type Activity = typeof activities.$inferSelect;
export type NewActivity = typeof activities.$inferInsert;
export type Quest = typeof quests.$inferSelect;
export type PromptEntry = typeof promptEntries.$inferSelect;
export type RoomItem = typeof roomItems.$inferSelect;
export type Milestone = typeof milestones.$inferSelect;
