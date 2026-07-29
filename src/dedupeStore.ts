/**
 * SQLite-backed deduplication + event log store.
 *
 * Stores normalized CalamityEvents keyed by a per-source composite id.
 * Provides region- and type-filtered read APIs for the dashboard.
 */

import Database, { type Database as DBType, type Statement } from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

import type {
  CalamityEvent,
  CalamityType,
  Region,
  Severity,
  SourceId,
} from "./types.js";

export interface DedupeStoreOptions {
  dbPath: string;
  verbose?: boolean;
}

export interface StoredEvent {
  id: string;
  source: SourceId;
  type: CalamityType;
  severity: Severity;
  title: string;
  description: string;
  latitude: number | null;
  longitude: number | null;
  magnitude: number | null;
  magnitudeUnit: string | null;
  depth: number | null;
  region: Region;
  occurredAt: number;
  ingestedAt: number;
  url: string;
  attributesJson: string;
}

export interface StoreStats {
  totalProcessed: number;
  byType: Record<CalamityType, number>;
  byRegion: Record<Region, number>;
  bySource: Record<SourceId, number>;
  bySeverity: Record<Severity, number>;
  last24hCount: number;
  lastIngestedAt: number | null;
}

interface RawRow {
  id: string;
  source: string;
  type: string;
  severity: string;
  title: string;
  description: string;
  latitude: number | null;
  longitude: number | null;
  magnitude: number | null;
  magnitudeUnit: string | null;
  depth: number | null;
  region: string;
  occurredAt: number;
  ingestedAt: number;
  url: string;
  attributesJson: string;
}

function toCalamityType(s: string): CalamityType {
  const allowed: ReadonlyArray<string> = [
    "earthquake", "typhoon", "volcano", "fire", "flood",
    "tsunami", "landslide", "storm", "other",
  ];
  return (allowed.includes(s) ? s : "other") as CalamityType;
}

function toRegion(s: string): Region {
  const allowed: ReadonlyArray<string> = [
    "mindanao", "philippines", "asia", "global",
  ];
  return (allowed.includes(s) ? s : "global") as Region;
}

function toSeverity(s: string): Severity {
  const allowed: ReadonlyArray<string> = [
    "info", "advisory", "warning", "critical", "catastrophic",
  ];
  return (allowed.includes(s) ? s : "advisory") as Severity;
}

function toSourceId(s: string): SourceId {
  const allowed: ReadonlyArray<string> = [
    "usgs", "phivolcs", "pagasa", "reliefweb",
  ];
  return (allowed.includes(s) ? s : "usgs") as SourceId;
}

function rowToStoredEvent(row: RawRow): StoredEvent {
  return {
    id: row.id,
    source: toSourceId(row.source),
    type: toCalamityType(row.type),
    severity: toSeverity(row.severity),
    title: row.title,
    description: row.description,
    latitude: row.latitude,
    longitude: row.longitude,
    magnitude: row.magnitude,
    magnitudeUnit: row.magnitudeUnit,
    depth: row.depth,
    region: toRegion(row.region),
    occurredAt: row.occurredAt,
    ingestedAt: row.ingestedAt,
    url: row.url,
    attributesJson: row.attributesJson,
  };
}

