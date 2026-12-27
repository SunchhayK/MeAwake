/**
 * Lossless, transactional, idempotent database migration runner.
 *
 * Handles four database states cleanly:
 *  1. Fresh empty DB: runs versioned Drizzle migrations from `drizzle/`.
 *  2. Legacy 7-table DB (`couple_state`, `partners`, `room_items`, `milestones`,
 *     `activities`, `quests`, `prompt_entries`): migrates every existing row into
 *     the 11-table multi-tenant homestead schema inside a single transaction,
 *     verifies row-count integrity before dropping legacy tables, baselines
 *     Drizzle's migration journal, and applies any newer migrations.
 *  3. Schema-pushed 11-table DB (created via `db:push` without Drizzle history):
 *     baselines matching migrations in `drizzle.__drizzle_migrations` and runs
 *     any remaining migrations (e.g. `0001_preserve_departed_author`).
 *  4. Drizzle-managed DB: delegates directly to `drizzle-orm` `migrate()`.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { migrate as drizzleMigrate } from "drizzle-orm/node-postgres/migrator";
import { Pool, type PoolClient } from "pg";
import { ROOM_ITEM_CATALOG } from "@/db/catalog";
import { isRoomId } from "@/lib/room-slots";

/** Constant advisory lock key so concurrent deploys serialize cleanly. */
const MIGRATE_LOCK_KEY = 732849102;

const LEGACY_BASELINED_TAGS = new Set([
  "0000_initial_homestead",
  "0001_preserve_departed_author",
]);

export type DatabaseStateKind =
  | "fresh"
  | "legacy-empty"
  | "legacy-data"
  | "pushed-baselined"
  | "drizzle-managed";

export interface DatabaseStateProbe {
  hasHouses: boolean;
  hasCoupleState: boolean;
  hasPartners: boolean;
  hasActivities: boolean;
  hasActivitiesAuthorName: boolean;
  hasDrizzleMigrations: boolean;
  drizzleMigrationCount: number;
  coupleStateCount: number;
  partnersCount: number;
  activitiesCount: number;
  promptEntriesCount: number;
}

export interface LegacyEquippedHatRow {
  itemKey: string;
  slot: string | null;
}

export interface MigrateSafeOptions {
  connectionString?: string;
  pool?: Pool;
  migrationsFolder?: string;
}

export interface MigratedLegacyCounts {
  members: number;
  pets: number;
  activities: number;
  quests: number;
  promptEntries: number;
  items: number;
  milestones: number;
  lifetimeFullBowls: number;
  equippedHeadKey: string | null;
  equippedNeckKey: string | null;
}

export interface MigrateSafeResult {
  mode: "fresh" | "legacy-empty" | "legacy-migrated" | "pushed-baselined" | "drizzle-managed";
  houseId?: string;
  migratedCounts?: MigratedLegacyCounts;
  baselinedTags: string[];
}

export interface JournalMigrationEntry {
  tag: string;
  folderMillis: number;
  hash: string;
}

/** Reads `drizzle/meta/_journal.json` together with Drizzle's exact SHA-256 hashes. */
export function readDrizzleJournalEntries(migrationsFolder: string): JournalMigrationEntry[] {
  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
    entries: Array<{ tag: string; when: number }>;
  };
  const metas = readMigrationFiles({ migrationsFolder });
  if (journal.entries.length !== metas.length) {
    throw new Error(
      `Migration journal length (${journal.entries.length}) did not match readMigrationFiles (${metas.length}).`,
    );
  }
  return journal.entries.map((entry, idx) => {
    const meta = metas[idx];
    if (!meta || meta.folderMillis !== entry.when) {
      throw new Error(`Migration metadata mismatch at index ${idx} (${entry.tag}).`);
    }
    return {
      tag: entry.tag,
      folderMillis: meta.folderMillis,
      hash: meta.hash,
    };
  });
}

/** Classifies a database snapshot before deciding which migration path to take. */
export function classifyDatabaseState(probe: DatabaseStateProbe): DatabaseStateKind {
  if (probe.hasHouses) {
    if (probe.hasCoupleState || probe.hasPartners) {
      throw new Error(
        "Database contains both new (`houses`) and legacy (`couple_state`/`partners`) tables. Inspect manually before migrating.",
      );
    }
    return probe.hasDrizzleMigrations && probe.drizzleMigrationCount > 0
      ? "drizzle-managed"
      : "pushed-baselined";
  }

  if (probe.hasCoupleState || probe.hasPartners) {
    const hasAnyLegacyRows =
      probe.coupleStateCount > 0 ||
      probe.partnersCount > 0 ||
      probe.activitiesCount > 0 ||
      probe.promptEntriesCount > 0;
    if (!hasAnyLegacyRows) {
      return "legacy-empty";
    }
    if (probe.coupleStateCount !== 1) {
      throw new Error(
        `Legacy database has ${probe.coupleStateCount} couple_state rows (expected 1) with ${probe.partnersCount} partners. Refusing to migrate automatically.`,
      );
    }
    return "legacy-data";
  }

  return "fresh";
}

