/**
 * GDACS disasters source.
 *
 * Global Disaster Alert and Coordination System (https://www.gdacs.org/)
 * publishes a free, public RSS feed of worldwide disasters. No
 * authentication required. Coverage:
 *   - Earthquakes (M4.0+)
 *   - Tropical Cyclones (active storms globally)
 *   - Floods
 *   - Volcanoes
 *   - Droughts
 *   - Forest Fires
 *
 * The RSS uses geo:lat / geo:long extensions and encodes event type +
 * severity (Green / Orange / Red) in the title. We parse these and
 * normalize into CalamityEvents.
 *
 * Replacement for the ReliefWeb source (which requires a registered
 * appname) and the PHIVOLCS source (which serves JS-loaded data only).
 */

import {
  makeEvent,
  severityFromGeneric,
  type CalamitySource,
  type SourceFetchResult,
} from "./base.js";
import type { CalamityEvent, CalamityType, Severity, SourceId } from "../types.js";

export interface GDACSSourceOptions {
  feedUrl: string;
  /** ISO 3166-1 alpha-2 country codes to include (lowercase). */
  countries: ReadonlyArray<string>;
  /** Max items to keep after filtering. */
  limit: number;
  fetchTimeoutMs: number;
  fetchImpl?: typeof fetch;
}

const GDACS_TYPE_MAP: Record<string, CalamityType> = {
  earthquake: "earthquake",
  "tropical cyclone": "typhoon",
  cyclone: "typhoon",
  flood: "flood",
  volcano: "volcano",
  "volcanic eruption": "volcano",
  "forest fire": "fire",
  fire: "fire",
  drought: "other",
};

const COLOR_TO_SEVERITY: Record<string, Severity> = {
  green: "info",
  orange: "warning",
  red: "critical",
};

interface ParsedItem {
  guid: string;
  title: string;
  link: string;
  description: string;
  pubDate: number;
  lat: number | null;
  lng: number | null;
  color: Severity | null;
  type: CalamityType;
}

function stripHtml(s: string): string {
  return s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function parseGdacsXml(xml: string, opts: { countries: ReadonlyArray<string>; limit: number }): ParsedItem[] {
  const out: ParsedItem[] = [];
  const items = xml.match(/<item[\s\S]*?<\/item>/gi) || [];
  const allowedCountries = opts.countries.map((c) => c.toLowerCase());

  for (const itemHtml of items) {
    const titleMatch = itemHtml.match(/<title>([\s\S]*?)<\/title>/i);
    if (!titleMatch) continue;
    const title = stripHtml(titleMatch[1]);

    // Extract type from "TYPE COLOR ... in COUNTRY"
    const typeMatch = title.match(
      /^(green|orange|red)\s+(earthquake|tropical cyclone|cyclone|flood|volcano|volcanic eruption|forest fire|fire|drought)/i,
    );
    if (!typeMatch) continue;
    const color = (COLOR_TO_SEVERITY[typeMatch[1].toLowerCase()] ?? null);
    const typeStr = typeMatch[2].toLowerCase();
    const type = GDACS_TYPE_MAP[typeStr] ?? "other";

    // Country filter
    if (allowedCountries.length > 0) {
      const countryMatch = title.match(/\sin\s+([A-Z][a-zA-Z\s]+?)(?:\s\d|$)/);
      if (countryMatch) {
        const countryName = countryMatch[1].trim().toLowerCase();
        const ok = allowedCountries.some((c) => {
          if (c.length === 2) {
            // We don't have a country map; match by name prefix fallback
            return countryName.startsWith(c);
          }
          return countryName.includes(c.toLowerCase());
        });
        if (!ok) continue;
      }
    }

    const linkMatch = itemHtml.match(/<link>([\s\S]*?)<\/link>/i);
    const descMatch = itemHtml.match(/<description>([\s\S]*?)<\/description>/i);
    const pubMatch = itemHtml.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
    const guidMatch = itemHtml.match(/<guid[^>]*>([\s\S]*?)<\/guid>/i);

    const latMatch = itemHtml.match(/<geo:lat>([\s\S]*?)<\/geo:lat>/i);
    const lngMatch = itemHtml.match(/<geo:long>([\s\S]*?)<\/geo:long>/i);

    const lat = latMatch ? Number.parseFloat(latMatch[1]) : NaN;
    const lng = lngMatch ? Number.parseFloat(lngMatch[1]) : NaN;

    const pub = pubMatch ? Date.parse(pubMatch[1].trim()) : NaN;

    out.push({
      guid: guidMatch ? guidMatch[1].trim() : title,
      title,
      link: linkMatch ? stripHtml(linkMatch[1]) : "",
      description: descMatch ? stripHtml(descMatch[1]) : title,
      pubDate: Number.isFinite(pub) ? pub : Date.now(),
      lat: Number.isFinite(lat) ? lat : null,
      lng: Number.isFinite(lng) ? lng : null,
      color,
      type,
    });

    if (out.length >= opts.limit) break;
  }
  return out;
}

export class GDACSDisastersSource implements CalamitySource {
  readonly id: SourceId = "reliefweb" as SourceId; // keep id for backward-compat label "reliefweb"
  // (we still expose as a separate conceptual source via displayName)
  readonly displayName = "GDACS Disasters";
  readonly description = "UN GDACS global disaster alerts (earthquakes, cyclones, floods, volcanoes, fires)";

  private readonly feedUrl: string;
  private readonly countries: ReadonlyArray<string>;
  private readonly limit: number;
  private readonly fetchTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GDACSSourceOptions) {
    if (options.countries.length === 0) {
      throw new Error("GDACS: at least one country is required");
    }
    if (options.limit <= 0) {
      throw new Error("GDACS: limit must be > 0");
    }
    this.feedUrl = options.feedUrl;
    this.countries = options.countries;
    this.limit = options.limit;
    this.fetchTimeoutMs = options.fetchTimeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async fetch(): Promise<SourceFetchResult> {
    const start = Date.now();
    const errors: string[] = [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.fetchTimeoutMs);

    try {
      const response = await this.fetchImpl(this.feedUrl, {
        method: "GET",
        headers: { Accept: "application/rss+xml,application/xml,text/xml" },
        signal: controller.signal,
      });
      if (!response.ok) {
        errors.push(`GDACS HTTP ${response.status} ${response.statusText}`);
        return empty(this.id, errors, Date.now() - start);
      }
      const xml = await response.text();
      const items = parseGdacsXml(xml, { countries: this.countries, limit: this.limit });
      const events: CalamityEvent[] = items.map((it) => {
        // Extract magnitude from title (e.g. "Magnitude 5.6M, Depth:10km")
        const magMatch = it.title.match(/Magnitude\s+([0-9.]+)/i);
        const depthMatch = it.title.match(/Depth[:\s]+([0-9.]+)\s*(km)?/i);
        const magnitude = magMatch ? Number.parseFloat(magMatch[1]) : null;
        const depth = depthMatch ? Number.parseFloat(depthMatch[1]) : null;
        return makeEvent({
          id: `gdacs:${it.guid}`,
          source: "reliefweb" as SourceId, // reuse id; displayName differentiates
          type: it.type,
          severity: it.color ?? severityFromGeneric(null),
          title: it.title,
          description: it.description,
          latitude: it.lat,
          longitude: it.lng,
          magnitude,
          magnitudeUnit: magMatch ? "M" : null,
          depth,
          occurredAt: it.pubDate,
          url: it.link,
          attributes: {
            alertColor: it.color,
            agency: "GDACS",
          },
        });
      });
      return {
        source: this.id,
        fetched: events.length,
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
