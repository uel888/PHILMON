import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DedupeStore, eventToCalamityEvent } from "../src/dedupeStore.js";
import type { CalamityEvent } from "../src/types.js";

let dir: string;
let store: DedupeStore;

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

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "calamity-dedupe-"));
  store = new DedupeStore({ dbPath: join(dir, "test.db") });
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("DedupeStore", () => {
  it("records a new event with full payload", () => {
    store.markIfNew(makeEvent({ id: "abc" }));
    const got = store.get("abc");
    expect(got?.source).toBe("usgs");
    expect(got?.type).toBe("earthquake");
    expect(got?.region).toBe("asia");
    const ev = eventToCalamityEvent(got!);
    expect(ev.title).toBe("Fiji region");
  });

  it("markIfNew returns true the first time and false thereafter", () => {
    const ev = makeEvent({ id: "x" });
    expect(store.markIfNew(ev)).toBe(true);
    expect(store.markIfNew(ev)).toBe(false);
    expect(store.count()).toBe(1);
  });

  it("rejects empty event ids", () => {
    expect(() => store.has("")).toThrow();
    expect(() => store.get("")).toThrow();
    expect(() => store.markIfNew(makeEvent({ id: "" }))).toThrow();
  });

  it("survives reopening (state is persisted to disk)", () => {
    store.markIfNew(makeEvent({ id: "persist" }));
    store.close();
    const reopened = new DedupeStore({ dbPath: join(dir, "test.db") });
    expect(reopened.has("persist")).toBe(true);
    expect(reopened.get("persist")?.title).toBe("Fiji region");
    reopened.close();
  });

  it("recentEvents returns newest first and respects limit", () => {
    const now = Date.now();
    for (let i = 0; i < 5; i++) {
      store.markIfNew(makeEvent({ id: `e${i}`, ingestedAt: now - (5 - i) * 1000 }));
    }
    const recent = store.recentEvents(3);
    expect(recent).toHaveLength(3);
    expect(recent.map((e) => e.id)).toEqual(["e4", "e3", "e2"]);
  });

  it("filters by type", () => {
    store.markIfNew(makeEvent({ id: "q", type: "earthquake" }));
    store.markIfNew(makeEvent({ id: "t", type: "typhoon" }));
    store.markIfNew(makeEvent({ id: "f", type: "fire" }));
    const eqs = store.recentEvents(10, { type: "earthquake" });
    expect(eqs.map((e) => e.id)).toEqual(["q"]);
  });

  it("filters by region", () => {
    store.markIfNew(makeEvent({ id: "m", region: "mindanao" }));
    store.markIfNew(makeEvent({ id: "g", region: "global" }));
    const mindanao = store.recentEvents(10, { region: "mindanao" });
    expect(mindanao.map((e) => e.id)).toEqual(["m"]);
  });

  it("filters by source", () => {
    store.markIfNew(makeEvent({ id: "u", source: "usgs" }));
    store.markIfNew(makeEvent({ id: "p", source: "phivolcs" }));
    const ph = store.recentEvents(10, { source: "phivolcs" });
    expect(ph.map((e) => e.id)).toEqual(["p"]);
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
    expect(s.lastIngestedAt).toBeGreaterThan(now - 2000);
  });

  it("migrates an existing legacy DB that lacks the new columns", () => {
    const Database = require("better-sqlite3");
    const raw = new Database(join(dir, "legacy.db"));
    raw.exec(`
      CREATE TABLE processed_events (
        event_id TEXT PRIMARY KEY,
        processed_at INTEGER NOT NULL,
        magnitude REAL NOT NULL,
        was_mindanao INTEGER NOT NULL DEFAULT 0
      );
    `);
    raw.prepare(
      `INSERT INTO processed_events (event_id, processed_at, magnitude, was_mindanao)
       VALUES (?, ?, ?, ?)`,
    ).run("legacy1", Date.now(), 6.1, 1);
    raw.close();

    const upgraded = new DedupeStore({ dbPath: join(dir, "legacy.db") });
    expect(upgraded.has("legacy1")).toBe(true);
    upgraded.close();
  });
});
