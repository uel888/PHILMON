import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DedupeStore } from "../src/dedupeStore.js";
import { CalamityService } from "../src/calamityService.js";
import { TelegramNotifier } from "../src/telegramNotifier.js";
import { USGSClient } from "../src/usgsClient.js";
import { createApiServer } from "../src/api.js";

import fixture from "./fixtures/usgs-sample.json" with { type: "json" };

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    statusText: "OK",
    headers: { "Content-Type": "application/json" },
  });
}

describe("HTTP API", () => {
  let dir: string;
  let dedupe: DedupeStore;
  let service: CalamityService;
  let handle: ReturnType<typeof createApiServer>;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "calamity-api-"));
    dedupe = new DedupeStore({ dbPath: join(dir, "api.db") });

    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse(fixture)));
    const usgs = new USGSClient({
      feedUrl: "https://example.test/feed.geojson",
      fetchTimeoutMs: 1000,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const notifier = new TelegramNotifier({
      botToken: "TEST",
      allowlist: new Set(["111"]),
      fetchImpl: vi
        .fn()
        .mockImplementation(() =>
          Promise.resolve(jsonResponse({ ok: true, result: { message_id: 1 } })),
        ) as unknown as typeof fetch,
    });
    service = new CalamityService({
      usgs,
      notifier,
      dedupe,
      minMagnitude: 5.0,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    handle = createApiServer({
      dedupe,
      service,
      publicDir: join(dir, "public"),
      port: 0,
    });
    // Seed one cycle so /api/last-cycle has data.
    await service.runOnce();
  });

  afterEach(async () => {
    await handle.stop();
    dedupe.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("GET /api/health returns ok + uptime", async () => {
    const res = await handle.app.request("/api/health");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("ok");
    expect(typeof body.uptimeMs).toBe("number");
    expect(typeof body.startedAt).toBe("string");
    expect(typeof body.lastCycleAt).toBe("string");
  });

  it("GET /api/stats returns aggregate counts", async () => {
    const res = await handle.app.request("/api/stats");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, number>;
    expect(body.totalProcessed).toBe(4);
    expect(body.mindanaoCount).toBe(3); // mind1, mind2, zamb
    expect(body.last24hCount).toBe(4);
    expect(body.lastProcessedAt).toBeGreaterThan(0);
  });

  it("GET /api/events returns events with limit param", async () => {
    const res = await handle.app.request("/api/events?limit=2");
    const body = (await res.json()) as { events: Array<{ id: string }> };
    expect(body.events).toHaveLength(2);
    expect(typeof body.events[0]?.id).toBe("string");
  });

  it("GET /api/events/mindanao returns only Mindanao-flagged events", async () => {
    const res = await handle.app.request("/api/events/mindanao");
    const body = (await res.json()) as {
      events: Array<{ isMindanaoPriority: boolean }>;
    };
    expect(body.events.length).toBeGreaterThan(0);
    expect(body.events.every((e) => e.isMindanaoPriority === true)).toBe(true);
  });

  it("GET /api/last-cycle returns the most recent CycleResult", async () => {
    const res = await handle.app.request("/api/last-cycle");
    const body = (await res.json()) as { lastCycle: Record<string, unknown> | null };
    expect(body.lastCycle).not.toBeNull();
    expect(body.lastCycle).toMatchObject({
      fetched: 6,
      qualifying: 4,
      dispatched: 4,
      skippedDuplicate: 0,
    });
    expect(Array.isArray((body.lastCycle as { errors: unknown[] }).errors)).toBe(true);
  });

  it("returns 404 JSON for unknown /api routes", async () => {
    const res = await handle.app.request("/api/does-not-exist");
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("not found");
  });

  it("clamps /api/events limit to a safe upper bound", async () => {
    const res = await handle.app.request("/api/events?limit=99999");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: unknown[] };
    expect(Array.isArray(body.events)).toBe(true);
  });
});
