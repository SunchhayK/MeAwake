import pg from "pg";
import { getDb, closeDb } from "../src/db";
import { houseMembers } from "../src/db/schema";
import { buildRoomState, getHouseSyncState } from "../src/lib/server/room-state";
import { clearWeatherCache } from "../src/lib/server/weather";

interface QueryStats {
  total: number;
  writes: number;
}

const origQuery = pg.Client.prototype.query as (...args: unknown[]) => unknown;
let activeStats: QueryStats | null = null;

(pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown }).query = function (
  this: unknown,
  ...args: unknown[]
) {
  if (activeStats) {
    activeStats.total += 1;
    const first = args[0];
    const sqlText =
      typeof first === "string"
        ? first
        : first && typeof first === "object" && "text" in first && typeof (first as { text: unknown }).text === "string"
          ? (first as { text: string }).text
          : "";
    if (/^\s*(insert|update|delete)\b/i.test(sqlText)) {
      activeStats.writes += 1;
    }
  }
  return origQuery.apply(this, args);
};

function stats(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    min: Number(sorted[0]!.toFixed(3)),
    median: Number(sorted[Math.floor(sorted.length / 2)]!.toFixed(3)),
    p95: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!.toFixed(3)),
    mean: Number((sum / sorted.length).toFixed(3)),
  };
}

async function main() {
  const db = getDb();
  const [member] = await db.select().from(houseMembers).limit(1);
  if (!member) {
    console.error("No house member found in database. Seed demo first.");
    process.exit(1);
  }

  // Warm PG pool once before measurements
  await db.select().from(houseMembers).limit(1);

  // 1. Cold buildRoomState (cold weather cache + fresh DB read)
  clearWeatherCache();
  const coldStats: QueryStats = { total: 0, writes: 0 };
  activeStats = coldStats;
  const tCold0 = performance.now();
  const coldState = await buildRoomState(member.id);
  const coldMs = Number((performance.now() - tCold0).toFixed(3));
  activeStats = null;

  // 2. Warm steady-state buildRoomState (50 iterations, same member, unchanged house)
  const warmLatencies: number[] = [];
  const warmQueryCounts: number[] = [];
  const warmWriteCounts: number[] = [];
  for (let i = 0; i < 50; i++) {
    const q: QueryStats = { total: 0, writes: 0 };
    activeStats = q;
    const t0 = performance.now();
    await buildRoomState(member.id);
    warmLatencies.push(performance.now() - t0);
    activeStats = null;
    warmQueryCounts.push(q.total);
    warmWriteCounts.push(q.writes);
  }

  // 3. Uncached DB read path (custom `now` timestamps to bypass any revision cache and measure pure DB query path)
  const dbOnlyLatencies: number[] = [];
  const dbOnlyQueryCounts: number[] = [];
  const dbOnlyWriteCounts: number[] = [];
  const baseTime = Date.now();
  for (let i = 0; i < 30; i++) {
    const q: QueryStats = { total: 0, writes: 0 };
    activeStats = q;
    const t0 = performance.now();
    await buildRoomState(member.id, new Date(baseTime + (i + 1) * 1000));
    dbOnlyLatencies.push(performance.now() - t0);
    activeStats = null;
    dbOnlyQueryCounts.push(q.total);
    dbOnlyWriteCounts.push(q.writes);
  }

  // 4. Sync check latency (50 iterations)
  const syncLatencies: number[] = [];
  const syncQueries: number[] = [];
  for (let i = 0; i < 50; i++) {
    const q: QueryStats = { total: 0, writes: 0 };
    activeStats = q;
    const t0 = performance.now();
    await getHouseSyncState(member.houseId);
    syncLatencies.push(performance.now() - t0);
    activeStats = null;
    syncQueries.push(q.total);
  }

  const out = {
    payloadBytes: JSON.stringify(coldState).length,
    coldBuildRoomStateMs: coldMs,
    coldQueries: coldStats.total,
    coldWrites: coldStats.writes,
    warmBuildRoomStateMs: stats(warmLatencies),
    warmQueriesPerCall: warmQueryCounts[Math.floor(warmQueryCounts.length / 2)],
    warmWritesPerCall: warmWriteCounts[Math.floor(warmWriteCounts.length / 2)],
    dbOnlyBuildRoomStateMs: stats(dbOnlyLatencies),
    dbOnlyQueriesPerCall: dbOnlyQueryCounts[Math.floor(dbOnlyQueryCounts.length / 2)],
    dbOnlyWritesPerCall: dbOnlyWriteCounts[Math.floor(dbOnlyWriteCounts.length / 2)],
    syncCheckMs: stats(syncLatencies),
    syncQueriesPerCall: syncQueries[Math.floor(syncQueries.length / 2)],
  };

  console.log(JSON.stringify(out, null, 2));
  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