function eventToCalamityEvent(s: StoredEvent): CalamityEvent {
  let attributes: Record<string, string | number | boolean | null> = {};
  try {
    const parsed: unknown = JSON.parse(s.attributesJson);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      attributes = parsed as Record<string, string | number | boolean | null>;
    }
  } catch {
    /* ignore */
  }
  return {
    id: s.id,
    source: s.source,
    type: s.type,
    severity: s.severity,
    title: s.title,
    description: s.description,
    latitude: s.latitude,
    longitude: s.longitude,
    magnitude: s.magnitude,
    magnitudeUnit: s.magnitudeUnit,
    depth: s.depth,
    region: s.region,
    occurredAt: s.occurredAt,
    ingestedAt: s.ingestedAt,
    url: s.url,
    attributes,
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
    { name: "place",          ddl: "ALTER TABLE processed_events ADD COLUMN place TEXT NOT NULL DEFAULT ''" },
    { name: "latitude",       ddl: "ALTER TABLE processed_events ADD COLUMN latitude REAL" },
    { name: "longitude",      ddl: "ALTER TABLE processed_events ADD COLUMN longitude REAL" },
    { name: "depth",          ddl: "ALTER TABLE processed_events ADD COLUMN depth REAL" },
    { name: "url",            ddl: "ALTER TABLE processed_events ADD COLUMN url TEXT NOT NULL DEFAULT ''" },
    { name: "source",         ddl: "ALTER TABLE processed_events ADD COLUMN source TEXT NOT NULL DEFAULT 'usgs'" },
    { name: "type",           ddl: "ALTER TABLE processed_events ADD COLUMN type TEXT NOT NULL DEFAULT 'other'" },
    { name: "severity",       ddl: "ALTER TABLE processed_events ADD COLUMN severity TEXT NOT NULL DEFAULT 'advisory'" },
    { name: "description",    ddl: "ALTER TABLE processed_events ADD COLUMN description TEXT NOT NULL DEFAULT ''" },
    { name: "magnitude_unit", ddl: "ALTER TABLE processed_events ADD COLUMN magnitude_unit TEXT" },
    { name: "region",         ddl: "ALTER TABLE processed_events ADD COLUMN region TEXT NOT NULL DEFAULT 'global'" },
    { name: "occurred_at",    ddl: "ALTER TABLE processed_events ADD COLUMN occurred_at INTEGER NOT NULL DEFAULT 0" },
    { name: "ingested_at",    ddl: "ALTER TABLE processed_events ADD COLUMN ingested_at INTEGER NOT NULL DEFAULT 0" },
    { name: "attributes_json",ddl: "ALTER TABLE processed_events ADD COLUMN attributes_json TEXT NOT NULL DEFAULT '{}'" },
    { name: "title",          ddl: "ALTER TABLE processed_events ADD COLUMN title TEXT NOT NULL DEFAULT ''" },
  ];
  for (const col of additions) {
    if (!existing.has(col.name)) db.exec(col.ddl);
  }
}

