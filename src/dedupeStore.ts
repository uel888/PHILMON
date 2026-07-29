/**
 * SQLite-backed deduplication + event log store.
 *
 * Uses better-sqlite3 (synchronous, fast, no driver overhead) with a
 * single `processed_events` table that doubles as both a dedup index
 * (event id PRIMARY KEY) AND a read-side event log (full event payload
 * for the dashboard).
 *
 * Schema migration: `PRAGMA table_info` is consulted at construction;
 * any missing columns are added idempotently. This means existing
 * databases from earlier runs are upgraded in place without data loss.
 *
 * Concurrency: SQLite WAL mode is enabled so the polling writer and
 * the dashboard reader never block each other.
 */

import Database, { type Database as DBType, type Statement } from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export interface DedupeStoreOptions {
  /** Absolute or relative path to the SQLite file. */
  dbPath: string;
  /** Enable verbose SQL logging (default false). */
  verbose?: boolean;
}

/** Full record stored per processed event — feeds both dedup and the dashboard. */
export interface ProcessedRecord {
  eventId: string;
  processedAt: number;
  magnitude: number;
  wasMindanao: boolean;
  place: string;
  latitude: number;
  longitude: number;
  depth: number;
  url: string;
}

/** Subset of ProcessedRecord returned by the read APIs (omits internal `processedAt`). */
export interface EventLogEntry {
  id: string;
  magnitude: number;
  place: string;
  latitude: number;
  longitude: number;
  depth: number;
  url: string;
  isMindanaoPriority: boolean;
  processedAt: number;
}

export interface StoreStats {
  totalProcessed: number;
  mindanaoCount: number;
  last24hCount: number;
  lastProcessedAt: number | null;
}

interface RawRow {
  eventId: string;
  processedAt: number;
  magnitude: number;
  wasMindanao: number;
  place: string;
  latitude: number;
  longitude: number;
  depth: number;
  url: string;
}

function rowToRecord(row: RawRow): ProcessedRecord {
  return {
    eventId: row.eventId,
    processedAt: row.processedAt,
    magnitude: row.magnitude,
    wasMindanao: row.wasMindanao !== 0,
    place: row.place,
    latitude: row.latitude,
    longitude: row.longitude,
    depth: row.depth,
    url: row.url,
  };
}

function rowToLogEntry(row: RawRow): EventLogEntry {
  return {
    id: row.eventId,
    magnitude: row.magnitude,
    place: row.place,
    latitude: row.latitude,
    longitude: row.longitude,
    depth: row.depth,
    url: row.url,
    isMindanaoPriority: row.wasMindanao !== 0,
    processedAt: row.processedAt,
  };
}

/**
 * Adds any missing columns to `processed_events`. Idempotent.
 * Uses PRAGMA table_info because SQLite ALTER TABLE errors on existing columns.
 */
function migrate(db: DBType): void {
  const existingRows = db
    .prepare(`PRAGMA table_info(processed_events)`)
    .all() as Array<{ name: string }>;
  const existing = new Set(existingRows.map((r) => r.name));
  const additions: ReadonlyArray<{ name: string; ddl: string }> = [
    {
      name: "place",
      ddl: `ALTER TABLE processed_events ADD COLUMN place TEXT NOT NULL DEFAULT ''`,
    },
    {
      name: "latitude",
      ddl: `ALTER TABLE processed_events ADD COLUMN latitude REAL NOT NULL DEFAULT 0`,
    },
    {
      name: "longitude",
      ddl: `ALTER TABLE processed_events ADD COLUMN longitude REAL NOT NULL DEFAULT 0`,
    },
    {
      name: "depth",
      ddl: `ALTER TABLE processed_events ADD COLUMN depth REAL NOT NULL DEFAULT 0`,
    },
    {
      name: "url",
      ddl: `ALTER TABLE processed_events ADD COLUMN url TEXT NOT NULL DEFAULT ''`,
    },
  ];
  for (const col of additions) {
    if (!existing.has(col.name)) {
      db.exec(col.ddl);
    }
  }
}

export class DedupeStore {
  private readonly db: DBType;
  private readonly insertStmt: Statement;
  private readonly existsStmt: Statement;
  private readonly fetchStmt: Statement;
  private readonly recentStmt: Statement;
  private readonly mindanaoStmt: Statement;
  private readonly countAllStmt: Statement;
  private readonly countMindanaoStmt: Statement;
  private readonly count24hStmt: Statement;
  private readonly lastProcessedStmt: Statement;