/** Picks the starter duck's equipped head and neck keys from legacy equipped hat rows. */
export function selectEquippedHats(rows: readonly LegacyEquippedHatRow[]): {
  equippedHeadKey: string | null;
  equippedNeckKey: string | null;
} {
  let equippedHeadKey: string | null = null;
  let equippedNeckKey: string | null = null;
  for (const row of rows) {
    if (row.slot === "neck") {
      if (!equippedNeckKey) equippedNeckKey = row.itemKey;
    } else if (!equippedHeadKey) {
      equippedHeadKey = row.itemKey;
    }
  }
  return { equippedHeadKey, equippedNeckKey };
}

async function probeDatabaseState(client: PoolClient): Promise<DatabaseStateProbe> {
  const tableRes = await client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
  );
  const publicTables = new Set(tableRes.rows.map((r) => r.table_name));
  const hasHouses = publicTables.has("houses");
  const hasCoupleState = publicTables.has("couple_state");
  const hasPartners = publicTables.has("partners");
  const hasActivities = publicTables.has("activities");

  let hasActivitiesAuthorName = false;
  if (hasActivities) {
    const colRes = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'activities' AND column_name = 'author_name'
       ) AS exists`,
    );
    hasActivitiesAuthorName = Boolean(colRes.rows[0]?.exists);
  }

  const migTableRes = await client.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'drizzle' AND table_name = '__drizzle_migrations'
     ) AS exists`,
  );
  const hasDrizzleMigrations = Boolean(migTableRes.rows[0]?.exists);
  let drizzleMigrationCount = 0;
  if (hasDrizzleMigrations) {
    const cntRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM "drizzle"."__drizzle_migrations"`,
    );
    drizzleMigrationCount = cntRes.rows[0]?.cnt ?? 0;
  }

  const countTable = async (name: string): Promise<number> => {
    if (!publicTables.has(name)) return 0;
    const res = await client.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM "public"."${name}"`);
    return res.rows[0]?.cnt ?? 0;
  };

  const coupleStateCount = await countTable("couple_state");
  const partnersCount = await countTable("partners");
  const activitiesCount = await countTable("activities");
  const promptEntriesCount = await countTable("prompt_entries");

  return {
    hasHouses,
    hasCoupleState,
    hasPartners,
    hasActivities,
    hasActivitiesAuthorName,
    hasDrizzleMigrations,
    drizzleMigrationCount,
    coupleStateCount,
    partnersCount,
    activitiesCount,
    promptEntriesCount,
  };
}

async function baselineDrizzleMigrations(
  client: PoolClient,
  entries: readonly JournalMigrationEntry[],
): Promise<string[]> {
  await client.query(`CREATE SCHEMA IF NOT EXISTS "drizzle"`);
  await client.query(`
    CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at bigint
    )
  `);

  const existingRes = await client.query<{ hash: string; created_at: string }>(
    `SELECT hash, created_at FROM "drizzle"."__drizzle_migrations"`,
  );
  const existingHashes = new Set(existingRes.rows.map((r) => r.hash));

  const inserted: string[] = [];
  for (const entry of entries) {
    if (existingHashes.has(entry.hash)) continue;
    await client.query(
      `INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at") VALUES ($1, $2)`,
      [entry.hash, entry.folderMillis],
    );
    inserted.push(entry.tag);
  }
  return inserted;
}

async function extendLegacyEnums(client: PoolClient): Promise<void> {
  // Adding enum values outside the data migration transaction works on all
  // PostgreSQL versions and stays harmless if the transaction rolls back.
  for (const val of ["treat", "feast", "gift"]) {
    await client.query(`ALTER TYPE "public"."activity_type" ADD VALUE IF NOT EXISTS '${val}'`);
  }
  for (const val of ["baby", "grown"]) {
    await client.query(`ALTER TYPE "public"."pet_stage" ADD VALUE IF NOT EXISTS '${val}'`);
  }
}

