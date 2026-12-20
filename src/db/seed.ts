/**
 * Optional dev-only seed. Normal setup goes through the /onboarding UI, which
 * creates partners, the couple state, and the static catalog on its own.
 *
 * Always safe to run: it refreshes the static catalog (room items and
 * milestones) and, when a couple already exists, today's quests and prompts.
 * It only creates or updates partners when their passcode env vars are set
 * explicitly (PARTNER_YOU_PASSCODE / PARTNER_PARTNER_PASSCODE). It never
 * resets progress, unlocks, or answers.
 */

import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

import { count, eq } from "drizzle-orm";
import { hashPasscode, verifyPasscode } from "../lib/auth";
import { promptForCycle } from "../lib/game/prompts";
import { buildQuestRows } from "../lib/game/quests";
import { getLocalCycleDate } from "../lib/game/streak";
import { addDays, formatCycleDate, getZonedParts, zonedTimeToUtc } from "../lib/game/time";
import { seedStaticCatalog } from "./catalog";
import { closeDb, getDb } from "./index";
import {
  activities,
  coupleState,
  milestones,
  partners,
  promptEntries,
  quests,
  roomItems,
  type PartnerSlug,
} from "./schema";

const MONTREAL_TZ = "America/Toronto";
const HOME_TZ = "Asia/Ho_Chi_Minh";
const DEFAULT_TRIP_DAYS = 180;
const SEEDED_PROMPT_DAYS = 7;

interface PartnerSeed {
  slug: PartnerSlug;
  name: string;
  cityLabel: string;
  timezone: string;
  avatarKey: "beanie" | "lily";
  passcode: string;
}

/** Partners configured through env vars. Empty unless passcodes are set explicitly. */
function partnerSeedsFromEnv(): PartnerSeed[] {
  const seeds: PartnerSeed[] = [];
  const youPasscode = process.env.PARTNER_YOU_PASSCODE?.trim();
  if (youPasscode) {
    seeds.push({
      slug: "you",
      name: process.env.PARTNER_YOU_NAME?.trim() || "You",
      cityLabel: "Montreal",
      timezone: MONTREAL_TZ,
      avatarKey: "beanie",
      passcode: youPasscode,
    });
  }
  const partnerPasscode = process.env.PARTNER_PARTNER_PASSCODE?.trim();
  if (partnerPasscode) {
    seeds.push({
      slug: "partner",
      name: process.env.PARTNER_PARTNER_NAME?.trim() || "Partner",
      cityLabel: "Home",
      timezone: HOME_TZ,
      avatarKey: "lily",
      passcode: partnerPasscode,
    });
  }
  return seeds;
}

function tripWindow(): { start: Date; end: Date } {
  const days = Number(process.env.TRIP_LENGTH_DAYS ?? DEFAULT_TRIP_DAYS);
  if (!Number.isInteger(days) || days <= 0) throw new Error("TRIP_LENGTH_DAYS must be a positive integer.");
  const today = getZonedParts(new Date(), MONTREAL_TZ);
  const startDate = process.env.TRIP_START_DATE ?? formatCycleDate(today.year, today.month, today.day);
  return {
    start: zonedTimeToUtc(startDate, MONTREAL_TZ),
    end: zonedTimeToUtc(addDays(startDate, days), MONTREAL_TZ),
  };
}

async function seed(): Promise<void> {
  const db = getDb();

  // Partners: only when explicitly configured. Insert if missing, re-hash when
  // the passcode changed. Names changed in Settings are never touched.
  const partnerSeeds = partnerSeedsFromEnv();
  if (partnerSeeds.length === 0) {
    console.log("  (no PARTNER_*_PASSCODE set: partners come from the /onboarding UI)");
  }
  for (const p of partnerSeeds) {
    const [existing] = await db.select().from(partners).where(eq(partners.slug, p.slug)).limit(1);
    if (!existing) {
      await db.insert(partners).values({
        slug: p.slug,
        name: p.name,
        cityLabel: p.cityLabel,
        timezone: p.timezone,
        avatarKey: p.avatarKey,
        awakeStatus: "awake",
        passcodeHash: hashPasscode(p.passcode),
      });
      console.log(`  + partner ${p.slug} (${p.cityLabel}, ${p.timezone})`);
    } else if (!verifyPasscode(p.passcode, existing.passcodeHash)) {
      await db.update(partners).set({ passcodeHash: hashPasscode(p.passcode) }).where(eq(partners.id, existing.id));
      console.log(`  ~ partner ${p.slug} passcode updated`);
    }
  }

  // Couple state is created by onboarding. The seed only creates it alongside env-seeded partners.
  if (partnerSeeds.length > 0) {
    const { start, end } = tripWindow();
    await db
      .insert(coupleState)
      .values({ id: 1, tripStartDate: start, returnDate: end })
      .onConflictDoNothing({ target: coupleState.id });
  }

  await seedStaticCatalog(db);

  const [state] = await db.select().from(coupleState).limit(1);
  if (state) {
    // Today's quests and the next week of prompts, keyed to the Montreal cycle.
    const cycleDate = getLocalCycleDate(new Date(), MONTREAL_TZ);
    await db.insert(quests).values(buildQuestRows(cycleDate)).onConflictDoNothing();
    const promptRows = Array.from({ length: SEEDED_PROMPT_DAYS }, (_, i) => {
      const date = addDays(cycleDate, i);
      return { cycleDate: date, promptText: promptForCycle(date) };
    });
    await db.insert(promptEntries).values(promptRows).onConflictDoNothing({ target: promptEntries.cycleDate });
  }

  const tables = { partners, coupleState, activities, quests, promptEntries, roomItems, milestones };
  const summary: Record<string, number> = {};
  for (const [name, table] of Object.entries(tables)) {
    const [row] = await db.select({ n: count() }).from(table);
    summary[name] = row?.n ?? 0;
  }
  console.log("Seed complete. Row counts:", summary);
  if (state) {
    console.log(
      `Couple state: Lv. ${state.petLevel} ${state.petStage}, trip ${state.tripStartDate.toISOString()} -> ${state.returnDate.toISOString()}`,
    );
  } else {
    console.log("No couple yet. Open /onboarding to set up the room.");
  }
}

seed()
  .catch((error: unknown) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
