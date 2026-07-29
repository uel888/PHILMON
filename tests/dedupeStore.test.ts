import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InMemoryStore } from "../src/store/inMemoryStore.js";
import type { CalamityEvent } from "../src/types.js";

let store: InMemoryStore;

function makeEvent(overrides: Partial<CalamityEvent> = {}): CalamityEvent {
  return {
    id: "ev1",
    source: "usgs",
    type: "earthquake",
    severity: "warning",
    title: "Fiji region",
    description: "Fiji region",
    latitude: -18,
    longitude: 178,
    magnitude: 5.5,
    magnitudeUnit: "M",
    depth: 100,
    region: "asia",
    occurredAt: Date.now(),
    ingestedAt: Date.now(),
    url: "https://example.com",
    attributes: {},
    ...overrides,
  };
}

beforeEach(() => { store = new InMemoryStore(); });
afterEach(() => { store.clear(); });

describe("InMemoryStore", () => {
  it("starts empty", () => {
    expect(store.count()).toBe(0);
    expect(store.has("nope")).toBe(false);
  });

  it("records a new event with full payload", () => {
    store.markIfNew(makeEvent({ id: "abc" }));
    const got = store.get("abc");
    expect(got?.source).toBe("usgs");
    expect(got?.type).toBe("earthquake");
    expect(got?.region).toBe("asia");
  });

  it("markIfNew returns true the first time and false thereafter", () => {
    const ev = makeEvent({ id: "x" });
    expect(store.markIfNew(ev)).toBe(true);
    expect(store.markIfNew(ev)).toBe(false);
    expect(store.count()).toBe(1);
  });

  it("rejects empty event ids", () => {
    expect(() => store.markIfNew(makeEvent({ id: "" }))).toThrow();
    expect(() => store.has("")).toThrow();
    expect(() => store.get("")).toThrow();
  });

  it("recentEvents returns newest first and respects limit", () => {
    const now = Date.now();
    for (let i = 0; i < 5; i++) {
      store.markIfNew(makeEvent({ id: `e${i}`, ingestedAt: now - (5 - i) * 1000 }));
    }
    const recent = store.recentEvents(3);
    expect(recent.map((e) => e.id)).toEqual(["e4", "e3", "e2"]);
  });

  it("filters by type", () => {
    store.markIfNew(makeEvent({ id: "q", type: "earthquake" }));
    store.markIfNew(makeEvent({ id: "t", type: "typhoon" }));
    store.markIfNew(makeEvent({ id: "f", type: "fire" }));
    expect(store.recentEvents(10, { type: "earthquake" }).map((e) => e.id)).toEqual(["q"]);
  });

  it("filters by region", () => {
    store.markIfNew(makeEvent({ id: "m", region: "mindanao" }));
    store.markIfNew(makeEvent({ id: "g", region: "global" }));
    expect(store.recentEvents(10, { region: "mindanao" }).map((e) => e.id)).toEqual(["m"]);
  });

  it("filters by source", () => {
    store.markIfNew(makeEvent({ id: "u", source: "usgs" }));
    store.markIfNew(makeEvent({ id: "p", source: "phivolcs" }));
    expect(store.recentEvents(10, { source: "phivolcs" }).map((e) => e.id)).toEqual(["p"]);
  });

  it("stats correctly tallies total, byType, byRegion, bySource, bySeverity, last 24h", () => {
    const now = Date.now();
    store.markIfNew(makeEvent({ id: "old", ingestedAt: now - 48 * 3600 * 1000, type: "earthquake", severity: "advisory", region: "asia", source: "usgs" }));
    store.markIfNew(makeEvent({ id: "recent1", ingestedAt: now - 1000, type: "earthquake", severity: "warning", region: "mindanao", source: "usgs" }));
    store.markIfNew(makeEvent({ id: "recent2", ingestedAt: now - 500, type: "typhoon", severity: "critical", region: "philippines", source: "pagasa" }));
    const s = store.stats();
    expect(s.totalProcessed).toBe(3);
    expect(s.byType.earthquake).toBe(2);
    expect(s.byType.typhoon).toBe(1);
    expect(s.byRegion.mindanao).toBe(1);
    expect(s.byRegion.philippines).toBe(1);
    expect(s.byRegion.asia).toBe(1);
    expect(s.bySource.usgs).toBe(2);
    expect(s.bySource.pagasa).toBe(1);
    expect(s.bySeverity.warning).toBe(1);
    expect(s.bySeverity.critical).toBe(1);
    expect(s.bySeverity.advisory).toBe(1);
    expect(s.last24hCount).toBe(2);
    expect(s.lastIngestedAt).not.toBeNull();
  });
});
