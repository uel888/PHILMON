import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DedupeStore } from "../src/dedupeStore.js";
import { CalamityService } from "../src/calamityService.js";
import { TelegramNotifier } from "../src/telegramNotifier.js";
import { createApiServer } from "../src/api.js";
import type { CalamitySource, SourceFetchResult } from "../src/sources/base.js";
import type { CalamityEvent, SourceId } from "../src/types.js";

function mkEvent(over: Partial<CalamityEvent> = {}): CalamityEvent {
  return {
    id: "x", source: "usgs", type: "earthquake", severity: "warning",
    title: "t", description: "d", latitude: 5.5, longitude: 125.5,
    magnitude: 6, magnitudeUnit: "M", depth: 30,
    region: "mindanao", occurredAt: 0, ingestedAt: 0, url: "", attributes: {},
    ...over,
  };
}

class FakeSource implements CalamitySource {
  readonly displayName = "fake"; readonly description = "fake";
  constructor(public readonly id: SourceId, public readonly events: CalamityEvent[]) {}
  async fetch(): Promise<SourceFetchResult> {
    return {
      source: this.id, fetched: this.events.length, qualifying: this.events.length,
      events: this.events, errors: [], durationMs: 1,
    };
  }
}

describe("HTTP API (PHILMON multi-source)", () => {
  let dir: string;
  let dedupe: DedupeStore;
  let service: CalamityService;
  let handle: ReturnType<typeof createApiServer>;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "calamity-api-"));
    dedupe = new DedupeStore({ dbPath: join(dir, "api.db") });

    const usgs = new FakeSource("usgs", [
      mkEvent({ id: "u1", type: "earthquake", region: "mindanao" }),
      mkEvent({ id: "u2", type: "earthquake", region: "philippines", latitude: 14.6, longitude: 121 }),
    ]);
    const pagasa = new FakeSource("pagasa", [
      mkEvent({ id: "p1", source: "pagasa", type: "typhoon", region: "philippines", title: "Typhoon Yagi", magnitude: 185, magnitudeUnit: "km/h", attributes: { category: 5 }, latitude: 14.5, longitude: 125 }),
    ]);
    const reliefweb = new FakeSource("reliefweb", [
      mkEvent({ id: "r1", source: "reliefweb", type: "volcano", region: "asia", title: "Mt Merapi alert" }),
      mkEvent({ id: "r2", source: "reliefweb", type: "fire", region: "philippines", title: "Cebu wildfire" }),
    ]);
    const notifier = new TelegramNotifier({
      botToken: "T", allowlist: new Set(["111"]),
      fetchImpl: vi.fn().mockImplementation(() =>
        Promise.resolve({ ok: true, status: 200, statusText: "OK",
          text: async () => '{"ok":true}', json: async () => ({ ok: true, result: { message_id: 1 } }) } as Response),
      ) as unknown as typeof fetch,
    });
    service = new CalamityService({
      sources: [usgs, pagasa, reliefweb], notifier, dedupe,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    handle = createApiServer({
      dedupe, service, sources: [usgs, pagasa, reliefweb],
      publicDir: join(dir, "public"), port: 0,
    });
    await service.runOnce();
  });

  afterEach(async () => {
    await handle.stop();
    dedupe.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("/api/health returns sourceCount", async () => {
    const res = await handle.app.request("/api/health");
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("ok");
    expect(body.sourceCount).toBe(3);
  });
  it("/api/stats reports byType, byRegion, bySource", async () => {
    const res = await handle.app.request("/api/stats");
    const body = (await res.json()) as Record<string, Record<string, number>>;
    expect(body.totalProcessed).toBe(5);
    expect(body.byType.earthquake).toBe(2);
    expect(body.byType.typhoon).toBe(1);
    expect(body.byType.volcano).toBe(1);
    expect(body.byType.fire).toBe(1);
    expect(body.byRegion.mindanao).toBe(1);
    expect(body.byRegion.philippines).toBe(3);
    expect(body.byRegion.asia).toBe(1);
    expect(body.bySource.usgs).toBe(2);
    expect(body.bySource.pagasa).toBe(1);
    expect(body.bySource.reliefweb).toBe(2);
  });
  it("/api/sources lists all registered sources", async () => {
    const res = await handle.app.request("/api/sources");
    const body = (await res.json()) as { sources: Array<{ id: string }> };
    expect(body.sources.map((s) => s.id).sort()).toEqual(["pagasa", "reliefweb", "usgs"]);
  });
  it("/api/events supports type filter", async () => {
    const res = await handle.app.request("/api/events?type=typhoon");
    const body = (await res.json()) as { events: Array<{ type: string }> };
    expect(body.events.every((e) => e.type === "typhoon")).toBe(true);
    expect(body.events.length).toBe(1);
  });
  it("/api/events supports region filter", async () => {
    const res = await handle.app.request("/api/events?region=mindanao");
    const body = (await res.json()) as { events: Array<{ region: string }> };
    expect(body.events.every((e) => e.region === "mindanao")).toBe(true);
  });
  it("/api/events/:type short form", async () => {
    const res = await handle.app.request("/api/events/volcano");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: Array<{ type: string }> };
    expect(body.events.every((e) => e.type === "volcano")).toBe(true);
  });
  it("/api/events/:type returns 404 for unknown types", async () => {
    const res = await handle.app.request("/api/events/not-a-type");
    expect(res.status).toBe(404);
  });
  it("/api/last-cycle reports per-source results", async () => {
    const res = await handle.app.request("/api/last-cycle");
    const body = (await res.json()) as { lastCycle: { sources: Array<{ source: string; qualifying: number }> } };
    expect(body.lastCycle.sources).toHaveLength(3);
  });
  it("/api/types returns the taxonomy", async () => {
    const res = await handle.app.request("/api/types");
    const body = (await res.json()) as { types: string[]; regions: string[]; sources: string[] };
    expect(body.types).toContain("earthquake");
    expect(body.types).toContain("typhoon");
    expect(body.regions).toContain("mindanao");
    expect(body.sources).toContain("usgs");
  });
  it("returns 404 JSON for unknown /api routes", async () => {
    const res = await handle.app.request("/api/does-not-exist");
    expect(res.status).toBe(404);
  });
});
