/**
 * Optional dev-only seed. Normal setup goes through the /onboarding UI, which
 * creates each house, its starter duck, starter items, and daily quests/prompts.
 *
 * Only creates or updates a default house when PARTNER_YOU_PASSCODE is set
 * explicitly. For a fully decorated 5-pet demo house, run `npm run db:seed:demo`.
 */

import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

import { and, count, eq } from "drizzle-orm";
import { ensureHouseStarterItems, type AvatarKey } from "./catalog";
import { closeDb, getDb } from "./index";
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
  type PartnerSlug,
} from "./schema";
import { hashPasscode, verifyPasscode } from "../lib/auth";
import { promptForCycle } from "../lib/game/prompts";
import { buildQuestRows } from "../lib/game/quests";
import { getLocalCycleDate } from "../lib/game/streak";
import { addDays, formatCycleDate, getZonedParts, zonedTimeToUtc } from "../lib/game/time";

const DEFAULT_TZ = "America/Toronto";
const DEFAULT_PARTNER_TZ = "Asia/Phnom_Penh";
const DEFAULT_TRIP_DAYS = 180;
const SEEDED_PROMPT_DAYS = 7;

interface MemberSeed {
  slug: PartnerSlug;
  name: string;
  cityLabel: string;
  timezone: string;
  avatarKey: AvatarKey;
  passcode: string;
}

function memberSeedsFromEnv(): MemberSeed[] {
  const seeds: MemberSeed[] = [];
  const youPasscode = process.env.PARTNER_YOU_PASSCODE?.trim();
  if (youPasscode) {
    seeds.push({
      slug: "you",
      name: process.env.PARTNER_YOU_NAME?.trim() || "You",
      cityLabel: process.env.PARTNER_YOU_CITY?.trim() || "Montreal",
      timezone: process.env.PARTNER_YOU_TZ?.trim() || DEFAULT_TZ,
      avatarKey: "beanie",
      passcode: youPasscode,
    });
  }
  const partnerPasscode = process.env.PARTNER_PARTNER_PASSCODE?.trim();
  if (partnerPasscode) {
    seeds.push({
      slug: "partner",
      name: process.env.PARTNER_PARTNER_NAME?.trim() || "Partner",
      cityLabel: process.env.PARTNER_PARTNER_CITY?.trim() || "Phnom Penh",
      timezone: process.env.PARTNER_PARTNER_TZ?.trim() || DEFAULT_PARTNER_TZ,
      avatarKey: "lily",
      passcode: partnerPasscode,
    });
  }
  return seeds;
}

function tripWindow(tz: string): { start: Date; end: Date } {
  const days = Number(process.env.TRIP_LENGTH_DAYS ?? DEFAULT_TRIP_DAYS);
  if (!Number.isInteger(days) || days <= 0) {
    throw new Error("TRIP_LENGTH_DAYS must be a positive integer.");
  }
  const today = getZonedParts(new Date(), tz);
  const startDate = process.env.TRIP_START_DATE ?? formatCycleDate(today.year, today.month, today.day);
  return {
    start: zonedTimeToUtc(startDate, tz),
    end: zonedTimeToUtc(addDays(startDate, days), tz),
  };
}

async function seed(): Promise<void> {
  const db = getDb();
  const seeds = memberSeedsFromEnv();

  if (seeds.length === 0) {
    console.log("  (no PARTNER_*_PASSCODE set: use /onboarding or `npm run db:seed:demo`)");
  } else {
    let [house] = await db.select().from(houses).limit(1);
    const primaryTz = seeds[0]?.timezone ?? DEFAULT_TZ;
    if (!house) {
      const { start, end } = tripWindow(primaryTz);
      const [created] = await db
        .insert(houses)
        .values({
          houseName: process.env.HOUSE_NAME?.trim() || "Our Homestead",
          relationshipType: "couple",
          chapterType: "countdown",
          chapterTitle: "Our Chapter",
          chapterStartDate: start,
          chapterEndDate: end,
          revision: 1,
        })
        .returning();
      house = created;
      console.log(`  + created house ${house?.houseName} (${house?.id})`);
    }
    if (!house) throw new Error("Failed to locate or create seed house.");

    for (const m of seeds) {
      const [existing] = await db
        .select()
        .from(houseMembers)
        .where(and(eq(houseMembers.houseId, house.id), eq(houseMembers.slug, m.slug)))
        .limit(1);
      if (!existing) {
        await db.insert(houseMembers).values({
          houseId: house.id,
          slug: m.slug,
          name: m.name,
          cityLabel: m.cityLabel,
          timezone: m.timezone,
          avatarKey: m.avatarKey,
          awakeStatus: "awake",
          passcodeHash: hashPasscode(m.passcode),
        });
        console.log(`  + member ${m.slug} (${m.cityLabel}, ${m.timezone})`);
      } else if (!verifyPasscode(m.passcode, existing.passcodeHash)) {
        await db
          .update(houseMembers)
          .set({ passcodeHash: hashPasscode(m.passcode) })
          .where(eq(houseMembers.id, existing.id));
        console.log(`  ~ member ${m.slug} passcode updated`);
      }
    }

    await db
      .insert(pets)
      .values({
        houseId: house.id,
        species: "duck",
        coat: "butter",
        temperament: "bold",
        stage: "egg",
        level: 0,
        exp: 0,
        room: "living",
        isStarter: true,
        eggWarmedBy: [],
        stageSeenBy: [],
      })
      .onConflictDoNothing({ target: [pets.houseId, pets.species] });

    await ensureHouseStarterItems(db, house.id);

    const cycleDate = getLocalCycleDate(new Date(), primaryTz);
    await db
      .insert(quests)
      .values(buildQuestRows(cycleDate).map((row) => ({ ...row, houseId: house.id })))
      .onConflictDoNothing();
    const promptRows = Array.from({ length: SEEDED_PROMPT_DAYS }, (_, i) => {
      const date = addDays(cycleDate, i);
      return {
        houseId: house.id,
        cycleDate: date,
        promptText: promptForCycle(date, house.relationshipType),
      };
    });
    await db
      .insert(promptEntries)
      .values(promptRows)
      .onConflictDoNothing({ target: [promptEntries.houseId, promptEntries.cycleDate] });
  }

  const tables = {
    houses,
    houseMembers,
    pets,
    activities,
    quests,
    promptEntries,
    houseItems,
    houseMilestones,
    pantryTreats,
    hiddenGifts,
    chapters,
  };
  const summary: Record<string, number> = {};
  for (const [name, table] of Object.entries(tables)) {
    const [row] = await db.select({ n: count() }).from(table);
    summary[name] = row?.n ?? 0;
  }
  console.log("Seed complete. Row counts:", summary);
}

seed()
  .catch((error: unknown) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
