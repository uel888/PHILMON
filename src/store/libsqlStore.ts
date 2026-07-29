/**
 * libsql/Turso-backed event store.
 *
 * Uses `@libsql/client` so the same code works against:
 *   - A local file (during dev): `file:./data/calamity.db`
 *   - Turso (in production / on Vercel): provided via env vars
 *
 * Schema mirrors the previous better-sqlite3 version. Queries use
 * standard SQL so no behavioral change between drivers.
 */

import { createClient, type Client } from "@libsql/client";
import type {
  CalamityEvent,
  CalamityType,
  Region,
  Severity,
  SourceId,
} from "../types.js";

export interface LibsqlStoreOptions {
  url: string;
  authToken?: string;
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

const ALLOWED_TYPES = ["earthquake", "typhoon", "volcano", "fire", "flood",
  "tsunami", "landslide", "storm", "other"] as const;
const ALLOWED_REGIONS = ["mindanao", "philippines", "asia", "global"] as const;
const ALLOWED_SOURCES = ["usgs", "phivolcs", "pagasa", "reliefweb"] as const;
const ALLOWED_SEVERITIES = ["info", "advisory", "warning", "critical", "catastrophic"] as const;

function asType(s: string): CalamityType {
  return (ALLOWED_TYPES as ReadonlyArray<string>).includes(s) ? (s as CalamityType) : "other";
}
function asRegion(s: string): Region {
  return (ALLOWED_REGIONS as ReadonlyArray<string>).includes(s) ? (s as Region) : "global";
}
function asSourceId(s: string): SourceId {
  return (ALLOWED_SOURCES as ReadonlyArray<string>).includes(s) ? (s as SourceId) : "usgs";
}
function asSeverity(s: string): Severity {
  return (ALLOWED_SEVERITIES as ReadonlyArray<string>).includes(s) ? (s as Severity) : "advisory";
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

function rowToStored(row: RawRow): StoredEvent {
  return {
    id: row.id,
    source: asSourceId(row.source),
    type: asType(row.type),
    severity: asSeverity(row.severity),
    title: row.title,
    description: row.description,
    latitude: row.latitude,
    longitude: row.longitude,
    magnitude: row.magnitude,
    magnitudeUnit: row.magnitudeUnit,
    depth: row.depth,
    region: asRegion(row.region),
    occurredAt: row.occurredAt,
    ingestedAt: row.ingestedAt,
    url: row.url,
    attributesJson: row.attributesJson,
  };
}

const SCHEMA_DDL = `
  CREATE TABLE IF NOT EXISTS processed_events (
    event_id        TEXT PRIMARY KEY,
    processed_at    INTEGER NOT NULL,
    magnitude       REAL NOT NULL,
    was_mindanao    INTEGER NOT NULL DEFAULT 0,
    source          TEXT NOT NULL DEFAULT 'usgs',
    type            TEXT NOT NULL DEFAULT 'other',
    severity        TEXT NOT NULL DEFAULT 'advisory',
    title           TEXT NOT NULL DEFAULT '',
    description     TEXT NOT NULL DEFAULT '',
    place           TEXT NOT NULL DEFAULT '',
    latitude        REAL,
    longitude       REAL,
    magnitude_unit  TEXT,
    depth           REAL,
    url             TEXT NOT NULL DEFAULT '',
    region          TEXT NOT NULL DEFAULT 'global',
    occurred_at     INTEGER NOT NULL DEFAULT 0,
    ingested_at     INTEGER NOT NULL DEFAULT 0,
    attributes_json TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_processed_at ON processed_events(processed_at);
  CREATE INDEX IF NOT EXISTS idx_was_mindanao ON processed_events(was_mindanao);
`;

export class LibsqlStore {
  private client: Client;
  private initPromise: Promise<void>;

  constructor(opts: LibsqlStoreOptions) {
    const cfg: { url: string; authToken?: string } = { url: opts.url };
  if (opts.authToken !== undefined) cfg.authToken = opts.authToken;
  this.client = createClient(cfg);
    this.initPromise = this.client.execute(SCHEMA_DDL).then(() => undefined);
  }

  /** Wait for schema initialization to complete. */
  async ready(): Promise<void> {
    await this.initPromise;
  }

  async close(): Promise<void> {
    await this.client.close();
  }

  async has(eventId: string): Promise<boolean> {
    if (eventId.length === 0) throw new Error("eventId required");
    await this.ready();
    const r = await this.client.execute({
      sql: "SELECT 1 AS x FROM processed_events WHERE event_id = ? LIMIT 1",
      args: [eventId],
    });
    return r.rows.length > 0;
  }

  /** Atomic test-and-mark. Returns true iff the event is newly recorded. */
  async markIfNew(event: CalamityEvent): Promise<boolean> {
    if (event.id.length === 0) throw new Error("event.id required");
    await this.ready();
    if (await this.has(event.id)) return false;
    await this.client.execute({
      sql: `INSERT OR IGNORE INTO processed_events
              (event_id, processed_at, magnitude, was_mindanao,
               source, type, severity, title, description, place,
               latitude, longitude, magnitude_unit, depth, url, region,
               occurred_at, ingested_at, attributes_json)
            VALUES
              (?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
               ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        event.id,
        Date.now(),
        event.magnitude ?? 0,
        event.region === "mindanao" ? 1 : 0,
        event.source,
        event.type,
        event.severity,
        event.title.slice(0, 280),
        event.description.slice(0, 4000),
        event.title.slice(0, 280),
        event.latitude,
        event.longitude,
        event.magnitudeUnit,
        event.depth,
        event.url,
        event.region,
        event.occurredAt,
        event.ingestedAt,
        JSON.stringify(event.attributes ?? {}),
      ],
    });
    return true;
  }

  async get(eventId: string): Promise<StoredEvent | undefined> {
    if (eventId.length === 0) throw new Error("eventId required");
    await this.ready();
    const r = await this.client.execute({
      sql: `SELECT event_id       AS id,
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
      args: [eventId],
    });
    if (r.rows.length === 0) return undefined;
    return rowToStored(r.rows[0] as unknown as RawRow);
  }

  async recentEvents(limit: number, filter?: {
    type?: CalamityType;
    region?: Region;
    source?: SourceId;
  }): Promise<StoredEvent[]> {
    await this.ready();
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (filter?.type)   { where.push("type = ?");   args.push(filter.type); }
    if (filter?.region) { where.push("region = ?"); args.push(filter.region); }
    if (filter?.source) { where.push("source = ?"); args.push(filter.source); }
    const whereSql = where.length > 0 ? "WHERE " + where.join(" AND ") : "";
    const clamped = Math.max(1, Math.min(500, Math.floor(limit)));
    args.push(clamped);
    const r = await this.client.execute({
      sql: `SELECT event_id       AS id,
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
            LIMIT ?`,
      args,
    });
    return (r.rows as unknown as RawRow[]).map(rowToStored);
  }

  async stats(): Promise<StoreStats> {
    await this.ready();
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const totalRow = await this.client.execute("SELECT COUNT(*) AS n FROM processed_events");
    const total = Number(totalRow.rows[0]?.n ?? 0);
    const last24Row = await this.client.execute({
      sql: "SELECT COUNT(*) AS n FROM processed_events WHERE ingested_at >= ?",
      args: [cutoff],
    });
    const last24hCount = Number(last24Row.rows[0]?.n ?? 0);
    const lastRow = await this.client.execute("SELECT MAX(ingested_at) AS t FROM processed_events");
    const lastIngestedAt = (lastRow.rows[0]?.t as number | null) ?? null;

    const buckets = await this.client.execute(
      `SELECT type, region, source, severity, COUNT(*) AS n
       FROM processed_events GROUP BY type, region, source, severity`,
    );
    const byType = Object.fromEntries(ALLOWED_TYPES.map((k) => [k, 0])) as Record<CalamityType, number>;
    const byRegion = Object.fromEntries(ALLOWED_REGIONS.map((k) => [k, 0])) as Record<Region, number>;
    const bySource = Object.fromEntries(ALLOWED_SOURCES.map((k) => [k, 0])) as Record<SourceId, number>;
    const bySeverity = Object.fromEntries(ALLOWED_SEVERITIES.map((k) => [k, 0])) as Record<Severity, number>;
    for (const row of buckets.rows as unknown as Array<{ type: string; region: string; source: string; severity: string; n: number }>) {
      byType[asType(row.type)] += Number(row.n);
      byRegion[asRegion(row.region)] += Number(row.n);
      bySource[asSourceId(row.source)] += Number(row.n);
      bySeverity[asSeverity(row.severity)] += Number(row.n);
    }
    return { totalProcessed: total, byType, byRegion, bySource, bySeverity, last24hCount, lastIngestedAt };
  }

  async count(): Promise<number> {
    await this.ready();
    const r = await this.client.execute("SELECT COUNT(*) AS n FROM processed_events");
    return Number(r.rows[0]?.n ?? 0);
  }
}
