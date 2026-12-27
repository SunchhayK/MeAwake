import path from "node:path";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { hashPasscode, verifyPasscode } from "@/lib/auth";
import {
  classifyDatabaseState,
  migrateSafe,
  readDrizzleJournalEntries,
  selectEquippedHats,
  type DatabaseStateProbe,
} from "../migrate-safe";

const MIGRATIONS_FOLDER = path.resolve(process.cwd(), "drizzle");
const MIGRATION_TEST_DATABASE_URL = process.env.MIGRATION_TEST_DATABASE_URL;

function makeProbe(overrides: Partial<DatabaseStateProbe> = {}): DatabaseStateProbe {
  return {
    hasHouses: false,
    hasCoupleState: false,
    hasPartners: false,
    hasActivities: false,
    hasActivitiesAuthorName: false,
    hasDrizzleMigrations: false,
    drizzleMigrationCount: 0,
    coupleStateCount: 0,
    partnersCount: 0,
    activitiesCount: 0,
    promptEntriesCount: 0,
    ...overrides,
  };
}

describe("migrate-safe classification & helpers", () => {
  it("reads Drizzle journal entries with matching SHA-256 hashes", () => {
    const entries = readDrizzleJournalEntries(MIGRATIONS_FOLDER);
    expect(entries.length).toBeGreaterThanOrEqual(2);
    expect(entries[0]?.tag).toBe("0000_initial_homestead");
    expect(entries[1]?.tag).toBe("0001_preserve_departed_author");
    for (const entry of entries) {
      expect(entry.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.folderMillis).toBeGreaterThan(0);
    }
  });

  it("classifies fresh, legacy-empty, legacy-data, pushed, and drizzle-managed databases", () => {
    expect(classifyDatabaseState(makeProbe())).toBe("fresh");
    expect(
      classifyDatabaseState(
        makeProbe({ hasCoupleState: true, hasPartners: true, hasActivities: true }),
      ),
    ).toBe("legacy-empty");
    expect(
      classifyDatabaseState(
        makeProbe({
          hasCoupleState: true,
          hasPartners: true,
          hasActivities: true,
          coupleStateCount: 1,
          partnersCount: 2,
          activitiesCount: 15,
        }),
      ),
    ).toBe("legacy-data");
    expect(
      classifyDatabaseState(
        makeProbe({
          hasHouses: true,
          hasActivities: true,
          hasActivitiesAuthorName: false,
          hasDrizzleMigrations: false,
        }),
      ),
    ).toBe("pushed-baselined");
    expect(
      classifyDatabaseState(
        makeProbe({
          hasHouses: true,
          hasActivities: true,
          hasActivitiesAuthorName: true,
          hasDrizzleMigrations: true,
          drizzleMigrationCount: 2,
        }),
      ),
    ).toBe("drizzle-managed");
  });

  it("refuses mixed or corrupt legacy states", () => {
    expect(() =>
      classifyDatabaseState(makeProbe({ hasHouses: true, hasCoupleState: true })),
    ).toThrow(/both new.*legacy/i);
    expect(() =>
      classifyDatabaseState(
        makeProbe({ hasCoupleState: true, hasPartners: true, coupleStateCount: 0, partnersCount: 2 }),
      ),
    ).toThrow(/expected 1/i);
  });

  it("extracts head and neck wearables from legacy equipped hats", () => {
    expect(
      selectEquippedHats([
        { itemKey: "hat_beanie", slot: "head" },
        { itemKey: "hat_scarf", slot: "neck" },
        { itemKey: "hat_sprout", slot: "head" },
      ]),
    ).toEqual({
      equippedHeadKey: "hat_beanie",
      equippedNeckKey: "hat_scarf",
    });
    expect(selectEquippedHats([])).toEqual({
      equippedHeadKey: null,
      equippedNeckKey: null,
    });
  });
});

