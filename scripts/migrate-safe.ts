/**
 * CLI entry point for safe, lossless MeAwake database migrations.
 * Usage: `npm run db:migrate:safe`
 */

import { config } from "dotenv";
import { migrateSafe } from "../src/lib/server/migrate-safe";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

async function main() {
  const result = await migrateSafe();
  switch (result.mode) {
    case "fresh":
      console.log("[migrate-safe] Fresh database initialized with Drizzle migrations.");
      break;
    case "legacy-empty":
      console.log("[migrate-safe] Empty legacy schema replaced and initialized with Drizzle migrations.");
      break;
    case "legacy-migrated":
      console.log(
        `[migrate-safe] Lossless legacy migration complete (house=${result.houseId}, baselined=${result.baselinedTags.join(",")}).`,
      );
      if (result.migratedCounts) {
        const c = result.migratedCounts;
        console.log(
          `[migrate-safe] Preserved: members=${c.members}, pets=${c.pets}, activities=${c.activities}, quests=${c.quests}, prompts=${c.promptEntries}, items=${c.items}, milestones=${c.milestones}, fullBowls=${c.lifetimeFullBowls}, head=${c.equippedHeadKey ?? "none"}, neck=${c.equippedNeckKey ?? "none"}.`,
        );
      }
      break;
    case "pushed-baselined":
      console.log(
        `[migrate-safe] Baselined schema-pushed database (${result.baselinedTags.join(",")}) and applied any remaining Drizzle migrations.`,
      );
      break;
    case "drizzle-managed":
      console.log("[migrate-safe] Database is already Drizzle-managed; migrations are up to date.");
      break;
  }
}

main().catch((err) => {
  console.error("[migrate-safe] Migration failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
