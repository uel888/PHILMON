/**
 * PAGASA tropical cyclone (typhoon) source.
 *
 * Philippine Atmospheric, Geophysical and Astronomical Services
 * Administration (PAGASA) publishes tropical cyclone bulletins as
 * RSS/Atom feeds. We parse the feed and normalize each active storm
 * into a CalamityEvent tagged type=typhoon.
 *
 * Primary endpoint: https://www.pagasa.dost.gov.ph/tropical-cyclone-bulletin
 *
 * Many government feeds change layout; this source degrades silently
 * to "0 events" if parsing fails and the orchestrator logs the error.
 */

import {
  makeEvent,
  severityFromTyphoonCategory,
  type CalamitySource,
  type SourceFetchResult,
} from "./base.js";
import type { CalamityEvent, SourceId } from "../types.js";

export interface PAGASATyphoonsSourceOptions {
  feedUrl: string;
  fetchTimeoutMs: number;
  fetchImpl?: typeof fetch;
}

interface ParsedStorm {
  id: string;
  name: string;
  category: number | null;
  maxWindKmh: number | null;
  centerLat: number | null;
  centerLng: number | null;
  movement: string;
  description: string;
  issuedAt: number;
  url: string;
}

function stripCdata(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
}

function stripHtml(s: string): string {
  return s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Parse an RSS 2.0 feed of tropical cyclone advisories.
 * Tolerant: skips items missing critical fields.
 */
function parseRss(xml: string, baseUrl: string): ParsedStorm[] {
  const out: ParsedStorm[] = [];
  const itemRe = /<item[\s\S]*?<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[0];

    const title = firstMatch(block, /<title[\s\S]*?>([\s\S]*?)<\/title>/i);
    const link = firstMatch(block, /<link[\s\S]*?>([\s\S]*?)<\/link>/i);
    const desc = firstMatch(block, /<description[\s\S]*?>([\s\S]*?)<\/description>/i);
    const pubDate = firstMatch(block, /<pubDate[\s\S]*?>([\s\S]*?)<\/pubDate>/i);
    const guid = firstMatch(block, /<guid[\s\S]*?>([\s\S]*?)<\/guid>/i);

    if (!title) continue;
    const titleText = stripHtml(stripCdata(title));
    const descText = desc ? stripHtml(stripCdata(desc)) : "";

    // Storm id: prefer guid, else link, else hash of title.
    const rawId = guid ? stripCdata(guid) : link ? stripCdata(link) : titleText;
    if (!rawId) continue;

    // Extract wind / category / coords from desc + title (best-effort).
    const wind = extractMaxWind(descText) ?? extractMaxWind(titleText);
    const cat = extractCategory(descText) ?? extractCategory(titleText);
    const coords = extractCoords(descText);
    const movement = extractMovement(descText);

    const issuedAt = pubDate ? Date.parse(stripCdata(pubDate)) : Date.now();

    out.push({
      id: `pagasa:${rawId}`,
      name: titleText,
      category: cat,
      maxWindKmh: wind,
      centerLat: coords?.lat ?? null,
      centerLng: coords?.lng ?? null,
      movement,
      description: descText || titleText,
      issuedAt: Number.isFinite(issuedAt) ? issuedAt : Date.now(),
      url: link ? stripCdata(link) : baseUrl,
    });
  }
  return out;
}

function firstMatch(s: string, re: RegExp): string | null {
  const m = re.exec(s);
  return m && m[1] !== undefined ? m[1] : null;
}

function extractMaxWind(s: string): number | null {
  // Common patterns: "max winds of 185 km/h", "185 kph", "185 km/h"
  const m = s.match(/(\d{2,3})\s*(km\/h|kph|kmh|knots?|kt)\b/i);
  if (!m) return null;
  const n = Number.parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  if (/kt|knot/i.test(m[2])) return Math.round(n * 1.852);
  return n;
}

function extractCategory(s: string): number | null {
  // PAGASA-style: "Typhoon (Category 5)", "Super Typhoon", "Tropical Depression"
  const cat = s.match(/category\s*(\d)/i);
  if (cat) return Number.parseInt(cat[1], 10);
  if (/super typhoon/i.test(s)) return 5;
  if (/typhoon/i.test(s)) return 3;
  if (/severe tropical storm/i.test(s)) return 2;
  if (/tropical storm/i.test(s)) return 1;
  if (/tropical depression/i.test(s)) return 0;
  return null;
}

function extractMovement(s: string): string {
  const m = s.match(/(?:moving|movement)[^.]{0,60}/i);
  return m ? m[0].trim() : "";
}

function extractCoords(s: string): { lat: number; lng: number } | null {
  // Patterns: "at 12.5°N 125.0°E", "12.5N 125.0E", "located at 12.5°N, 125.0°E"
  const m = s.match(
    /(\d{1,3}(?:\.\d+)?)\s*°?\s*([NS])[ ,]+(\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])/i,
  );
  if (!m) return null;
  const lat = parseFloat(m[1]) * (m[2].toUpperCase() === "S" ? -1 : 1);
  const lng = parseFloat(m[3]) * (m[4].toUpperCase() === "W" ? -1 : 1);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

export class PAGASATyphoonsSource implements CalamitySource {
  readonly id: SourceId = "pagasa";
  readonly displayName = "PAGASA Tropical Cyclones";
  readonly description = "Philippine tropical cyclone bulletins (typhoons active in PAR)";

  constructor(private readonly options: PAGASATyphoonsSourceOptions) {}

  async fetch(): Promise<SourceFetchResult> {
    const start = Date.now();
    const errors: string[] = [];
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.fetchTimeoutMs);

    try {
      const response = await fetchImpl(this.options.feedUrl, {
        method: "GET",
        headers: { Accept: "application/rss+xml,application/xml,text/xml" },
        signal: controller.signal,
      });
      if (!response.ok) {
        errors.push(`PAGASA HTTP ${response.status} ${response.statusText}`);
        return empty(this.id, errors, Date.now() - start);
      }
      const xml = await response.text();
      const storms = parseRss(xml, this.options.feedUrl);
      const events: CalamityEvent[] = storms.map((s) =>
        makeEvent({
          id: s.id,
          source: this.id,
          type: "typhoon",
          severity: severityFromTyphoonCategory(s.category),
          title: s.name,
          description: s.description,
          latitude: s.centerLat,
          longitude: s.centerLng,
          magnitude: s.maxWindKmh,
          magnitudeUnit: s.maxWindKmh !== null ? "km/h" : null,
          depth: null,
          occurredAt: s.issuedAt,
          url: s.url,
          attributes: {
            category: s.category,
            movement: s.movement,
            agency: "PAGASA",
          },
        }),
      );
      return {
        source: this.id,
        fetched: storms.length,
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
}

function empty(
  source: SourceId,
  errors: string[],
  durationMs: number,
): SourceFetchResult {
  return { source, fetched: 0, qualifying: 0, events: [], errors, durationMs };
}
