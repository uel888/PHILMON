import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DedupeStore, type ProcessedRecord } from "../src/dedupeStore.js";

let dir: string;
let store: DedupeStore;

const sample = (overrides: Partial<ProcessedRecord> = {}): ProcessedRecord => ({
  eventId: "ev1",
  processedAt: Date.now(),
  magnitude: 5.5,
  wasMindanao: false,
  place: "Fiji region",
  latitude: -18,
  longitude: 178,
  depth: 100,
  url: "https://example.com",
  ...overrides,
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "calamity-dedupe-"));
  store = new DedupeStore({ dbPath: join(dir, "test.db") });
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("DedupeStore", () => {
  it("starts empty", () => {
    expect(store.count()).toBe(0);
    expect(store.has("nope")).toBe(false);
    expect(store.recentEvents(10)).toEqual([]);
    expect(store.mindanaoEvents(10)).toEqual([]);
    expect(store.stats()).toEqual({
      totalProcessed: 0,
      mindanaoCount: 0,
      last24hCount: 0,
      lastProcessedAt: null,
    });
  });

  it("records a new event with full payload", () => {
    store.mark(sample({ eventId: "abc" }));
    const rec = store.get("abc");
    expect(rec?.place).toBe("Fiji region");
    expect(rec?.latitude).toBe(-18);
    expect(rec?.wasMindanao).toBe(false);
  });

  it("markIfNew returns true the first time and false thereafter", () => {
    const rec = sample({ eventId: "x" });
    expect(store.markIfNew(rec)).toBe(true);
    expect(store.markIfNew(rec)).toBe(false);
    expect(store.count()).toBe(1);
  });

  it("preserves the wasMindanao flag as boolean", () => {
    store.mark(sample({ eventId: "m", wasMindanao: true }));
    expect(store.get("m")?.wasMindanao).toBe(true);
  });

  it("survives reopening (state is persisted to disk)", () => {
    store.mark(sample({ eventId: "persist" }));
    store.close();
    const reopened = new DedupeStore({ dbPath: join(dir, "test.db") });
    expect(reopened.has("persist")).toBe(true);
    expect(reopened.get("persist")?.place).toBe("Fiji region");
    reopened.close();
  });

  it("rejects empty event ids", () => {
    expect(() => store.mark(sample({ eventId: "" }))).toThrow();
    expect(() => store.has("")).toThrow();
    expect(() => store.get("")).toThrow();
  });

  it("recentEvents returns newest first and respects limit", () => {
    const now = Date.now();
    for (let i = 0; i < 5; i++) {
      store.mark(sample({ eventId: `e${i}`, processedAt: now - (5 - i) * 1000 }));
    }
    const recent = store.recentEvents(3);
    expect(recent).toHaveLength(3);
    expect(recent.map((e) => e.id)).toEqual(["e4", "e3", "e2"]);
  });

  it("mindanaoEvents returns only Mindanao-flagged rows", () => {
    const now = Date.now();
    store.mark(sample({ eventId: "a", processedAt: now - 4000, wasMindanao: true }));
    store.mark(sample({ eventId: "b", processedAt: now - 3000, wasMindanao: false }));
    store.mark(sample({ eventId: "c", processedAt: now - 2000, wasMindanao: true }));
    const list = store.mindanaoEvents(10);
    expect(list.map((e) => e.id)).toEqual(["c", "a"]);
    expect(list.every((e) => e.isMindanaoPriority)).toBe(true);
  });

  it("stats correctly tallies total, Mindanao, and last 24h", () => {
    const now = Date.now();
    store.mark(sample({ eventId: "old", processedAt: now - 48 * 3600 * 1000, wasMindanao: false }));
    store.mark(sample({ eventId: "recent1", processedAt: now - 1000, wasMindanao: true }));
    store.mark(sample({ eventId: "recent2", processedAt: now - 500, wasMindanao: true }));
    const stats = store.stats();
    expect(stats.totalProcessed).toBe(3);
    expect(stats.mindanaoCount).toBe(2);
    expect(stats.last24hCount).toBe(2);
    expect(stats.lastProcessedAt).toBeGreaterThan(now - 2000);
  });

  it("migrates an existing DB that lacks the new columns", () => {
    // Simulate an old-schema DB: open with raw better-sqlite3 and
    // create the legacy schema, then close without using DedupeStore.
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

    // Now open with DedupeStore; migration must add columns and the
    // existing row must remain readable with empty-string defaults.
    const upgraded = new DedupeStore({ dbPath: join(dir, "legacy.db") });
    const rec = upgraded.get("legacy1");
    expect(rec?.magnitude).toBe(6.1);
    expect(rec?.place).toBe("");
    expect(rec?.latitude).toBe(0);
    upgraded.close();
  });
});
