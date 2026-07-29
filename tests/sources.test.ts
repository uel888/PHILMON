import { describe, expect, it, vi } from "vitest";
import { USGSEarthquakesSource } from "../src/sources/usgsEarthquakes.js";
import { PAGASATyphoonsSource } from "../src/sources/pagasaTyphoons.js";
import { GDACSDisastersSource } from "../src/sources/gdacsDisasters.js";

import fixture from "./fixtures/usgs-sample.json" with { type: "json" };

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("USGSEarthquakesSource", () => {
  it("filters by minMagnitude and tags region", async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse(fixture)));
    const s = new USGSEarthquakesSource({
      feedUrl: "https://example.test/feed.geojson",
      minMagnitude: 5.0,
      fetchTimeoutMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const result = await s.fetch();
    expect(result.errors).toHaveLength(0);
    expect(result.fetched).toBe(6);
    expect(result.qualifying).toBe(4);
    const evs = result.events;
    expect(evs.every((e) => e.type === "earthquake")).toBe(true);
    const mindanao = evs.filter((e) => e.region === "mindanao");
    expect(mindanao.length).toBeGreaterThan(0);
  });
  it("returns errors gracefully on HTTP failure", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("oops", { status: 503 }));
    const s = new USGSEarthquakesSource({
      feedUrl: "https://example.test/feed.geojson",
      minMagnitude: 5.0,
      fetchTimeoutMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const result = await s.fetch();
    expect(result.errors[0]).toMatch(/HTTP 503/);
    expect(result.events).toEqual([]);
  });
});

describe("PAGASATyphoonsSource", () => {
  it("parses an RSS feed and tags typhoon events", async () => {
    const xml = `<?xml version="1.0"?>
      <rss version="2.0"><channel>
        <title>PAGASA Tropical Cyclone Bulletins</title>
        <item>
          <title>Tropical Cyclone Wind Signal No. 5 - Super Typhoon Carina</title>
          <link>https://www.pagasa.dost.gov.ph/bulletin/12345</link>
          <description>Super Typhoon Carina (Category 5) located at 14.5N 125.0E with max winds of 185 km/h moving West Northwest at 25 km/h.</description>
          <pubDate>Mon, 15 Jul 2024 10:30:00 +0800</pubDate>
          <guid>https://www.pagasa.dost.gov.ph/bulletin/12345</guid>
        </item>
        <item>
          <title>Weather Advisory: Light to moderate rains</title>
          <link>https://www.pagasa.dost.gov.ph/advisory/67890</link>
          <description>Light to moderate rainshowers expected over Eastern Visayas and Mindanao.</description>
          <pubDate>Mon, 15 Jul 2024 11:00:00 +0800</pubDate>
          <guid>https://www.pagasa.dost.gov.ph/advisory/67890</guid>
        </item>
      </channel></rss>`;
    const fetchMock = vi.fn().mockResolvedValue(new Response(xml, { status: 200, headers: { "Content-Type": "application/rss+xml" } }));
    const s = new PAGASATyphoonsSource({
      feedUrl: "https://example.test/pagasa.xml",
      fetchTimeoutMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const result = await s.fetch();
    expect(result.qualifying).toBe(2);
    const carina = result.events.find((e) => e.title.includes("Carina"))!;
    expect(carina).toBeDefined();
    expect(carina.type).toBe("typhoon");
    expect(carina.severity).toBe("catastrophic");
    expect(carina.magnitude).toBe(185);
    expect(carina.magnitudeUnit).toBe("km/h");
    expect(carina.attributes["category"]).toBe(5);
    expect(carina.latitude).toBeCloseTo(14.5);
    expect(carina.longitude).toBeCloseTo(125);
  });
});

describe("GDACSDisastersSource", () => {
  it("parses an RSS feed and tags multi-type events", async () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <rss version="2.0" xmlns:geo="http://www.w3.org/2003/01/geo/wgs_pos#">
        <channel>
          <title>GDACS</title>
          <item>
            <title>Orange earthquake (Magnitude 6.8M, Depth:10km) in Philippines 28/07/2026</title>
            <link>https://www.gdacs.org/report.aspx?eventtype=EQ&amp;eventid=100</link>
            <description>Earthquake felt in Mindanao and Visayas.</description>
            <pubDate>Tue, 28 Jul 2026 08:25:19 GMT</pubDate>
            <guid>gdacs-100</guid>
            <geo:lat>7.5</geo:lat>
            <geo:long>125.5</geo:long>
          </item>
          <item>
            <title>Red tropical cyclone (Cat 5) in Philippines 28/07/2026</title>
            <link>https://www.gdacs.org/report.aspx?eventtype=TC&amp;eventid=101</link>
            <description>Super Typhoon Carina approaching.</description>
            <pubDate>Tue, 28 Jul 2026 09:00:00 GMT</pubDate>
            <guid>gdacs-101</guid>
            <geo:lat>14.0</geo:lat>
            <geo:long>125.0</geo:long>
          </item>
          <item>
            <title>Green flood in Indonesia 28/07/2026</title>
            <link>https://www.gdacs.org/report.aspx?eventtype=FL&amp;eventid=102</link>
            <description>Riverine flooding in Java.</description>
            <pubDate>Tue, 28 Jul 2026 10:00:00 GMT</pubDate>
            <guid>gdacs-102</guid>
          </item>
          <item>
            <title>Green earthquake in Mongolia 28/07/2026</title>
            <link>https://www.gdacs.org/report.aspx?eventtype=EQ&amp;eventid=103</link>
            <description>Should be filtered out by country list.</description>
            <pubDate>Tue, 28 Jul 2026 10:00:00 GMT</pubDate>
            <guid>gdacs-103</guid>
          </item>
        </channel>
      </rss>`;
    const fetchMock = vi.fn().mockResolvedValue(new Response(xml, { status: 200, headers: { "Content-Type": "application/rss+xml" } }));
    const s = new GDACSDisastersSource({
      feedUrl: "https://example.test/gdacs.xml",
      countries: ["philippines", "indonesia"],
      limit: 100,
      fetchTimeoutMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const result = await s.fetch();
    // 3 items should survive the country filter (Mongolia is filtered out)
    expect(result.qualifying).toBe(3);
    const eq = result.events.find((e) => e.type === "earthquake")!;
    expect(eq.severity).toBe("warning");
    expect(eq.magnitude).toBe(6.8);
    expect(eq.region).toBe("mindanao");
    const tc = result.events.find((e) => e.type === "typhoon")!;
    expect(tc.severity).toBe("critical");
    expect(tc.region).toBe("philippines");
    const fl = result.events.find((e) => e.type === "flood")!;
    expect(fl.severity).toBe("info");
    expect(fl.region).toBe("asia"); // Indonesia falls under ASIA_BBOX
  });
  it("returns empty result on HTTP failure without throwing", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("oops", { status: 500 }));
    const s = new GDACSDisastersSource({
      feedUrl: "https://example.test/gdacs.xml",
      countries: ["philippines"], limit: 10, fetchTimeoutMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const result = await s.fetch();
    expect(result.errors[0]).toMatch(/HTTP 500/);
    expect(result.events).toEqual([]);
  });
});
