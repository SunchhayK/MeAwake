/**
 * Wipes every MeAwake app table so the next visit starts at /onboarding.
 * Destructive: refuses to run in production unless --force is passed.
 */

import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

import { sql } from "drizzle-orm";
import { closeDb, getDb } from "../src/db/index";

async function reset(): Promise<void> {
  if (process.env.NODE_ENV === "production" && !process.argv.includes("--force")) {
    throw new Error("Refusing to reset a production database without --force.");
  }
  await getDb().execute(
    sql`truncate table activities, couple_state, quests, prompt_entries, room_items, milestones, partners restart identity cascade`,
  );
  console.log("Database reset. Open /onboarding to set up a fresh room.");
}

reset()
  .catch((error: unknown) => {
    console.error("Reset failed:", error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
