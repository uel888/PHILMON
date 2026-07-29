/**
 * USGS GeoJSON feed client.
 *
 * Fetches the configured feed URL with a bounded timeout and parses
 * the response into typed `USGSFeature[]` arrays. Network failures
 * and malformed payloads are surfaced as thrown errors; the caller
 * (calamityService) is responsible for retry/backoff decisions.
 */

import type {
  NormalizedEvent,
  USGSFeature,
  USGSFeatureCollection,
  USGSGeometry,
  USGSProperties,
} from "./types.js";
import { isMindanaoPriority } from "./mindanaoDetector.js";

export interface USGSClientOptions {
  feedUrl: string;
  fetchTimeoutMs: number;
  /** Override for tests; defaults to global `fetch`. */
  fetchImpl?: typeof fetch;
}

export class USGSFetchError extends Error {
  constructor(
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = "USGSFetchError";
  }
}

export class USGSParseError extends Error {
  constructor(
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = "USGSParseError";
  }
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

export class USGSClient {
  private readonly feedUrl: string;
  private readonly fetchTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: USGSClientOptions) {
    this.feedUrl = options.feedUrl;
    this.fetchTimeoutMs = options.fetchTimeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /** Performs the network request and returns parsed USGS features. */
  async fetchFeatures(signal?: AbortSignal): Promise<USGSFeature[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.fetchTimeoutMs);
    const onExternalAbort = (): void => controller.abort();
    signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const response = await this.fetchImpl(this.feedUrl, {
        method: "GET",
        headers: { Accept: "application/geo+json,application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new USGSFetchError(`USGS feed responded ${response.status} ${response.statusText}`);
      }
      const body = (await response.json()) as unknown;
      if (!isFeatureCollection(body)) {
        throw new USGSParseError("USGS payload is not a FeatureCollection");
      }
      const features: USGSFeature[] = [];
      for (const f of body.features) {
        if (isFeature(f) && isGeometry(f.geometry)) {
          features.push(f);
        }
      }
      return features;
    } catch (err) {
      if (err instanceof USGSFetchError || err instanceof USGSParseError) throw err;
      throw new USGSFetchError(
        `Network error while contacting USGS: ${(err as Error).message}`,
        err,
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onExternalAbort);
    }
  }
}

/**
 * Normalizes a USGS feature into the internal event shape and applies
 * the Mindanao priority detector. Throws on missing critical fields.
 */
export function normalizeFeature(
  feature: USGSFeature,
  minMagnitude: number,
): NormalizedEvent | null {
  const props: USGSProperties = feature.properties;
  const mag = props.mag;
  if (typeof mag !== "number" || !Number.isFinite(mag)) return null;
  if (mag < minMagnitude) return null;

  const [lng, lat, depthRaw] = feature.geometry.coordinates;
  const depth = typeof depthRaw === "number" && Number.isFinite(depthRaw) ? depthRaw : 0;
  const time = typeof props.time === "number" ? props.time : Date.now();
  const place = typeof props.place === "string" ? props.place : "Unknown location";
  const url = typeof props.url === "string" ? props.url : "";

  const isMindanaoPriorityFlag = isMindanaoPriority({
    latitude: lat,
    longitude: lng,
    place: props.place,
    title: props.title,
  });

  return {
    id: feature.id,
    magnitude: mag,
    place,
    time,
    latitude: lat,
    longitude: lng,
    depth,
    url,
    isMindanaoPriority: isMindanaoPriorityFlag,
  };
}
