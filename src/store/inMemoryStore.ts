/**
 * In-memory event store for tests + dev fallback.
 *
 * Implements the same surface as LibsqlStore (markIfNew, recentEvents,
 * stats, etc.) using a Map. Non-persistent — restarting the process
 * wipes data. Use LibsqlStore for production.
 */

import type {
  CalamityEvent,
  CalamityType,
  Region,
  Severity,
  SourceId,
} from "../types.js";
import type { StoredEvent, StoreStats } from "./libsqlStore.js";

const ALL_TYPES: ReadonlyArray<CalamityType> = [
  "earthquake", "typhoon", "volcano", "fire", "flood",
  "tsunami", "landslide", "storm", "other",
];
const ALL_REGIONS: ReadonlyArray<Region> = [
  "mindanao", "philippines", "asia", "global",
];
const ALL_SOURCES: ReadonlyArray<SourceId> = [
  "usgs", "phivolcs", "pagasa", "reliefweb",
];
const ALL_SEVERITIES: ReadonlyArray<Severity> = [
  "info", "advisory", "warning", "critical", "catastrophic",
];

function eventToStored(e: CalamityEvent): StoredEvent {
  return {
    id: e.id,
    source: e.source,
    type: e.type,
    severity: e.severity,
    title: e.title,
    description: e.description,
    latitude: e.latitude,
    longitude: e.longitude,
    magnitude: e.magnitude,
    magnitudeUnit: e.magnitudeUnit,
    depth: e.depth,
    region: e.region,
    occurredAt: e.occurredAt,
    ingestedAt: e.ingestedAt,
    url: e.url,
    attributesJson: JSON.stringify(e.attributes ?? {}),
  };
}

export class InMemoryStore {
  private readonly map = new Map<string, StoredEvent>();

  has(eventId: string): boolean {
    if (eventId.length === 0) throw new Error("eventId required");
    return this.map.has(eventId);
  }

  markIfNew(event: CalamityEvent): boolean {
    if (event.id.length === 0) throw new Error("event.id required");
    if (this.map.has(event.id)) return false;
    this.map.set(event.id, eventToStored(event));
    return true;
  }

  get(eventId: string): StoredEvent | undefined {
    if (eventId.length === 0) throw new Error("eventId required");
    return this.map.get(eventId);
  }

  recentEvents(limit: number, filter?: {
    type?: CalamityType;
    region?: Region;
    source?: SourceId;
  }): StoredEvent[] {
    let out = Array.from(this.map.values());
    if (filter?.type)   out = out.filter((e) => e.type === filter.type);
    if (filter?.region) out = out.filter((e) => e.region === filter.region);
    if (filter?.source) out = out.filter((e) => e.source === filter.source);
    out.sort((a, b) => b.ingestedAt - a.ingestedAt || b.occurredAt - a.occurredAt);
    return out.slice(0, Math.max(1, Math.min(500, Math.floor(limit))));
  }

  stats(): StoreStats {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const all = Array.from(this.map.values());
    const last24hCount = all.filter((e) => e.ingestedAt >= cutoff).length;
    const lastIngestedAt = all.reduce((m, e) => Math.max(m, e.ingestedAt), 0) || null;
    const byType = Object.fromEntries(ALL_TYPES.map((k) => [k, 0])) as Record<CalamityType, number>;
    const byRegion = Object.fromEntries(ALL_REGIONS.map((k) => [k, 0])) as Record<Region, number>;
    const bySource = Object.fromEntries(ALL_SOURCES.map((k) => [k, 0])) as Record<SourceId, number>;
    const bySeverity = Object.fromEntries(ALL_SEVERITIES.map((k) => [k, 0])) as Record<Severity, number>;
    for (const e of all) {
      byType[e.type] += 1;
      byRegion[e.region] += 1;
      bySource[e.source] += 1;
      bySeverity[e.severity] += 1;
    }
    return { totalProcessed: all.length, byType, byRegion, bySource, bySeverity, last24hCount, lastIngestedAt };
  }

  count(): number { return this.map.size; }
  clear(): void { this.map.clear(); }
  close(): void { /* no-op */ }
}
