/**
 * Source adapter framework.
 *
 * Every PHILMON data source (USGS, PHIVOLCS, PAGASA, ReliefWeb) implements
 * the same `CalamitySource` interface so the orchestrator can iterate
 * sources uniformly. Each source is responsible for:
 *   1. Fetching its own data feed (HTTP + parse + runtime validate)
 *   2. Normalizing into `CalamityEvent`s (typed, with region + severity)
 *   3. Returning a `SourceFetchResult` with the events + raw counts
 *
 * Sources fail INDEPENDENTLY — a PHIVOLCS outage does not block USGS.
 */

import type {
  CalamityEvent,
  Region,
  Severity,
  SourceId,
} from "../types.js";
import { classifyRegion } from "../region.js";

export interface SourceFetchResult {
  source: SourceId;
  fetched: number;
  qualifying: number;
  events: CalamityEvent[];
  errors: string[];
  durationMs: number;
}

export interface CalamitySource {
  readonly id: SourceId;
  readonly displayName: string;
  /** Human-readable description for the dashboard "Sources" panel. */
  readonly description: string;
  /**
   * Fetch + parse + normalize events from this source. Should never throw —
   * return errors via the `errors` array so other sources continue.
   */
  fetch(): Promise<SourceFetchResult>;
}

/**
 * Severity escalation based on event magnitude / intensity.
 * Each source can override per-type rules; the helpers below are sensible
 * defaults for the most common types.
 */
export function severityFromEarthquakeMagnitude(mag: number | null): Severity {
  if (mag === null || !Number.isFinite(mag)) return "advisory";
  if (mag >= 8.0) return "catastrophic";
  if (mag >= 7.0) return "critical";
  if (mag >= 6.0) return "warning";
  if (mag >= 5.5) return "advisory";
  return "info";
}

export function severityFromTyphoonCategory(cat: number | null): Severity {
  if (cat === null || !Number.isFinite(cat)) return "advisory";
  if (cat >= 5) return "catastrophic";   // Super Typhoon
  if (cat >= 4) return "critical";
  if (cat >= 3) return "warning";
  if (cat >= 1) return "advisory";
  return "info";                            // Tropical Depression
}

export function severityFromGeneric(level: number | null): Severity {
  if (level === null || !Number.isFinite(level)) return "advisory";
  if (level >= 5) return "catastrophic";
  if (level >= 4) return "critical";
  if (level >= 3) return "warning";
  if (level >= 2) return "advisory";
  return "info";
}

/**
 * Compose a region-aware, severity-tagged CalamityEvent.
 * Shared by every source's normalizer.
 */
export function makeEvent(input: {
  id: string;
  source: SourceId;
  type: CalamityEvent["type"];
  severity: Severity;
  title: string;
  description: string;
  latitude: number | null;
  longitude: number | null;
  magnitude: number | null;
  magnitudeUnit: string | null;
  depth: number | null;
  occurredAt: number;
  url: string;
  attributes?: Record<string, string | number | boolean | null>;
}): CalamityEvent {
  const region: Region = classifyRegion({
    latitude: input.latitude,
    longitude: input.longitude,
    place: input.title,
    description: input.description,
  });
  return {
    id: input.id,
    source: input.source,
    type: input.type,
    severity: input.severity,
    title: input.title,
    description: input.description,
    latitude: input.latitude,
    longitude: input.longitude,
    magnitude: input.magnitude,
    magnitudeUnit: input.magnitudeUnit,
    depth: input.depth,
    region,
    occurredAt: input.occurredAt,
    ingestedAt: Date.now(),
    url: input.url,
    attributes: input.attributes ?? {},
  };
}
