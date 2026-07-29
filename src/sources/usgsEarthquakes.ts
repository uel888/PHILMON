/**
 * USGS earthquakes source.
 */

import {
  makeEvent,
  severityFromEarthquakeMagnitude,
  type CalamitySource,
  type SourceFetchResult,
} from "./base.js";
import type {
  CalamityEvent,
  SourceId,
  USGSFeature,
  USGSFeatureCollection,
  USGSGeometry,
  USGSProperties,
} from "../types.js";

export interface USGSSourceOptions {
  feedUrl: string;
  minMagnitude: number;
  fetchTimeoutMs: number;
  fetchImpl?: typeof fetch;
}

function isFeatureCollection(value: unknown): value is USGSFeatureCollection {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return v["type"] === "FeatureCollection" && Array.isArray(v["features"]);
}

function isFeature(value: unknown): value is USGSFeature {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    v["type"] === "Feature" &&
    typeof v["id"] === "string" &&
    typeof v["properties"] === "object" &&
    v["properties"] !== null &&
    typeof v["geometry"] === "object" &&
    v["geometry"] !== null
  );
}

function isGeometry(value: unknown): value is USGSGeometry {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    v["type"] === "Point" &&
    Array.isArray(v["coordinates"]) &&
    v["coordinates"].length >= 2 &&
    typeof v["coordinates"][0] === "number" &&
    typeof v["coordinates"][1] === "number"
  );
}

export class USGSEarthquakesSource implements CalamitySource {
  readonly id: SourceId = "usgs";
  readonly displayName = "USGS Earthquakes";
  readonly description: string;
  private readonly minMagnitude: number;
  private readonly feedUrl: string;
  private readonly fetchTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: USGSSourceOptions) {
    if (options.minMagnitude <= 0) {
      throw new Error("USGSEarthquakesSource: minMagnitude must be > 0");
    }
    this.minMagnitude = options.minMagnitude;
    this.feedUrl = options.feedUrl;
    this.fetchTimeoutMs = options.fetchTimeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.description = `USGS GeoJSON feed (global, M4.5+ / week, post-filtered to M≥${options.minMagnitude})`;
  }

  async fetch(): Promise<SourceFetchResult> {
    const start = Date.now();
    const errors: string[] = [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.fetchTimeoutMs);

    try {
      const response = await this.fetchImpl(this.feedUrl, {
        method: "GET",
        headers: { Accept: "application/geo+json,application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        errors.push(`USGS HTTP ${response.status} ${response.statusText}`);
        return empty(this.id, errors, Date.now() - start);
      }
      const body = (await response.json()) as unknown;
      if (!isFeatureCollection(body)) {
        errors.push("USGS payload is not a FeatureCollection");
        return empty(this.id, errors, Date.now() - start);
      }

      const events: CalamityEvent[] = [];
      for (const f of body.features) {
        if (!isFeature(f) || !isGeometry(f.geometry)) continue;
        const ev = this.normalize(f);
        if (ev !== null) events.push(ev);
      }
      return {
        source: this.id,
        fetched: body.features.length,
        qualifying: events.length,
        events,
        errors,
        durationMs: Date.now() - start,
      };
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
      return empty(this.id, errors, Date.now() - start);
    } finally {
      clearTimeout(timer);
    }
  }

  private normalize(f: USGSFeature): CalamityEvent | null {
    const props: USGSProperties = f.properties;
    const mag = props.mag;
    if (typeof mag !== "number" || !Number.isFinite(mag)) return null;
    if (mag < this.minMagnitude) return null;

    const [lng, lat, depthRaw] = f.geometry.coordinates;
    const depth = typeof depthRaw === "number" && Number.isFinite(depthRaw) ? depthRaw : null;
    const time = typeof props.time === "number" ? props.time : Date.now();
    const place = typeof props.place === "string" ? props.place : "Unknown location";
    const url = typeof props.url === "string" ? props.url : "";

    return makeEvent({
      id: `usgs:${f.id}`,
      source: this.id,
      type: "earthquake",
      severity: severityFromEarthquakeMagnitude(mag),
      title: place,
      description: typeof props.title === "string" ? props.title : place,
      latitude: lat,
      longitude: lng,
      magnitude: mag,
      magnitudeUnit: "M",
      depth,
      occurredAt: time,
      url,
      attributes: {
        felt: props.felt,
        tsunami: props.tsunami === 1,
        sig: props.sig,
        status: props.status,
      },
    });
  }
}

function empty(
  source: SourceId,
  errors: string[],
  durationMs: number,
): SourceFetchResult {
  return { source, fetched: 0, qualifying: 0, events: [], errors, durationMs };
}