async function createNewEnumsInTx(client: PoolClient): Promise<void> {
  const statements = [
    `DO $$ BEGIN CREATE TYPE "public"."chapter_type" AS ENUM('countdown', 'open_ended', 'living_together', 'next_trip'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
    `DO $$ BEGIN CREATE TYPE "public"."gift_kind" AS ENUM('note', 'photo', 'treat'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
    `DO $$ BEGIN CREATE TYPE "public"."pet_species" AS ENUM('duck', 'cat', 'bunny', 'frog', 'corgi'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
    `DO $$ BEGIN CREATE TYPE "public"."pet_temperament" AS ENUM('bold', 'shy', 'sleepy'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
    `DO $$ BEGIN CREATE TYPE "public"."relationship_type" AS ENUM('couple', 'friends', 'family', 'roommates'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
    `DO $$ BEGIN CREATE TYPE "public"."treat_type" AS ENUM('kibble', 'warm_treat', 'sweet_berry', 'cake_slice', 'warm_milk', 'dumpling', 'biscuit'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
  ];
  for (const stmt of statements) {
    await client.query(stmt);
  }
}

async function createNewTablesInTx(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE "houses" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "house_name" text DEFAULT 'Cozy Homestead' NOT NULL,
      "relationship_type" "relationship_type" DEFAULT 'couple' NOT NULL,
      "chapter_type" "chapter_type" DEFAULT 'countdown' NOT NULL,
      "chapter_title" text DEFAULT 'Our Chapter' NOT NULL,
      "chapter_start_date" timestamp with time zone NOT NULL,
      "chapter_end_date" timestamp with time zone,
      "current_streak" integer DEFAULT 0 NOT NULL,
      "longest_streak" integer DEFAULT 0 NOT NULL,
      "last_streak_cycle" date,
      "lifetime_full_bowls" integer DEFAULT 0 NOT NULL,
      "freeze_tokens" integer DEFAULT 0 NOT NULL,
      "stars_balance" integer DEFAULT 0 NOT NULL,
      "revision" integer DEFAULT 1 NOT NULL,
      "solo_started" boolean DEFAULT false NOT NULL,
      "housewarming_unlocked" boolean DEFAULT false NOT NULL,
      "pending_adoption" jsonb,
      "vinyl_song" jsonb,
      "feast_tray" jsonb,
      "invite_token" text,
      "invited_partner_name" text,
      "invited_partner_city" text,
      "invite_used_at" timestamp with time zone,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
      CONSTRAINT "houses_invite_token_unique" UNIQUE("invite_token"),
      CONSTRAINT "houses_freeze_tokens_range" CHECK ("houses"."freeze_tokens" between 0 and 2),
      CONSTRAINT "houses_stars_nonnegative" CHECK ("houses"."stars_balance" >= 0),
      CONSTRAINT "houses_lifetime_bowls_nonnegative" CHECK ("houses"."lifetime_full_bowls" >= 0)
    )
  `);

  await client.query(`
    CREATE TABLE "house_members" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "house_id" uuid NOT NULL,
      "slug" "partner_slug" NOT NULL,
      "name" text NOT NULL,
      "city_label" text NOT NULL,
      "timezone" text NOT NULL,
      "avatar_key" text DEFAULT 'beanie' NOT NULL,
      "awake_status" "awake_status" DEFAULT 'asleep' NOT NULL,
      "last_seen_at" timestamp with time zone,
      "passcode_hash" text NOT NULL,
      "push_subscription" jsonb,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )
  `);

  await client.query(`
    CREATE TABLE "pets" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "house_id" uuid NOT NULL,
      "species" "pet_species" NOT NULL,
      "coat" text NOT NULL,
      "temperament" "pet_temperament" DEFAULT 'bold' NOT NULL,
      "name" text,
      "stage" "pet_stage" DEFAULT 'egg' NOT NULL,
      "level" integer DEFAULT 0 NOT NULL,
      "exp" integer DEFAULT 0 NOT NULL,
      "room" text DEFAULT 'living' NOT NULL,
      "moved_by" text,
      "moved_at" timestamp with time zone,
      "is_starter" boolean DEFAULT false NOT NULL,
      "egg_warmed_by" jsonb DEFAULT '[]'::jsonb NOT NULL,
      "stage_seen_by" jsonb DEFAULT '[]'::jsonb NOT NULL,
      "equipped_head_key" text,
      "equipped_neck_key" text,
      "full_bowls_with_pet" integer DEFAULT 0 NOT NULL,
      "picked_by_slug" text,
      "named_by_slug" text,
      "favorite_treat_discovered_by" text,
      "adopted_at" timestamp with time zone DEFAULT now() NOT NULL,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )
  `);

  await client.query(`
    CREATE TABLE "house_items" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "house_id" uuid NOT NULL,
      "item_key" text NOT NULL,
      "unlocked_at" timestamp with time zone DEFAULT now() NOT NULL,
      "is_equipped" boolean DEFAULT false NOT NULL,
      "placed_room" text,
      "placed_slot" text
    )
  `);

  await client.query(`
    CREATE TABLE "house_milestones" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "house_id" uuid NOT NULL,
      "milestone_key" text NOT NULL,
      "unlocked_at" timestamp with time zone DEFAULT now() NOT NULL,
      "seen_by_member_ids" jsonb DEFAULT '[]'::jsonb NOT NULL
    )
  `);

  await client.query(`
    CREATE TABLE "pantry_treats" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "house_id" uuid NOT NULL,
      "treat_type" "treat_type" NOT NULL,
      "earned_by_slug" text,
      "saved_for_slug" text,
      "note" text,
      "used_at" timestamp with time zone,
      "fed_to_pet_id" uuid,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )
  `);

  await client.query(`
    CREATE TABLE "hidden_gifts" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "house_id" uuid NOT NULL,
      "room" text NOT NULL,
      "hotspot_key" text NOT NULL,
      "from_slug" text NOT NULL,
      "kind" "gift_kind" NOT NULL,
      "note" text,
      "photo_key" text,
      "treat_type" "treat_type",
      "found_at" timestamp with time zone,
      "found_by_slug" text,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )
  `);

  await client.query(`
    CREATE TABLE "chapters" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "house_id" uuid NOT NULL,
      "chapter_type" "chapter_type" NOT NULL,
      "title" text NOT NULL,
      "start_date" timestamp with time zone NOT NULL,
      "end_date" timestamp with time zone,
      "completed_at" timestamp with time zone DEFAULT now() NOT NULL,
      "summary_json" jsonb NOT NULL,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )
  `);

  // Foreign keys and indexes for the 8 new tables (matching 0000_initial_homestead.sql).
  const constraintsAndIndexes = [
    `ALTER TABLE "chapters" ADD CONSTRAINT "chapters_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "hidden_gifts" ADD CONSTRAINT "hidden_gifts_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "house_items" ADD CONSTRAINT "house_items_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "house_members" ADD CONSTRAINT "house_members_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "house_milestones" ADD CONSTRAINT "house_milestones_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "pantry_treats" ADD CONSTRAINT "pantry_treats_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action`,
    `ALTER TABLE "pantry_treats" ADD CONSTRAINT "pantry_treats_fed_to_pet_id_pets_id_fk" FOREIGN KEY ("fed_to_pet_id") REFERENCES "public"."pets"("id") ON DELETE set null ON UPDATE no action`,
    `ALTER TABLE "pets" ADD CONSTRAINT "pets_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action`,
    `CREATE INDEX "chapters_house_created_idx" ON "chapters" USING btree ("house_id","created_at")`,
    `CREATE INDEX "hidden_gifts_house_found_idx" ON "hidden_gifts" USING btree ("house_id","found_at")`,
    `CREATE INDEX "hidden_gifts_house_photo_idx" ON "hidden_gifts" USING btree ("house_id","photo_key")`,
    `CREATE UNIQUE INDEX "house_items_house_item_uq" ON "house_items" USING btree ("house_id","item_key")`,
    `CREATE UNIQUE INDEX "house_members_house_slug_uq" ON "house_members" USING btree ("house_id","slug")`,
    `CREATE INDEX "house_members_house_idx" ON "house_members" USING btree ("house_id")`,
    `CREATE UNIQUE INDEX "house_milestones_house_milestone_uq" ON "house_milestones" USING btree ("house_id","milestone_key")`,
    `CREATE INDEX "pantry_treats_house_used_idx" ON "pantry_treats" USING btree ("house_id","used_at")`,
    `CREATE UNIQUE INDEX "pets_house_species_uq" ON "pets" USING btree ("house_id","species")`,
    `CREATE INDEX "pets_house_idx" ON "pets" USING btree ("house_id")`,
  ];
  for (const stmt of constraintsAndIndexes) {
    await client.query(stmt);
  }
}