/** Exact legacy 7-table schema from commit 3792a14. */
const LEGACY_3792A14_DDL = `
CREATE TYPE "public"."partner_slug" AS ENUM('you', 'partner');
CREATE TYPE "public"."awake_status" AS ENUM('awake', 'asleep');
CREATE TYPE "public"."pet_stage" AS ENUM('egg', 'duckling', 'young', 'teen', 'adult');
CREATE TYPE "public"."activity_type" AS ENUM('checkin', 'photo', 'prompt', 'moment', 'pet');
CREATE TYPE "public"."quest_scope" AS ENUM('daily', 'weekly');
CREATE TYPE "public"."item_category" AS ENUM('hat', 'souvenir', 'furniture', 'prop');

CREATE TABLE "public"."partners" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "slug" "partner_slug" NOT NULL UNIQUE,
  "name" text NOT NULL,
  "city_label" text NOT NULL,
  "timezone" text NOT NULL,
  "avatar_key" text DEFAULT 'beanie' NOT NULL,
  "awake_status" "awake_status" DEFAULT 'asleep' NOT NULL,
  "last_seen_at" timestamp with time zone,
  "passcode_hash" text NOT NULL,
  "push_subscription" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "public"."couple_state" (
  "id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
  "trip_start_date" timestamp with time zone NOT NULL,
  "return_date" timestamp with time zone NOT NULL,
  "pet_name" text,
  "pet_level" integer DEFAULT 0 NOT NULL,
  "pet_exp" integer DEFAULT 0 NOT NULL,
  "pet_stage" "pet_stage" DEFAULT 'egg' NOT NULL,
  "egg_warmed_by" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "stage_seen_by" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "current_streak" integer DEFAULT 0 NOT NULL,
  "longest_streak" integer DEFAULT 0 NOT NULL,
  "last_streak_cycle" date,
  "freeze_tokens" integer DEFAULT 0 NOT NULL,
  "stars_balance" integer DEFAULT 0 NOT NULL,
  "pet_room" text DEFAULT 'living' NOT NULL,
  "pet_room_moved_by" text,
  "pet_room_moved_at" timestamp with time zone,
  "invite_token" text UNIQUE,
  "invited_partner_name" text,
  "invited_partner_city" text,
  "invite_used_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "couple_state_singleton" CHECK ("id" = 1),
  CONSTRAINT "couple_state_freeze_tokens_range" CHECK ("freeze_tokens" between 0 and 2),
  CONSTRAINT "couple_state_stars_nonnegative" CHECK ("stars_balance" >= 0)
);

CREATE TABLE "public"."activities" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "partner_id" uuid NOT NULL REFERENCES "public"."partners"("id") ON DELETE CASCADE,
  "local_cycle_date" date NOT NULL,
  "type" "activity_type" NOT NULL,
  "mood" text,
  "note" text,
  "photo_key" text,
  "exp_earned" integer DEFAULT 0 NOT NULL,
  "stars_earned" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX "activities_partner_cycle_idx" ON "public"."activities" ("partner_id", "local_cycle_date");
CREATE INDEX "activities_cycle_idx" ON "public"."activities" ("local_cycle_date");
CREATE INDEX "activities_created_idx" ON "public"."activities" ("created_at");

CREATE TABLE "public"."quests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "cycle_date" date NOT NULL,
  "scope" "quest_scope" NOT NULL,
  "quest_key" text NOT NULL,
  "title" text NOT NULL,
  "target" integer NOT NULL,
  "progress" integer DEFAULT 0 NOT NULL,
  "exp_reward" integer DEFAULT 0 NOT NULL,
  "stars_reward" integer DEFAULT 0 NOT NULL,
  "completed_at" timestamp with time zone
);
CREATE UNIQUE INDEX "quests_scope_cycle_key_uq" ON "public"."quests" ("scope", "cycle_date", "quest_key");

CREATE TABLE "public"."prompt_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "cycle_date" date NOT NULL UNIQUE,
  "prompt_text" text NOT NULL,
  "answers" jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE "public"."room_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "item_key" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "category" "item_category" NOT NULL,
  "slot" text,
  "price" integer DEFAULT 0 NOT NULL,
  "asset_path" text NOT NULL,
  "unlocked_at" timestamp with time zone,
  "is_equipped" boolean DEFAULT false NOT NULL,
  "placed_room" text,
  "placed_slot" text
);

CREATE TABLE "public"."milestones" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "milestone_key" text NOT NULL UNIQUE,
  "title" text NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "unlocked_at" timestamp with time zone,
  "seen_by_partner_ids" jsonb DEFAULT '[]'::jsonb NOT NULL
);
`;

