/**
 * Mindanao priority detector.
 *
 * An event is flagged as Mindanao-priority when EITHER:
 *   (a) its epicenter falls within the Mindanao bounding box
 *       Lat: 5.0N..10.0N, Lng: 121.5E..126.8E, OR
 *   (b) its place/title mentions any of the configured keywords
 *       (case-insensitive): Mindanao, Davao, Surigao, Cotabato, Zamboanga.
 *
 * Keyword fallback handles USGS's tendency to label offshore or
 * region-boundary events by their nearest named place rather than
 * precise coordinates.
 */

export interface MindanaoBoundingBox {
  readonly minLatitude: number;
  readonly maxLatitude: number;
  readonly minLongitude: number;
  readonly maxLongitude: number;
}

export const DEFAULT_MINDANAO_BBOX: MindanaoBoundingBox = Object.freeze({
  minLatitude: 5.0,
  maxLatitude: 10.0,
  minLongitude: 121.5,
  maxLongitude: 126.8,
});

export const DEFAULT_MINDANAO_KEYWORDS: ReadonlyArray<string> = Object.freeze([
  "Mindanao",
  "Davao",
  "Surigao",
  "Cotabato",
  "Zamboanga",
]);

export function isInsideBoundingBox(
  latitude: number,
  longitude: number,
  bbox: MindanaoBoundingBox = DEFAULT_MINDANAO_BBOX,
): boolean {
  return (
    latitude >= bbox.minLatitude &&
    latitude <= bbox.maxLatitude &&
    longitude >= bbox.minLongitude &&
    longitude <= bbox.maxLongitude
  );
}

export function containsKeyword(
  haystacks: ReadonlyArray<string | null | undefined>,
  keywords: ReadonlyArray<string> = DEFAULT_MINDANAO_KEYWORDS,
): boolean {
  const needles = keywords.map((k) => k.toLowerCase());
  for (const hay of haystacks) {
    if (typeof hay !== "string" || hay.length === 0) continue;
    const lower = hay.toLowerCase();
    for (const needle of needles) {
      if (lower.includes(needle)) return true;
    }
  }
  return false;
}

export function isMindanaoPriority(input: {
  latitude: number;
  longitude: number;
  place: string | null;
  title: string | null;
  bbox?: MindanaoBoundingBox;
  keywords?: ReadonlyArray<string>;
}): boolean {
  if (isInsideBoundingBox(input.latitude, input.longitude, input.bbox)) {
    return true;
  }
  return containsKeyword(
    [input.place, input.title],
    input.keywords,
  );
}
