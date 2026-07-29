/**
 * Shared type definitions for the PHILMON calamity aggregator.
 *
 * PHILMON is a multi-source, multi-type, multi-region monitoring platform.
 * The Telegram "Calamity Notifier" is one feature among many. This file
 * defines the union of types that flow through the system.
 */

// ---------- Calamity taxonomy ----------

export type CalamityType =
  | "earthquake"
  | "typhoon"
  | "volcano"
  | "fire"
  | "flood"
  | "tsunami"
  | "landslide"
  | "storm"
  | "other";

export const ALL_CALAMITY_TYPES: ReadonlyArray<CalamityType> = [
  "earthquake",
  "typhoon",
  "volcano",
  "fire",
  "flood",
  "tsunami",
  "landslide",
  "storm",
  "other",
];

export function isCalamityType(value: string): value is CalamityType {
  return (ALL_CALAMITY_TYPES as ReadonlyArray<string>).includes(value);
}

export type Region =
  | "mindanao"
  | "philippines"
  | "asia"
  | "global";

export const ALL_REGIONS: ReadonlyArray<Region> = [
  "mindanao",
  "philippines",
  "asia",
  "global",
];

export type Severity =
  | "info"
  | "advisory"
  | "warning"
  | "critical"
  | "catastrophic";

export const ALL_SEVERITIES: ReadonlyArray<Severity> = [
  "info",
  "advisory",
  "warning",
  "critical",
  "catastrophic",
];

export function severityRank(s: Severity): number {
  switch (s) {
    case "info":         return 0;
    case "advisory":     return 1;
    case "warning":      return 2;
    case "critical":     return 3;
    case "catastrophic": return 4;
  }
}

// ---------- Source taxonomy ----------

export type SourceId =
  | "usgs"
  | "phivolcs"
  | "pagasa"
  | "reliefweb";

export const ALL_SOURCE_IDS: ReadonlyArray<SourceId> = [
  "usgs",
  "phivolcs",
  "pagasa",
  "reliefweb",
];

// ---------- Internal normalized CalamityEvent ----------

export interface CalamityEvent {
  /** Stable per-source id (USGS id, PHIVOLCS event id, PAGASA bulletin id, etc.). */
  id: string;
  source: SourceId;
  type: CalamityType;
  severity: Severity;
  /** Short headline suitable for Telegram + dashboard table. */
  title: string;
  /** Longer, more detailed description. */
  description: string;
  /** Optional geographic coordinates (degrees). */
  latitude: number | null;
  longitude: number | null;
  /** Magnitude (for earthquakes) or wind speed km/h (for typhoons) or generic "size" indicator. */
  magnitude: number | null;
  /** Magnitude unit, e.g. "M", "km/h", "ha". Null if not applicable. */
  magnitudeUnit: string | null;
  /** Depth (km) for earthquakes; null otherwise. */
  depth: number | null;
  /** Region classification. */
  region: Region;
  /** Event epoch time in ms. */
  occurredAt: number;
  /** Ingestion time (when PHILMON stored it). May differ from occurredAt for advisories. */
  ingestedAt: number;
  /** Canonical external URL. */
  url: string;
  /** Optional structured payload for type-specific rendering. */
  attributes: Record<string, string | number | boolean | null>;
}

// ---------- Per-type normalized types ----------

export interface USGSFeature {
  type: "Feature";
  id: string;
  properties: USGSProperties;
  geometry: USGSGeometry;
}

export interface USGSProperties {
  mag: number | null;
  place: string | null;
  time: number | null;
  updated: number | null;
  url: string | null;
  title: string | null;
  felt: number | null;
  tsunami: number;
  sig: number;
  type: string;
  depth: number | null;
  detail: string;
  status: string;
}

export interface USGSGeometry {
  type: "Point";
  coordinates: [number, number, number?];
}

export interface USGSFeatureCollection {
  type: "FeatureCollection";
  metadata: {
    generated: number;
    url: string;
    title: string;
    api: string;
    count: number;
  };
  features: USGSFeature[];
}

// ---------- Cycle + dispatch result types ----------

export interface DispatchResult {
  chatId: string;
  ok: boolean;
  error?: string;
}

export interface SourceCycleResult {
  source: SourceId;
  fetched: number;
  qualifying: number;
  dispatched: number;
  skippedDuplicate: number;
  rejectedByAllowlist: number;
  errors: string[];
  durationMs: number;
}

export interface CycleResult {
  startedAt: number;
  finishedAt: number;
  sources: SourceCycleResult[];
  totals: {
    fetched: number;
    qualifying: number;
    dispatched: number;
    skippedDuplicate: number;
    rejectedByAllowlist: number;
    errors: number;
  };
}