  constructor(options: DedupeStoreOptions) {
    const path = resolve(options.dbPath);
    mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path, {
      verbose: options.verbose === true ? console.log : undefined,
    });
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = NORMAL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS processed_events (
        event_id     TEXT PRIMARY KEY,
        processed_at INTEGER NOT NULL,
        magnitude    REAL NOT NULL,
        was_mindanao INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_processed_at ON processed_events(processed_at);
      CREATE INDEX IF NOT EXISTS idx_was_mindanao ON processed_events(was_mindanao);
    `);
    migrate(this.db);

    this.insertStmt = this.db.prepare(
      `INSERT OR IGNORE INTO processed_events
         (event_id, processed_at, magnitude, was_mindanao, place, latitude, longitude, depth, url)
       VALUES
         (@eventId, @processedAt, @magnitude, @wasMindanao, @place, @latitude, @longitude, @depth, @url)`,
    );
    this.existsStmt = this.db.prepare(
      `SELECT 1 FROM processed_events WHERE event_id = ? LIMIT 1`,
    );
    this.fetchStmt = this.db.prepare(
      `SELECT event_id     AS eventId,
              processed_at AS processedAt,
              magnitude    AS magnitude,
              was_mindanao AS wasMindanao,
              place        AS place,
              latitude     AS latitude,
              longitude    AS longitude,
              depth        AS depth,
              url          AS url
       FROM processed_events
       WHERE event_id = ?`,
    );
    this.recentStmt = this.db.prepare(
      `SELECT event_id     AS eventId,
              processed_at AS processedAt,
              magnitude    AS magnitude,
              was_mindanao AS wasMindanao,
              place        AS place,
              latitude     AS latitude,
              longitude    AS longitude,
              depth        AS depth,
              url          AS url
       FROM processed_events
       ORDER BY processed_at DESC, magnitude DESC
       LIMIT ?`,
    );
    this.mindanaoStmt = this.db.prepare(
      `SELECT event_id     AS eventId,
              processed_at AS processedAt,
              magnitude    AS magnitude,
              was_mindanao AS wasMindanao,
              place        AS place,
              latitude     AS latitude,
              longitude    AS longitude,
              depth        AS depth,
              url          AS url
       FROM processed_events
       WHERE was_mindanao = 1
       ORDER BY processed_at DESC, magnitude DESC
       LIMIT ?`,
    );
    this.countAllStmt = this.db.prepare(
      `SELECT COUNT(*) AS n FROM processed_events`,
    );
    this.countMindanaoStmt = this.db.prepare(
      `SELECT COUNT(*) AS n FROM processed_events WHERE was_mindanao = 1`,
    );
    this.count24hStmt = this.db.prepare(
      `SELECT COUNT(*) AS n FROM processed_events WHERE processed_at >= ?`,
    );
    this.lastProcessedStmt = this.db.prepare(
      `SELECT MAX(processed_at) AS t FROM processed_events`,
    );
  }

  /** Returns true iff the event id has already been processed. */
  has(eventId: string): boolean {
    if (eventId.length === 0) {
      throw new Error("DedupeStore.has: eventId must be non-empty");
    }
    const row = this.existsStmt.get(eventId);
    return row !== undefined;
  }

  /**
   * Marks an event id as processed. Idempotent: if the id already
   * exists, the insert is silently ignored.
   */
  mark(record: ProcessedRecord): void {
    if (record.eventId.length === 0) {
      throw new Error("DedupeStore.mark: eventId must be non-empty");
    }
    this.insertStmt.run({
      eventId: record.eventId,
      processedAt: record.processedAt,
      magnitude: record.magnitude,
      wasMindanao: record.wasMindanao ? 1 : 0,
      place: record.place,
      latitude: record.latitude,
      longitude: record.longitude,
      depth: record.depth,
      url: record.url,
    });
  }

  /** Atomic test-and-mark: returns true if the id was newly recorded. */
  markIfNew(record: ProcessedRecord): boolean {
    if (record.eventId.length === 0) {
      throw new Error("DedupeStore.markIfNew: eventId must be non-empty");
    }
    const tx = this.db.transaction((r: ProcessedRecord): boolean => {
      if (this.has(r.eventId)) return false;
      this.mark(r);
      return true;
    });
    return tx(record);
  }

  /** Looks up a previously processed record. */
  get(eventId: string): ProcessedRecord | undefined {
    if (eventId.length === 0) {
      throw new Error("DedupeStore.get: eventId must be non-empty");
    }
    const row = this.fetchStmt.get(eventId) as RawRow | undefined;
    return row === undefined ? undefined : rowToRecord(row);
  }

  /** Returns the N most-recently-processed events, newest first. */
  recentEvents(limit: number): EventLogEntry[] {
    const clamped = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = this.recentStmt.all(clamped) as RawRow[];
    return rows.map(rowToLogEntry);
  }

  /** Returns the N most-recently-processed Mindanao-priority events, newest first. */
  mindanaoEvents(limit: number): EventLogEntry[] {
    const clamped = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = this.mindanaoStmt.all(clamped) as RawRow[];
    return rows.map(rowToLogEntry);
  }

  /** Aggregate stats for the dashboard. */
  stats(): StoreStats {
    const totalProcessed = (this.countAllStmt.get() as { n: number }).n;
    const mindanaoCount = (this.countMindanaoStmt.get() as { n: number }).n;
    const last24hCutoff = Date.now() - 24 * 60 * 60 * 1000;
    const last24hCount = (this.count24hStmt.get(last24hCutoff) as { n: number }).n;
    const lastRow = this.lastProcessedStmt.get() as { t: number | null };
    return {
      totalProcessed,
      mindanaoCount,
      last24hCount,
      lastProcessedAt: lastRow.t,
    };
  }

  /** Returns the number of stored records. */
  count(): number {
    const row = this.countAllStmt.get() as { n: number };
    return row.n;
  }

  /** Closes the underlying database handle. Safe to call multiple times. */
  close(): void {
    this.db.close();
  }
}
