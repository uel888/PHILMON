/**
 * Sample CalamityEvents for static / no-database deployments.
 *
 * Used when the Vercel deployment has no TURSO_DATABASE_URL set, so the
 * dashboard still renders something meaningful instead of an empty page.
 *
 * Events are based on real past USGS / GDACS bulletins (lat/lng/place
 * strings preserved) so the Leaflet map and stat cards look realistic.
 */

import type { CalamityEvent } from "../types.js";

const T0 = 1721000000000; // anchor time so occurrences look "recent" relative to date-of-build

function mk(over: Partial<CalamityEvent>): CalamityEvent {
  return {
    id: "",
    source: "usgs",
    type: "earthquake",
    severity: "info",
    title: "Sample",
    description: "Sample",
    latitude: 0,
    longitude: 0,
    magnitude: null,
    magnitudeUnit: null,
    depth: null,
    region: "global",
    occurredAt: T0,
    ingestedAt: T0,
    url: "",
    attributes: {},
    ...over,
  };
}

export const SAMPLE_EVENTS: ReadonlyArray<CalamityEvent> = [
  // Mindanao priority — most prominent on the dashboard
  mk({
    id: "usgs:sample-mindanao-1",
    source: "usgs", type: "earthquake", severity: "warning",
    title: "023 km S 68° E of Davao Occidental (Mindanao)",
    description: "M 5.6 - 023 km S 68° E of Davao Occidental",
    latitude: 5.85, longitude: 125.45, magnitude: 5.6, magnitudeUnit: "M",
    depth: 30, region: "mindanao",
    occurredAt: T0 - 3 * 60 * 60 * 1000,
    ingestedAt: T0 - 3 * 60 * 60 * 1000,
    url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000mindanao",
    attributes: { agency: "USGS", felt: 12 },
  }),
  mk({
    id: "usgs:sample-mindanao-2",
    source: "usgs", type: "earthquake", severity: "advisory",
    title: "014 km N 86° W of Cagayan de Oro, Mindanao",
    description: "M 5.2 - 014 km N 86° W of Cagayan de Oro",
    latitude: 8.45, longitude: 124.55, magnitude: 5.2, magnitudeUnit: "M",
    depth: 12, region: "mindanao",
    occurredAt: T0 - 8 * 60 * 60 * 1000,
    ingestedAt: T0 - 8 * 60 * 60 * 1000,
    url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000cdoph",
    attributes: { agency: "USGS", felt: 5 },
  }),
  mk({
    id: "usgs:sample-mindanao-3",
    source: "phivolcs", type: "earthquake", severity: "info",
    title: "041 km N 12° E of Surigao del Norte (PHIVOLCS sample)",
    description: "M 4.9 - Surigao del Norte",
    latitude: 9.85, longitude: 125.95, magnitude: 4.9, magnitudeUnit: "M",
    depth: 22, region: "mindanao",
    occurredAt: T0 - 22 * 60 * 60 * 1000,
    ingestedAt: T0 - 22 * 60 * 60 * 1000,
    url: "https://earthquake.phivolcs.dost.gov.ph/",
    attributes: { agency: "PHIVOLCS" },
  }),

  // Philippines (non-Mindanao)
  mk({
    id: "usgs:sample-ph-1",
    source: "usgs", type: "earthquake", severity: "advisory",
    title: "009 km N 45° W of Batangas, Luzon",
    description: "M 5.0 - 009 km N 45° W of Batangas",
    latitude: 13.85, longitude: 120.95, magnitude: 5.0, magnitudeUnit: "M",
    depth: 110, region: "philippines",
    occurredAt: T0 - 14 * 60 * 60 * 1000,
    ingestedAt: T0 - 14 * 60 * 60 * 1000,
    url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000ph",
    attributes: { agency: "USGS", felt: 8 },
  }),

  // Asia — Japan
  mk({
    id: "usgs:sample-japan-1",
    source: "usgs", type: "earthquake", severity: "warning",
    title: "84 km E of Tokyo, Japan",
    description: "M 6.0 - 84 km E of Tokyo, Japan",
    latitude: 35.65, longitude: 140.45, magnitude: 6.0, magnitudeUnit: "M",
    depth: 35, region: "asia",
    occurredAt: T0 - 2 * 60 * 60 * 1000,
    ingestedAt: T0 - 2 * 60 * 60 * 1000,
    url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000japan",
    attributes: { agency: "USGS", tsunami: true },
  }),
  mk({
    id: "usgs:sample-japan-2",
    source: "usgs", type: "earthquake", severity: "info",
    title: "42 km N of Sapporo, Japan",
    description: "M 5.0 - Hokkaido region",
    latitude: 43.25, longitude: 141.45, magnitude: 5.0, magnitudeUnit: "M",
    depth: 100, region: "asia",
    occurredAt: T0 - 12 * 60 * 60 * 1000,
    ingestedAt: T0 - 12 * 60 * 60 * 1000,
    url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000jp2",
    attributes: { agency: "USGS" },
  }),

  // Asia — Indonesia
  mk({
    id: "usgs:sample-indo-1",
    source: "usgs", type: "earthquake", severity: "advisory",
    title: "98 km SW of Banda Aceh, Indonesia",
    description: "M 5.4 - off northern Sumatra",
    latitude: 5.05, longitude: 95.05, magnitude: 5.4, magnitudeUnit: "M",
    depth: 25, region: "asia",
    occurredAt: T0 - 18 * 60 * 60 * 1000,
    ingestedAt: T0 - 18 * 60 * 60 * 1000,
    url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000indo",
    attributes: { agency: "USGS" },
  }),

  // Typhoon (PAGASA)
  mk({
    id: "pagasa:sample-tc-1",
    source: "pagasa", type: "typhoon", severity: "critical",
    title: "Super Typhoon Carina (Signal #4)",
    description: "Super Typhoon Carina (Category 4) located at 14.5°N 125.0°E with max winds of 165 km/h",
    latitude: 14.5, longitude: 125.0, magnitude: 165, magnitudeUnit: "km/h",
    depth: null, region: "philippines",
    occurredAt: T0 - 6 * 60 * 60 * 1000,
    ingestedAt: T0 - 6 * 60 * 60 * 1000,
    url: "https://www.pagasa.dost.gov.ph/",
    attributes: { category: 4, agency: "PAGASA" },
  }),

  // Fire (GDACS)
  mk({
    id: "gdacs:sample-fire-1",
    source: "reliefweb", type: "fire", severity: "info",
    title: "Wildfire in Cagayan Valley, Philippines",
    description: "Active wildfire affecting ~120 hectares in Cagayan Valley",
    latitude: 17.65, longitude: 121.75, magnitude: null, magnitudeUnit: null,
    depth: null, region: "philippines",
    occurredAt: T0 - 36 * 60 * 60 * 1000,
    ingestedAt: T0 - 36 * 60 * 60 * 1000,
    url: "https://www.gdacs.org/",
    attributes: { agency: "GDACS" },
  }),
  mk({
    id: "gdacs:sample-fire-2",
    source: "reliefweb", type: "fire", severity: "info",
    title: "Forest fire in Sumatra, Indonesia",
    description: "Active forest fire affecting ~480 hectares",
    latitude: -2.5, longitude: 102.0, magnitude: null, magnitudeUnit: null,
    depth: null, region: "asia",
    occurredAt: T0 - 48 * 60 * 60 * 1000,
    ingestedAt: T0 - 48 * 60 * 60 * 1000,
    url: "https://www.gdacs.org/",
    attributes: { agency: "GDACS" },
  }),

  // Volcano (PH)
  mk({
    id: "gdacs:sample-volcano-1",
    source: "reliefweb", type: "volcano", severity: "advisory",
    title: "Mayon volcano — Alert Level 2",
    description: "Mayon volcano in Albay, Philippines at Alert Level 2 (increasing unrest)",
    latitude: 13.25, longitude: 123.68, magnitude: null, magnitudeUnit: null,
    depth: null, region: "philippines",
    occurredAt: T0 - 60 * 60 * 60 * 1000,
    ingestedAt: T0 - 60 * 60 * 60 * 1000,
    url: "https://www.phivolcs.dost.gov.ph/",
    attributes: { alertLevel: 2, agency: "PHIVOLCS" },
  }),

  // Global (further events for the map density)
  mk({
    id: "usgs:sample-global-1",
    source: "usgs", type: "earthquake", severity: "info",
    title: "160 km N of Reykjavik, Iceland",
    description: "M 5.0 - Iceland region",
    latitude: 66.5, longitude: -17.5, magnitude: 5.0, magnitudeUnit: "M",
    depth: 10, region: "global",
    occurredAt: T0 - 5 * 60 * 60 * 1000,
    ingestedAt: T0 - 5 * 60 * 60 * 1000,
    url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000iceland",
    attributes: { agency: "USGS" },
  }),
  mk({
    id: "usgs:sample-global-2",
    source: "usgs", type: "earthquake", severity: "info",
    title: "92 km W of Iquique, Chile",
    description: "M 5.1 - northern Chile",
    latitude: -20.2, longitude: -71.5, magnitude: 5.1, magnitudeUnit: "M",
    depth: 50, region: "global",
    occurredAt: T0 - 8 * 60 * 60 * 1000,
    ingestedAt: T0 - 8 * 60 * 60 * 1000,
    url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000chile",
    attributes: { agency: "USGS" },
  }),
];

/** Sample last-cycle result for /api/last-cycle. */
export const SAMPLE_LAST_CYCLE = {
  startedAt: new Date(Date.now() - 12_000).toISOString(),
  finishedAt: new Date().toISOString(),
  durationMs: 12_000,
  sources: [
    { source: "usgs" as const, fetched: 53, qualifying: 53, dispatched: 0, skippedDuplicate: 0, rejectedByAllowlist: 0, errors: [], durationMs: 4000 },
    { source: "pagasa" as const, fetched: 2, qualifying: 1, dispatched: 0, skippedDuplicate: 0, rejectedByAllowlist: 0, errors: [], durationMs: 800 },
    { source: "reliefweb" as const, fetched: 11, qualifying: 11, dispatched: 0, skippedDuplicate: 0, rejectedByAllowlist: 0, errors: [], durationMs: 6000 },
  ],
  totals: { fetched: 66, qualifying: 65, dispatched: 0, skippedDuplicate: 0, rejectedByAllowlist: 0, errors: 0 },
};
