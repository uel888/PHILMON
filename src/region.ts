/**
 * Geographic region classification.
 *
 * Used by every source to tag an event with one of four regions:
 *   - mindanao    : the southern Philippines
 *   - philippines : the entire Philippine archipelago (includes Mindanao)
 *   - asia        : anywhere in Asia (includes Philippines)
 *   - global      : anywhere in the world
 *
 * Inputs may be a (lat, lng) pair, a free-text place/title string, or both.
 * The classifier is conservative — if the place string mentions "Mindanao"
 * or a Mindanao city, it tags as `mindanao` even if the coordinates don't
 * fall inside the bounding box (USGS often labels offshore events with the
 * nearest named place).
 */

import type { Region } from "./types.js";

export const MINDANAO_BBOX = Object.freeze({
  minLatitude: 5.0,
  maxLatitude: 10.0,
  minLongitude: 121.5,
  maxLongitude: 126.8,
});

export const PHILIPPINES_BBOX = Object.freeze({
  minLatitude: 4.5,
  maxLatitude: 21.5,
  minLongitude: 116.0,
  maxLongitude: 127.0,
});

export const ASIA_BBOX = Object.freeze({
  minLatitude: -15.0,
  maxLatitude: 60.0,
  minLongitude: 60.0,
  maxLongitude: 155.0,
});

const MINDANAO_KEYWORDS = [
  "mindanao",
  "davao",
  "surigao",
  "cotabato",
  "zamboanga",
  "cagayan de oro",
  "general santos",
  "butuan",
  "iligan",
  "bukidnon",
  "lanao",
];

const PHILIPPINES_KEYWORDS = [
  "philippines",
  "luzon",
  "visayas",
  "manila",
  "quezon",
  "cebu",
  "palawan",
  "baguio",
  "legazpi",
  "mayon",
  "taal",
  "kanlaon",
  "bulusan",
  "pampanga",
  "leyte",
  "samar",
  "bohol",
  "mindoro",
  "panay",
];

const ASIA_KEYWORDS = [
  "indonesia",
  "japan",
  "taiwan",
  "china",
  "vietnam",
  "thailand",
  "malaysia",
  "myanmar",
  "burma",
  "korea",
  "india",
  "pakistan",
  "bangladesh",
  "cambodia",
  "laos",
  "philippines",
  "brunei",
  "papua",
  "tonga",
  "fiji",
  "samoa",
  "vanuatu",
  "solomon",
];

function bboxContains(
  lat: number,
  lng: number,
  bbox: { minLatitude: number; maxLatitude: number; minLongitude: number; maxLongitude: number },
): boolean {
  return (
    lat >= bbox.minLatitude &&
    lat <= bbox.maxLatitude &&
    lng >= bbox.minLongitude &&
    lng <= bbox.maxLongitude
  );
}

function textContainsAny(haystack: string, needles: ReadonlyArray<string>): boolean {
  const h = haystack.toLowerCase();
  for (const n of needles) {
    if (h.includes(n)) return true;
  }
  return false;
}

/**
 * Classify a (lat, lng, place-text) tuple into a Region.
 * The classifier cascades from most-specific to least-specific:
 *   mindanao → philippines → asia → global
 */
export function classifyRegion(input: {
  latitude: number | null;
  longitude: number | null;
  place?: string | null;
  title?: string | null;
  description?: string | null;
}): Region {
  const text = [input.place, input.title, input.description]
    .filter((s): s is string => typeof s === "string" && s.length > 0)
    .join(" · ");

  // 1. Mindanao — bbox OR text
  if (typeof input.latitude === "number" && typeof input.longitude === "number") {
    if (bboxContains(input.latitude, input.longitude, MINDANAO_BBOX)) return "mindanao";
  }
  if (text.length > 0 && textContainsAny(text, MINDANAO_KEYWORDS)) return "mindanao";

  // 2. Philippines — bbox OR text
  if (typeof input.latitude === "number" && typeof input.longitude === "number") {
    if (bboxContains(input.latitude, input.longitude, PHILIPPINES_BBOX)) return "philippines";
  }
  if (text.length > 0 && textContainsAny(text, PHILIPPINES_KEYWORDS)) return "philippines";

  // 3. Asia — bbox OR text
  if (typeof input.latitude === "number" && typeof input.longitude === "number") {
    if (bboxContains(input.latitude, input.longitude, ASIA_BBOX)) return "asia";
  }
  if (text.length > 0 && textContainsAny(text, ASIA_KEYWORDS)) return "asia";

  return "global";
}