async function wipePublicAndDrizzle(pool: Pool): Promise<void> {
  await pool.query(`
    DROP SCHEMA IF EXISTS "drizzle" CASCADE;
    DROP SCHEMA IF EXISTS "public" CASCADE;
    CREATE SCHEMA "public";
  `);
}

describe.skipIf(!MIGRATION_TEST_DATABASE_URL)("migrate-safe end-to-end (PostgreSQL)", () => {
  let pool: Pool | null = null;

  function getTestPool(): Pool {
    if (!MIGRATION_TEST_DATABASE_URL) {
      throw new Error("MIGRATION_TEST_DATABASE_URL is not set");
    }
    const dbName = new URL(MIGRATION_TEST_DATABASE_URL).pathname.replace(/^\//, "");
    if (!/(test|mig)/i.test(dbName)) {
      throw new Error(`Refusing destructive migration test against non-test database "${dbName}".`);
    }
    pool ??= new Pool({ connectionString: MIGRATION_TEST_DATABASE_URL, max: 2 });
    return pool;
  }

  afterAll(async () => {
    if (pool) {
      await pool.end();
      pool = null;
    }
  });

  it("migrates a populated 3792a14 legacy database without losing any row, UUID, passcode, photo, or placement", async () => {
    const p = getTestPool();
    await wipePublicAndDrizzle(p);
    await p.query(LEGACY_3792A14_DDL);

    const youId = "11111111-1111-4111-8111-111111111111";
    const partnerId = "22222222-2222-4222-8222-222222222222";
    const youHash = hashPasscode("alpha123");
    const partnerHash = hashPasscode("beta456");

    await p.query(
      `INSERT INTO partners (id, slug, name, city_label, timezone, avatar_key, awake_status, passcode_hash, created_at)
       VALUES
         ($1, 'you', 'Alex', 'Montreal', 'America/Toronto', 'beanie', 'awake', $3, '2026-12-18T12:00:00Z'),
         ($2, 'partner', 'Lily', 'Phnom Penh', 'Asia/Phnom_Penh', 'lily', 'asleep', $4, '2026-12-18T14:00:00Z')`,
      [youId, partnerId, youHash, partnerHash],
    );

    await p.query(`
      INSERT INTO couple_state (
        id, trip_start_date, return_date, pet_name, pet_level, pet_exp, pet_stage,
        egg_warmed_by, stage_seen_by, current_streak, longest_streak, last_streak_cycle,
        freeze_tokens, stars_balance, pet_room, pet_room_moved_by, invite_used_at, updated_at
      ) VALUES (
        1, '2026-12-18T00:00:00Z', '2027-06-16T00:00:00Z', 'Mochi', 12, 340, 'young',
        '["you","partner"]'::jsonb, '["you"]'::jsonb, 4, 8, '2026-12-25',
        1, 215, 'garden', 'partner', '2026-12-18T14:00:00Z', '2026-12-26T09:00:00Z'
      )
    `);

    const photoKey = "/api/photos/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp";
    await p.query(
      `INSERT INTO activities (partner_id, local_cycle_date, type, mood, note, photo_key, exp_earned, stars_earned)
       VALUES
         ($1, '2026-12-19', 'checkin', 'cozy', 'Morning coffee', NULL, 25, 10),
         ($2, '2026-12-19', 'photo', 'warm', 'Sunset walk', $3, 40, 15),
         ($1, '2026-12-20', 'prompt', NULL, 'Answered prompt', NULL, 30, 10),
         ($2, '2026-12-20', 'checkin', 'happy', 'Made soup', NULL, 25, 10),
         ($1, '2026-12-20', 'pet', NULL, NULL, NULL, 5, 1)`,
      [youId, partnerId, photoKey],
    );

    await p.query(`
      INSERT INTO quests (cycle_date, scope, quest_key, title, target, progress, exp_reward, stars_reward, completed_at)
      VALUES ('2026-12-20', 'daily', 'full_bowl', 'Full Bowl', 2, 2, 40, 10, '2026-12-20T18:00:00Z')
    `);

    await p.query(`
      INSERT INTO prompt_entries (cycle_date, prompt_text, answers)
      VALUES (
        '2026-12-20',
        'What made you smile today?',
        '{"you":{"text":"Hot tea","answeredAt":"2026-12-20T10:00:00Z"},"partner":{"text":"A funny cat","answeredAt":"2026-12-20T14:00:00Z"}}'::jsonb
      )
    `);

    await p.query(`
      INSERT INTO room_items (item_key, name, category, slot, price, asset_path, unlocked_at, is_equipped, placed_room, placed_slot)
      VALUES
        ('prop_food_bowl', 'Split Food Bowl', 'prop', 'floor_bowl', 0, '/assets/props/bowl-empty.png', '2026-12-18T12:00:00Z', true, NULL, NULL),
        ('hat_beanie', 'Beanie', 'hat', 'head', 45, '/assets/props/hat-beanie.png', '2026-12-19T12:00:00Z', true, NULL, NULL),
        ('hat_scarf', 'Scarf', 'hat', 'neck', 45, '/assets/props/hat-scarf.png', '2026-12-19T13:00:00Z', true, NULL, NULL),
        ('hat_golden_crown', 'Crown', 'hat', 'head', 120, '/assets/props/hat-crown.png', NULL, false, NULL, NULL),
        ('souvenir_bagel', 'Bagel', 'souvenir', 'shelf_3', 35, '/assets/props/bagel.png', '2026-12-20T12:00:00Z', true, NULL, NULL),
        ('decor_lamp', 'Lamp', 'furniture', 'floor', 25, '/assets/decor/lamp.png', '2026-12-18T12:00:00Z', true, 'loft', 'floor_left'),
        ('decor_bookshelf', 'Bookshelf', 'furniture', 'floor', 45, '/assets/decor/bookshelf.png', NULL, false, NULL, NULL)
    `);

    await p.query(
      `INSERT INTO milestones (milestone_key, title, description, unlocked_at, seen_by_partner_ids)
       VALUES
         ('egg_hatch', 'Egg Hatch', 'Hatched', '2026-12-18T15:00:00Z', $1::jsonb),
         ('stage_young', 'Young', 'Lv 5', '2026-12-22T15:00:00Z', '[]'::jsonb),
         ('stage_adult', 'Adult', 'Lv 30', NULL, '[]'::jsonb)`,
      [JSON.stringify([youId])],
    );

    const first = await migrateSafe({ pool: p, migrationsFolder: MIGRATIONS_FOLDER });
    expect(first.mode).toBe("legacy-migrated");
    expect(first.houseId).toBeTruthy();
    expect(first.baselinedTags).toEqual(["0000_initial_homestead", "0001_preserve_departed_author"]);
    expect(first.migratedCounts).toEqual({
      members: 2,
      pets: 1,
      activities: 5,
      quests: 1,
      promptEntries: 1,
      items: 6, // 5 unlocked legacy items + missing starter decor_plushie
      milestones: 2,
      lifetimeFullBowls: 8, // max(computed=2, longest_streak=8)
      equippedHeadKey: "hat_beanie",
      equippedNeckKey: "hat_scarf",
    });

    // Verify members preserved UUIDs and passcodes.
    const membersRes = await p.query(`SELECT * FROM house_members ORDER BY slug`);
    expect(membersRes.rows).toHaveLength(2);
    const youRow = membersRes.rows.find((r) => r.slug === "you");
    const partnerRow = membersRes.rows.find((r) => r.slug === "partner");
    expect(youRow.id).toBe(youId);
    expect(partnerRow.id).toBe(partnerId);
    expect(verifyPasscode("alpha123", youRow.passcode_hash)).toBe(true);
    expect(verifyPasscode("beta456", partnerRow.passcode_hash)).toBe(true);

    // Verify starter pet state and equipped cosmetics.
    const petRes = await p.query(`SELECT * FROM pets`);
    expect(petRes.rows).toHaveLength(1);
    expect(petRes.rows[0]).toMatchObject({
      species: "duck",
      name: "Mochi",
      stage: "young",
      level: 12,
      exp: 340,
      room: "garden",
      is_starter: true,
      equipped_head_key: "hat_beanie",
      equipped_neck_key: "hat_scarf",
      full_bowls_with_pet: 8,
    });

    // Verify placed furniture kept its room/slot and hats have is_equipped=false on house_items.
    const itemsRes = await p.query(`SELECT item_key, is_equipped, placed_room, placed_slot FROM house_items`);
    const byKey = new Map(itemsRes.rows.map((r) => [r.item_key, r]));
    expect(byKey.get("decor_lamp")).toMatchObject({
      is_equipped: true,
      placed_room: "loft",
      placed_slot: "floor_left",
    });
    expect(byKey.get("hat_beanie")).toMatchObject({ is_equipped: false });
    expect(byKey.get("hat_scarf")).toMatchObject({ is_equipped: false });
    expect(byKey.get("souvenir_bagel")).toMatchObject({ is_equipped: true });
    expect(byKey.has("decor_plushie")).toBe(true);
    expect(byKey.has("hat_golden_crown")).toBe(false);

    // Verify activities preserved photo_key and linked to house_id.
    const photoAct = await p.query(`SELECT house_id, partner_id, photo_key FROM activities WHERE photo_key IS NOT NULL`);
    expect(photoAct.rows).toEqual([
      { house_id: first.houseId, partner_id: partnerId, photo_key: photoKey },
    ]);

    // Verify legacy tables are gone.
    const tablesRes = await p.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const tableNames = new Set(tablesRes.rows.map((r) => r.table_name));
    expect(tableNames.has("couple_state")).toBe(false);
    expect(tableNames.has("partners")).toBe(false);
    expect(tableNames.has("room_items")).toBe(false);
    expect(tableNames.has("milestones")).toBe(false);
    expect(tableNames.size).toBe(11);

    // Re-running migrateSafe must be an idempotent no-op.
    const second = await migrateSafe({ pool: p, migrationsFolder: MIGRATIONS_FOLDER });
    expect(second.mode).toBe("drizzle-managed");
    expect(second.baselinedTags).toEqual([]);
  });

  it("handles fresh DB, empty legacy DB, and db:push DB missing 0001_preserve_departed_author", async () => {
    const p = getTestPool();

    // 1. Fresh empty DB.
    await wipePublicAndDrizzle(p);
    const fresh = await migrateSafe({ pool: p, migrationsFolder: MIGRATIONS_FOLDER });
    expect(fresh.mode).toBe("fresh");

    // 2. Empty legacy DB.
    await wipePublicAndDrizzle(p);
    await p.query(LEGACY_3792A14_DDL);
    const legacyEmpty = await migrateSafe({ pool: p, migrationsFolder: MIGRATIONS_FOLDER });
    expect(legacyEmpty.mode).toBe("legacy-empty");

    // 3. Schema-pushed 11-table DB without __drizzle_migrations and missing author_name.
    await p.query(`DROP SCHEMA "drizzle" CASCADE`);
    await p.query(`ALTER TABLE "public"."activities" DROP COLUMN "author_name"`);
    const pushed = await migrateSafe({ pool: p, migrationsFolder: MIGRATIONS_FOLDER });
    expect(pushed.mode).toBe("pushed-baselined");
    expect(pushed.baselinedTags).toEqual(["0000_initial_homestead"]);

    // Verify 0001_preserve_departed_author was automatically applied.
    const colRes = await p.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'activities' AND column_name = 'author_name'
       ) AS exists`,
    );
    expect(colRes.rows[0]?.exists).toBe(true);
  });
});
