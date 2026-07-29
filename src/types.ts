/**
 * Shared type definitions for the Calamity Notifier service.
 *
 * These types model the USGS GeoJSON feed v1.0 schema and the internal
 * normalized event format used by the rest of the service.
 */

// ---------- USGS GeoJSON schema (subset) ----------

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
  // GeoJSON spec: coordinates are [longitude, latitude, depth(km)]
  coordinates: [number, number, number?];
}

// ---------- Internal normalized types ----------

export interface NormalizedEvent {
  /** USGS event id (used as the dedup primary key). */
  id: string;
  /** Earthquake magnitude. */
  magnitude: number;
  /** Human-readable place description from USGS. */
  place: string;
  /** Event epoch time in ms. */
  time: number;
  /** Latitude in decimal degrees. */
  latitude: number;
  /** Longitude in decimal degrees. */
  longitude: number;
  /** Depth in km. */
  depth: number;
  /** USGS detail URL. */
  url: string;
  /** Whether this event triggered the Mindanao priority header. */
  isMindanaoPriority: boolean;
}

// ---------- Result types ----------

export interface DispatchResult {
  chatId: string;
  ok: boolean;
  error?: string;
}

export interface CycleResult {
  fetched: number;
  qualifying: number;
  dispatched: number;
  skippedDuplicate: number;
  rejectedByAllowlist: number;
  errors: string[];
}