export class DedupeStore {
  private readonly db: DBType;
  private readonly insertStmt: Statement;
  private readonly existsStmt: Statement;
  private readonly fetchStmt: Statement;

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
         (event_id, processed_at, magnitude, was_mindanao,
          source, type, severity, title, description, place,
          latitude, longitude, magnitude_unit, depth, url, region,
          occurred_at, ingested_at, attributes_json)
       VALUES
         (@eventId, @processedAt, @magnitude, @wasMindanao,
          @source, @type, @severity, @title, @description, @title,
          @latitude, @longitude, @magnitudeUnit, @depth, @url, @region,
          @occurredAt, @ingestedAt, @attributesJson)`,
    );
    this.existsStmt = this.db.prepare(
      `SELECT 1 FROM processed_events WHERE event_id = ? LIMIT 1`,
    );
    this.fetchStmt = this.db.prepare(
      `SELECT event_id       AS id,
              source         AS source,
              type           AS type,
              severity       AS severity,
              title          AS title,
              description    AS description,
              latitude       AS latitude,
              longitude      AS longitude,
              magnitude      AS magnitude,
              magnitude_unit AS magnitudeUnit,
              depth          AS depth,
              region         AS region,
              occurred_at    AS occurredAt,
              ingested_at    AS ingestedAt,
              url            AS url,
              attributes_json AS attributesJson
       FROM processed_events
       WHERE event_id = ?`,
    );
  }

  has(eventId: string): boolean {
    if (eventId.length === 0) throw new Error("eventId required");
    return this.existsStmt.get(eventId) !== undefined;
  }

  /** Atomic test-and-mark. Returns true iff the event is newly recorded. */
  markIfNew(event: CalamityEvent): boolean {
    if (event.id.length === 0) throw new Error("event.id required");
    const tx = this.db.transaction((): boolean => {
      if (this.has(event.id)) return false;
      this.insertStmt.run({
        eventId:        event.id,
        processedAt:    Date.now(),
        magnitude:      event.magnitude ?? 0,
        wasMindanao:    event.region === "mindanao" ? 1 : 0,
        source:         event.source,
        type:           event.type,
        severity:       event.severity,
        title:          event.title.slice(0, 280),
        description:    event.description.slice(0, 4000),
        latitude:       event.latitude,
        longitude:      event.longitude,
        magnitudeUnit:  event.magnitudeUnit,
        depth:          event.depth,
        url:            event.url,
        region:         event.region,
        occurredAt:     event.occurredAt,
        ingestedAt:     event.ingestedAt,
        attributesJson: JSON.stringify(event.attributes ?? {}),
      });
      return true;
    });
    return tx();
  }

  get(eventId: string): StoredEvent | undefined {
    if (eventId.length === 0) throw new Error("eventId required");
    const row = this.fetchStmt.get(eventId) as RawRow | undefined;
    return row === undefined ? undefined : rowToStoredEvent(row);
  }

  recentEvents(limit: number, filter?: {
    type?: CalamityType;
    region?: Region;
    source?: SourceId;
  }): StoredEvent[] {
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (filter?.type)   { where.push("type = ?");   params.push(filter.type); }
    if (filter?.region) { where.push("region = ?"); params.push(filter.region); }
    if (filter?.source) { where.push("source = ?"); params.push(filter.source); }
    const whereSql = where.length > 0 ? "WHERE " + where.join(" AND ") : "";
    const clamped = Math.max(1, Math.min(500, Math.floor(limit)));
    const sql = `
      SELECT event_id       AS id,
             source         AS source,
             type           AS type,
             severity       AS severity,
             title          AS title,
             description    AS description,
             latitude       AS latitude,
             longitude      AS longitude,
             magnitude      AS magnitude,
             magnitude_unit AS magnitudeUnit,
             depth          AS depth,
             region         AS region,
             occurred_at    AS occurredAt,
             ingested_at    AS ingestedAt,
             url            AS url,
             attributes_json AS attributesJson
      FROM processed_events
      ${whereSql}
      ORDER BY ingested_at DESC, occurred_at DESC
      LIMIT ?
    `;
    params.push(clamped);
    const rows = this.db.prepare(sql).all(...params) as RawRow[];
    return rows.map(rowToStoredEvent);
  }

  stats(): StoreStats {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM processed_events`).get() as { n: number }).n;
    const last24h = (this.db.prepare(`SELECT COUNT(*) AS n FROM processed_events WHERE ingested_at >= ?`).get(cutoff) as { n: number }).n;
    const lastRow = this.db.prepare(`SELECT MAX(ingested_at) AS t FROM processed_events`).get() as { t: number | null };

    const byType = {
      earthquake: 0, typhoon: 0, volcano: 0, fire: 0, flood: 0,
      tsunami: 0, landslide: 0, storm: 0, other: 0,
    } as Record<CalamityType, number>;
    const byRegion = {
      mindanao: 0, philippines: 0, asia: 0, global: 0,
    } as Record<Region, number>;
    const bySource = {
      usgs: 0, phivolcs: 0, pagasa: 0, reliefweb: 0,
    } as Record<SourceId, number>;
    const bySeverity = {
      info: 0, advisory: 0, warning: 0, critical: 0, catastrophic: 0,
    } as Record<Severity, number>;

    const buckets = this.db.prepare(
      `SELECT type, region, source, severity, COUNT(*) AS n
       FROM processed_events
       GROUP BY type, region, source, severity`,
    ).all() as Array<{ type: string; region: string; source: string; severity: string; n: number }>;
    for (const r of buckets) {
      const t = toCalamityType(r.type);
      const rg = toRegion(r.region);
      const s = toSourceId(r.source);
      const sv = toSeverity(r.severity);
      byType[t] += r.n;
      byRegion[rg] += r.n;
      bySource[s] += r.n;
      bySeverity[sv] += r.n;
    }

    return {
      totalProcessed: total,
      byType,
      byRegion,
      bySource,
      bySeverity,
      last24hCount: last24h,
      lastIngestedAt: lastRow.t,
    };
  }

  count(): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM processed_events`).get() as { n: number };
    return row.n;
  }

  close(): void {
    this.db.close();
  }
}

export { eventToCalamityEvent };