interface LegacyCoupleRow {
  trip_start_date: Date;
  return_date: Date;
  pet_name: string | null;
  pet_level: number;
  pet_exp: number;
  pet_stage: string;
  egg_warmed_by: string[];
  stage_seen_by: string[];
  current_streak: number;
  longest_streak: number;
  last_streak_cycle: string | null;
  freeze_tokens: number;
  stars_balance: number;
  pet_room: string;
  pet_room_moved_by: string | null;
  pet_room_moved_at: Date | null;
  invite_token: string | null;
  invited_partner_name: string | null;
  invited_partner_city: string | null;
  invite_used_at: Date | null;
  updated_at: Date;
}

async function migrateLegacyData(
  client: PoolClient,
  journalEntries: readonly JournalMigrationEntry[],
): Promise<{ houseId: string; counts: MigratedLegacyCounts; baselinedTags: string[] }> {
  await extendLegacyEnums(client);

  await client.query("BEGIN");
  try {
    await createNewEnumsInTx(client);
    await createNewTablesInTx(client);

    // Snapshot expected legacy counts before transforming anything.
    const coupleRes = await client.query<LegacyCoupleRow>(
      `SELECT * FROM "public"."couple_state" LIMIT 2`,
    );
    const partnersCountRes = await client.query<{ cnt: number; earliest: Date | null }>(
      `SELECT COUNT(*)::int AS cnt, MIN(created_at) AS earliest FROM "public"."partners"`,
    );
    const activitiesCountRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM "public"."activities"`,
    );
    const questsCountRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM "public"."quests"`,
    );
    const promptsCountRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM "public"."prompt_entries"`,
    );
    const unlockedItemsCountRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM "public"."room_items" WHERE unlocked_at IS NOT NULL`,
    );
    const unlockedMilestonesCountRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM "public"."milestones" WHERE unlocked_at IS NOT NULL`,
    );

    if (coupleRes.rows.length !== 1 || !coupleRes.rows[0]) {
      throw new Error(`Expected exactly 1 couple_state row inside transaction, found ${coupleRes.rows.length}.`);
    }
    const couple = coupleRes.rows[0];
    const expectedPartners = partnersCountRes.rows[0]?.cnt ?? 0;
    const expectedActivities = activitiesCountRes.rows[0]?.cnt ?? 0;
    const expectedQuests = questsCountRes.rows[0]?.cnt ?? 0;
    const expectedPrompts = promptsCountRes.rows[0]?.cnt ?? 0;
    const expectedUnlockedItems = unlockedItemsCountRes.rows[0]?.cnt ?? 0;
    const expectedUnlockedMilestones = unlockedMilestonesCountRes.rows[0]?.cnt ?? 0;

    // Calculate lifetime full bowls from historical activities and streak floor.
    const fullBowlsRes = await client.query<{ cnt: number }>(`
      SELECT COUNT(*)::int AS cnt FROM (
        SELECT a.local_cycle_date
        FROM "public"."activities" a
        JOIN "public"."partners" p ON p.id = a.partner_id
        WHERE a.type IN ('checkin', 'photo', 'prompt', 'moment')
        GROUP BY a.local_cycle_date
        HAVING COUNT(DISTINCT p.slug) >= 2
      ) full_days
    `);
    const computedFullBowls = fullBowlsRes.rows[0]?.cnt ?? 0;
    const lifetimeFullBowls = Math.max(
      computedFullBowls,
      couple.longest_streak ?? 0,
      couple.current_streak ?? 0,
      0,
    );

    const earliestPartnerAt = partnersCountRes.rows[0]?.earliest ?? null;
    const houseCreatedAt =
      earliestPartnerAt && earliestPartnerAt.getTime() < couple.updated_at.getTime()
        ? earliestPartnerAt
        : couple.updated_at;
    const soloStarted = couple.pet_stage !== "egg" && expectedPartners < 2;

    // 1. Insert migrated house.
    const houseRes = await client.query<{ id: string }>(
      `INSERT INTO "public"."houses" (
         "house_name", "relationship_type", "chapter_type", "chapter_title",
         "chapter_start_date", "chapter_end_date",
         "current_streak", "longest_streak", "last_streak_cycle",
         "lifetime_full_bowls", "freeze_tokens", "stars_balance",
         "revision", "solo_started", "housewarming_unlocked",
         "pending_adoption", "vinyl_song", "feast_tray",
         "invite_token", "invited_partner_name", "invited_partner_city", "invite_used_at",
         "created_at", "updated_at"
       ) VALUES (
         'Cozy Homestead', 'couple', 'countdown', 'Our Chapter',
         $1, $2,
         $3, $4, $5,
         $6, $7, $8,
         1, $9, false,
         NULL, NULL, NULL,
         $10, $11, $12, $13,
         $14, $15
       ) RETURNING "id"`,
      [
        couple.trip_start_date,
        couple.return_date,
        couple.current_streak,
        couple.longest_streak,
        couple.last_streak_cycle,
        lifetimeFullBowls,
        couple.freeze_tokens,
        couple.stars_balance,
        soloStarted,
        couple.invite_token,
        couple.invited_partner_name,
        couple.invited_partner_city,
        couple.invite_used_at,
        houseCreatedAt,
        couple.updated_at,
      ],
    );
    const houseId = houseRes.rows[0]?.id;
    if (!houseId) throw new Error("Failed to insert migrated house row.");

    // 2. Copy partners -> house_members preserving exact member UUIDs.
    await client.query(
      `INSERT INTO "public"."house_members" (
         "id", "house_id", "slug", "name", "city_label", "timezone",
         "avatar_key", "awake_status", "last_seen_at",
         "passcode_hash", "push_subscription", "created_at"
       )
       SELECT
         "id", $1::uuid, "slug", "name", "city_label", "timezone",
         "avatar_key", "awake_status", "last_seen_at",
         "passcode_hash", "push_subscription", "created_at"
       FROM "public"."partners"`,
      [houseId],
    );

    // 3. Determine equipped hats for the starter duck and insert starter pet.
    const equippedHatRes = await client.query<{ item_key: string; slot: string | null }>(`
      SELECT "item_key", "slot"
      FROM "public"."room_items"
      WHERE "category" = 'hat' AND "unlocked_at" IS NOT NULL AND "is_equipped" = true
      ORDER BY "unlocked_at" DESC, "item_key" ASC
    `);
    const { equippedHeadKey, equippedNeckKey } = selectEquippedHats(
      equippedHatRes.rows.map((r) => ({ itemKey: r.item_key, slot: r.slot })),
    );
    const petRoom = isRoomId(couple.pet_room) ? couple.pet_room : "living";

    await client.query(
      `INSERT INTO "public"."pets" (
         "house_id", "species", "coat", "temperament", "name",
         "stage", "level", "exp", "room",
         "moved_by", "moved_at", "is_starter",
         "egg_warmed_by", "stage_seen_by",
         "equipped_head_key", "equipped_neck_key",
         "full_bowls_with_pet", "picked_by_slug", "named_by_slug",
         "adopted_at", "created_at"
       ) VALUES (
         $1::uuid, 'duck', 'butter', 'bold', $2,
         $3::"public"."pet_stage", $4, $5, $6,
         $7, $8, true,
         $9::jsonb, $10::jsonb,
         $11, $12,
         $13, NULL, $14,
         $15, $15
       )`,
      [
        houseId,
        couple.pet_name,
        couple.pet_stage,
        couple.pet_level,
        couple.pet_exp,
        petRoom,
        couple.pet_room_moved_by,
        couple.pet_room_moved_at,
        JSON.stringify(Array.isArray(couple.egg_warmed_by) ? couple.egg_warmed_by : []),
        JSON.stringify(Array.isArray(couple.stage_seen_by) ? couple.stage_seen_by : []),
        equippedHeadKey,
        equippedNeckKey,
        lifetimeFullBowls,
        couple.pet_name ? "you" : null,
        houseCreatedAt,
      ],
    );

    // 4. Copy unlocked room_items -> house_items (wearables keep is_equipped=false because
    //    equipped state moved onto pets.equipped_head_key / equipped_neck_key).
    await client.query(
      `INSERT INTO "public"."house_items" (
         "id", "house_id", "item_key", "unlocked_at", "is_equipped", "placed_room", "placed_slot"
       )
       SELECT
         "id", $1::uuid, "item_key", "unlocked_at",
         CASE WHEN "category" = 'hat' THEN false ELSE "is_equipped" END,
         "placed_room", "placed_slot"
       FROM "public"."room_items"
       WHERE "unlocked_at" IS NOT NULL`,
      [houseId],
    );

    // Ensure starter items exist without overwriting existing unlocked rows or placements.
    for (const starter of ROOM_ITEM_CATALOG.filter((item) => item.starter)) {
      await client.query(
        `INSERT INTO "public"."house_items" (
           "house_id", "item_key", "unlocked_at", "is_equipped", "placed_room", "placed_slot"
         ) VALUES ($1::uuid, $2, $3, $4, NULL, NULL)
         ON CONFLICT ("house_id", "item_key") DO NOTHING`,
        [houseId, starter.itemKey, houseCreatedAt, starter.category !== "furniture"],
      );
    }

    // 5. Copy unlocked milestones -> house_milestones preserving exact IDs and seen lists.
    await client.query(
      `INSERT INTO "public"."house_milestones" (
         "id", "house_id", "milestone_key", "unlocked_at", "seen_by_member_ids"
       )
       SELECT
         "id", $1::uuid, "milestone_key", "unlocked_at", "seen_by_partner_ids"
       FROM "public"."milestones"
       WHERE "unlocked_at" IS NOT NULL`,
      [houseId],
    );

    // 6. Alter activities in place (preserving all IDs, photo keys, notes, timestamps).
    const legacyActivityFks = await client.query<{ conname: string }>(`
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public' AND t.relname = 'activities' AND c.contype = 'f'
    `);
    for (const row of legacyActivityFks.rows) {
      await client.query(
        `ALTER TABLE "public"."activities" DROP CONSTRAINT "${row.conname.replace(/"/g, '""')}"`,
      );
    }
    await client.query(`DROP INDEX IF EXISTS "public"."activities_partner_cycle_idx"`);
    await client.query(`DROP INDEX IF EXISTS "public"."activities_cycle_idx"`);
    await client.query(`DROP INDEX IF EXISTS "public"."activities_created_idx"`);
    await client.query(`ALTER TABLE "public"."activities" ADD COLUMN "house_id" uuid`);
    await client.query(`ALTER TABLE "public"."activities" ADD COLUMN IF NOT EXISTS "author_name" text`);
    await client.query(`UPDATE "public"."activities" SET "house_id" = $1::uuid WHERE "house_id" IS NULL`, [
      houseId,
    ]);
    await client.query(`ALTER TABLE "public"."activities" ALTER COLUMN "house_id" SET NOT NULL`);
    await client.query(
      `ALTER TABLE "public"."activities" ADD CONSTRAINT "activities_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action`,
    );
    await client.query(
      `ALTER TABLE "public"."activities" ADD CONSTRAINT "activities_partner_id_house_members_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."house_members"("id") ON DELETE cascade ON UPDATE no action`,
    );
    await client.query(
      `CREATE INDEX "activities_house_partner_cycle_idx" ON "activities" USING btree ("house_id","partner_id","local_cycle_date")`,
    );
    await client.query(
      `CREATE INDEX "activities_house_created_idx" ON "activities" USING btree ("house_id","created_at")`,
    );
    await client.query(
      `CREATE INDEX "activities_house_photo_key_idx" ON "activities" USING btree ("house_id","photo_key")`,
    );

    // 7. Alter quests in place.
    await client.query(`ALTER TABLE "public"."quests" DROP CONSTRAINT IF EXISTS "quests_scope_cycle_key_uq"`);
    await client.query(`DROP INDEX IF EXISTS "public"."quests_scope_cycle_key_uq"`);
    await client.query(`ALTER TABLE "public"."quests" ADD COLUMN "house_id" uuid`);
    await client.query(`UPDATE "public"."quests" SET "house_id" = $1::uuid WHERE "house_id" IS NULL`, [
      houseId,
    ]);
    await client.query(`ALTER TABLE "public"."quests" ALTER COLUMN "house_id" SET NOT NULL`);
    await client.query(
      `ALTER TABLE "public"."quests" ADD CONSTRAINT "quests_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action`,
    );
    await client.query(
      `CREATE UNIQUE INDEX "quests_house_scope_cycle_key_uq" ON "quests" USING btree ("house_id","scope","cycle_date","quest_key")`,
    );

    // 8. Alter prompt_entries in place.
    await client.query(
      `ALTER TABLE "public"."prompt_entries" DROP CONSTRAINT IF EXISTS "prompt_entries_cycle_date_unique"`,
    );
    await client.query(`DROP INDEX IF EXISTS "public"."prompt_entries_cycle_date_unique"`);
    await client.query(`ALTER TABLE "public"."prompt_entries" ADD COLUMN "house_id" uuid`);
    await client.query(
      `UPDATE "public"."prompt_entries" SET "house_id" = $1::uuid WHERE "house_id" IS NULL`,
      [houseId],
    );
    await client.query(`ALTER TABLE "public"."prompt_entries" ALTER COLUMN "house_id" SET NOT NULL`);
    await client.query(
      `ALTER TABLE "public"."prompt_entries" ADD CONSTRAINT "prompt_entries_house_id_houses_id_fk" FOREIGN KEY ("house_id") REFERENCES "public"."houses"("id") ON DELETE cascade ON UPDATE no action`,
    );
    await client.query(
      `CREATE UNIQUE INDEX "prompt_entries_house_cycle_uq" ON "prompt_entries" USING btree ("house_id","cycle_date")`,
    );

    // 9. Verify exact row-count integrity BEFORE dropping legacy tables.
    const verifyRes = await client.query<{
      members: number;
      pets: number;
      items: number;
      milestones: number;
      activities: number;
      quests: number;
      prompts: number;
    }>(`
      SELECT
        (SELECT COUNT(*)::int FROM "public"."house_members") AS members,
        (SELECT COUNT(*)::int FROM "public"."pets") AS pets,
        (SELECT COUNT(*)::int FROM "public"."house_items") AS items,
        (SELECT COUNT(*)::int FROM "public"."house_milestones") AS milestones,
        (SELECT COUNT(*)::int FROM "public"."activities") AS activities,
        (SELECT COUNT(*)::int FROM "public"."quests") AS quests,
        (SELECT COUNT(*)::int FROM "public"."prompt_entries") AS prompts
    `);
    const v = verifyRes.rows[0];
    if (
      !v ||
      v.members !== expectedPartners ||
      v.pets !== 1 ||
      v.items < expectedUnlockedItems ||
      v.milestones !== expectedUnlockedMilestones ||
      v.activities !== expectedActivities ||
      v.quests !== expectedQuests ||
      v.prompts !== expectedPrompts
    ) {
      throw new Error(
        `Post-migration row count mismatch: expected {members:${expectedPartners}, pets:1, items>=${expectedUnlockedItems}, milestones:${expectedUnlockedMilestones}, activities:${expectedActivities}, quests:${expectedQuests}, prompts:${expectedPrompts}}, got ${JSON.stringify(v)}`,
      );
    }

    // 10. Drop legacy tables and unused enum cleanly.
    await client.query(`DROP TABLE "public"."couple_state"`);
    await client.query(`DROP TABLE "public"."partners"`);
    await client.query(`DROP TABLE "public"."room_items"`);
    await client.query(`DROP TABLE "public"."milestones"`);
    await client.query(`DROP TYPE IF EXISTS "public"."item_category"`);

    // 11. Baseline 0000 and 0001 in Drizzle's migration journal inside the same tx.
    const toBaseline = journalEntries.filter((e) => LEGACY_BASELINED_TAGS.has(e.tag));
    const baselinedTags = await baselineDrizzleMigrations(client, toBaseline);

    await client.query("COMMIT");

    return {
      houseId,
      baselinedTags,
      counts: {
        members: v.members,
        pets: v.pets,
        activities: v.activities,
        quests: v.quests,
        promptEntries: v.prompts,
        items: v.items,
        milestones: v.milestones,
        lifetimeFullBowls,
        equippedHeadKey,
        equippedNeckKey,
      },
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function dropEmptyLegacySchema(client: PoolClient): Promise<void> {
  await client.query("BEGIN");
  try {
    await client.query(`DROP TABLE IF EXISTS "public"."activities"`);
    await client.query(`DROP TABLE IF EXISTS "public"."quests"`);
    await client.query(`DROP TABLE IF EXISTS "public"."prompt_entries"`);
    await client.query(`DROP TABLE IF EXISTS "public"."room_items"`);
    await client.query(`DROP TABLE IF EXISTS "public"."milestones"`);
    await client.query(`DROP TABLE IF EXISTS "public"."partners"`);
    await client.query(`DROP TABLE IF EXISTS "public"."couple_state"`);
    await client.query(`DROP TYPE IF EXISTS "public"."activity_type"`);
    await client.query(`DROP TYPE IF EXISTS "public"."awake_status"`);
    await client.query(`DROP TYPE IF EXISTS "public"."item_category"`);
    await client.query(`DROP TYPE IF EXISTS "public"."partner_slug"`);
    await client.query(`DROP TYPE IF EXISTS "public"."pet_stage"`);
    await client.query(`DROP TYPE IF EXISTS "public"."quest_scope"`);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

/**
 * Safely migrates any MeAwake database (fresh, legacy 7-table, db:push 11-table,
 * or already Drizzle-managed) to the latest schema without data loss.
 */
export async function migrateSafe(options: MigrateSafeOptions = {}): Promise<MigrateSafeResult> {
  const migrationsFolder = options.migrationsFolder ?? path.resolve(process.cwd(), "drizzle");
  const journalEntries = readDrizzleJournalEntries(migrationsFolder);

  const ownsPool = !options.pool;
  const connectionString = options.connectionString ?? process.env.DATABASE_URL;
  if (ownsPool && !connectionString) {
    throw new Error("DATABASE_URL is not set.");
  }
  const pool = options.pool ?? new Pool({ connectionString, max: 2 });

  const lockClient = await pool.connect();
  try {
    await lockClient.query(`SELECT pg_advisory_lock($1)`, [MIGRATE_LOCK_KEY]);
    const probe = await probeDatabaseState(lockClient);
    const kind = classifyDatabaseState(probe);

    if (kind === "fresh") {
      await drizzleMigrate(drizzle(pool), { migrationsFolder });
      return { mode: "fresh", baselinedTags: [] };
    }

    if (kind === "legacy-empty") {
      await dropEmptyLegacySchema(lockClient);
      await drizzleMigrate(drizzle(pool), { migrationsFolder });
      return { mode: "legacy-empty", baselinedTags: [] };
    }

    if (kind === "legacy-data") {
      const migrated = await migrateLegacyData(lockClient, journalEntries);
      // Apply any future migrations (0002+) beyond the baselined 0000 & 0001.
      await drizzleMigrate(drizzle(pool), { migrationsFolder });
      return {
        mode: "legacy-migrated",
        houseId: migrated.houseId,
        migratedCounts: migrated.counts,
        baselinedTags: migrated.baselinedTags,
      };
    }

    if (kind === "pushed-baselined") {
      const tagsToBaseline = new Set<string>(["0000_initial_homestead"]);
      if (probe.hasActivitiesAuthorName) {
        tagsToBaseline.add("0001_preserve_departed_author");
      }
      await lockClient.query("BEGIN");
      let baselinedTags: string[];
      try {
        baselinedTags = await baselineDrizzleMigrations(
          lockClient,
          journalEntries.filter((e) => tagsToBaseline.has(e.tag)),
        );
        await lockClient.query("COMMIT");
      } catch (error) {
        await lockClient.query("ROLLBACK");
        throw error;
      }
      await drizzleMigrate(drizzle(pool), { migrationsFolder });
      return { mode: "pushed-baselined", baselinedTags };
    }

    // drizzle-managed
    await drizzleMigrate(drizzle(pool), { migrationsFolder });
    return { mode: "drizzle-managed", baselinedTags: [] };
  } finally {
    try {
      await lockClient.query(`SELECT pg_advisory_unlock($1)`, [MIGRATE_LOCK_KEY]);
    } catch {
      // Ignore unlock errors if connection already closed.
    }
    lockClient.release();
    if (ownsPool) {
      await pool.end();
    }
  }
}
