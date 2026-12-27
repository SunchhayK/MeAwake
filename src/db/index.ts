import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

// Reuse one pool across Next.js dev hot reloads.
const globalForDb = globalThis as unknown as { meawakePool?: Pool; meawakeDb?: Database };

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local first.");
  }
  const parsedMax = Number(process.env.PG_POOL_MAX);
  const max = Number.isFinite(parsedMax) && parsedMax >= 2 ? Math.min(50, Math.floor(parsedMax)) : 12;
  return new Pool({ connectionString, max, idleTimeoutMillis: 30_000 });
}

/** Lazily created so importing this module never needs a database. */
export function getDb(): Database {
  if (!globalForDb.meawakeDb) {
    globalForDb.meawakePool ??= createPool();
    globalForDb.meawakeDb = drizzle(globalForDb.meawakePool, { schema });
  }
  return globalForDb.meawakeDb;
}

export async function closeDb(): Promise<void> {
  const pool = globalForDb.meawakePool;
  globalForDb.meawakePool = undefined;
  globalForDb.meawakeDb = undefined;
  await pool?.end();
}

export { schema };
