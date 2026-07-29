/**
 * Persistence for the most-recent cycle result.
 *
 * On Vercel the cron handler is a separate process from the API
 * handlers, so we persist the last cycle summary into the same DB
 * the store uses. A single-row `cycle_state` table holds the latest
 * JSON payload keyed by name.
 */

import type { CycleResult } from "../../src/types.js";

const KEY = "last_cycle";

export async function loadLastCycle(store: { execute: (q: any) => Promise<any> }): Promise<CycleResult | null> {
  await store.execute({
    sql: `CREATE TABLE IF NOT EXISTS cycle_state (
            key TEXT PRIMARY KEY,
            json TEXT NOT NULL,
            updated_at INTEGER NOT NULL
          )`,
  });
  const r = await store.execute({
    sql: "SELECT json FROM cycle_state WHERE key = ?",
    args: [KEY],
  });
  if (r.rows.length === 0) return null;
  try { return JSON.parse(r.rows[0].json as string) as CycleResult; } catch { return null; }
}

export async function saveLastCycle(
  store: { execute: (q: any) => Promise<any> },
  cycle: CycleResult,
): Promise<void> {
  await store.execute({
    sql: `INSERT INTO cycle_state (key, json, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
    args: [KEY, JSON.stringify(cycle), Date.now()],
  });
}
