import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CalamityService } from "../src/calamityService.js";
import { DedupeStore } from "../src/dedupeStore.js";
import { TelegramNotifier } from "../src/telegramNotifier.js";
import { USGSClient } from "../src/usgsClient.js";
import type { USGSFeatureCollection } from "../src/types.js";

import fixture from "./fixtures/usgs-sample.json" with { type: "json" };

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    statusText: "OK",
    headers: { "Content-Type": "application/json" },
  });
}

describe("CalamityService end-to-end", () => {
  let dir: string;
  let dedupe: DedupeStore;
  // We use mockImplementation so a FRESH Response is built on every
  // call (a Response body can only be consumed once).
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "calamity-svc-"));
    dedupe = new DedupeStore({ dbPath: join(dir, "svc.db") });
    fetchMock = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse(fixture)));
  });

  afterEach(() => {
    dedupe.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("filters to M>=5.0, flags Mindanao events, dedupes, and dispatches", async () => {
    const usgs = new USGSClient({
      feedUrl: "https://example.test/feed.geojson",
      fetchTimeoutMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const notifier = new TelegramNotifier({
      botToken: "TEST",
      allowlist: new Set(["111"]),
      fetchImpl: vi.fn().mockImplementation(() =>
        Promise.resolve(jsonResponse({ ok: true, result: { message_id: 1 } })),
      ) as unknown as typeof fetch,
    });

    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const service = new CalamityService({
      usgs,
      notifier,
      dedupe,
      minMagnitude: 5.0,
      logger,
    });

    const first = await service.runOnce();
    expect(first.fetched).toBe(6); // all features in fixture
    // Qualifying: us7000mind1 (M6.2), us7000mind2 (M5.8), us7000fiji (M7.1),
    //             us7000zamb (M5.4)  => 4. us7000low1 (M4.2) and us7000nonum (null mag) excluded.
    expect(first.qualifying).toBe(4);
    expect(first.dispatched).toBe(4); // 1 allowlisted id * 4 events
    expect(first.skippedDuplicate).toBe(0);
    expect(first.rejectedByAllowlist).toBe(0);
    expect(first.errors).toHaveLength(0);

    // Second run: every id is in dedupe, nothing dispatched.
    const second = await service.runOnce();
    expect(second.qualifying).toBe(4);
    expect(second.dispatched).toBe(0);
    expect(second.skippedDuplicate).toBe(4);
  });

  it("counts rejected-by-allowlist without throwing", async () => {
    const usgs = new USGSClient({
      feedUrl: "https://example.test/feed.geojson",
      fetchTimeoutMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const failingFetch = vi.fn().mockImplementation(
      () =>
        Promise.resolve(
          new Response("forbidden", { status: 403, statusText: "Forbidden" }),
        ),
    ) as unknown as typeof fetch;
    const notifier = new TelegramNotifier({
      botToken: "TEST",
      allowlist: new Set(["111"]),
      fetchImpl: failingFetch,
    });
    const service = new CalamityService({
      usgs,
      notifier,
      dedupe,
      minMagnitude: 5.0,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    const result = await service.runOnce();
    expect(result.qualifying).toBe(4);
    expect(result.dispatched).toBe(0);
    expect(result.rejectedByAllowlist).toBe(4);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it("records a USGS fetch failure in the cycle result without throwing", async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error("ECONNREFUSED")));
    const usgs = new USGSClient({
      feedUrl: "https://example.test/feed.geojson",
      fetchTimeoutMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const notifier = new TelegramNotifier({
      botToken: "TEST",
      allowlist: new Set(["111"]),
      fetchImpl: vi.fn() as unknown as typeof fetch,
    });
    const service = new CalamityService({
      usgs,
      notifier,
      dedupe,
      minMagnitude: 5.0,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    const result = await service.runOnce();
    expect(result.fetched).toBe(0);
    expect(result.qualifying).toBe(0);
    expect(result.dispatched).toBe(0);
    expect(result.errors[0]).toMatch(/fetch: /);
  });

  it("does not dispatch events below the configured magnitude threshold", async () => {
    const minimal: USGSFeatureCollection = {
      type: "FeatureCollection",
      metadata: { generated: 0, url: "", title: "", api: "", count: 1 },
      features: [
        {
          type: "Feature",
          id: "below",
          properties: {
            mag: 4.9,
            place: "Mindanao",
            time: 0,
            updated: 0,
            url: "",
            title: "",
            felt: null,
            tsunami: 0,
            sig: 0,
            type: "earthquake",
            depth: 0,
            detail: "",
            status: "automatic",
          },
          geometry: { type: "Point", coordinates: [124.0, 7.0, 0] },
        },
      ],
    };
    const usgs = new USGSClient({
      feedUrl: "https://example.test/feed.geojson",
      fetchTimeoutMs: 1000,
      fetchImpl: vi
        .fn()
        .mockImplementation(() => Promise.resolve(jsonResponse(minimal))) as unknown as typeof fetch,
    });
    const notifier = new TelegramNotifier({
      botToken: "TEST",
      allowlist: new Set(["111"]),
      fetchImpl: vi.fn() as unknown as typeof fetch,
    });
    const service = new CalamityService({
      usgs,
      notifier,
      dedupe,
      minMagnitude: 5.0,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    const result = await service.runOnce();
    expect(result.qualifying).toBe(0);
    expect(result.dispatched).toBe(0);
  });
});
