import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryStore } from "../src/store/inMemoryStore.js";
import { TelegramNotifier } from "../src/services/telegramNotifier.js";
import { CalamityService } from "../src/services/calamityService.js";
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

class FailingSource implements CalamitySource {
  readonly displayName = "fail"; readonly description = "fail";
  constructor(public readonly id: SourceId) {}
  async fetch(): Promise<SourceFetchResult> {
    throw new Error("network down");
  }
}

let dedupe = new InMemoryStore();
let notifier: TelegramNotifier;
let dispatchFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  dedupe = new InMemoryStore();
  dispatchFetch = vi.fn().mockImplementation(() =>
    Promise.resolve({
      ok: true, status: 200, statusText: "OK",
      text: async () => '{"ok":true}',
      json: async () => ({ ok: true, result: { message_id: 1 } }),
    } as Response),
  );
  notifier = new TelegramNotifier({
    botToken: "T",
    allowlist: new Set(["111", "222"]),
    useDirectIp: false,
    fetchImpl: dispatchFetch as unknown as typeof fetch,
  });
});

describe("CalamityService", () => {
  it("iterates all sources in parallel and aggregates counts", async () => {
    const a = new FakeSource("usgs", [
      mkEvent({ id: "a1", type: "earthquake", magnitude: 6, latitude: 5, longitude: 125, region: "mindanao" }),
    ]);
    const b = new FakeSource("reliefweb", [
      mkEvent({ id: "b1", type: "flood", region: "philippines", latitude: 14.6, longitude: 121 }),
    ]);
    const svc = new CalamityService({
      sources: [a, b], notifier, dedupe,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    const cycle = await svc.runOnce();
    expect(cycle.sources.find((s) => s.source === "usgs")!.qualifying).toBe(1);
    expect(cycle.sources.find((s) => s.source === "reliefweb")!.qualifying).toBe(1);
    expect(cycle.totals.qualifying).toBe(2);
    expect(cycle.totals.dispatched).toBe(4); // 2 events * 2 chats
  });

  it("source failures do not block other sources", async () => {
    const good = new FakeSource("usgs", [mkEvent({ id: "ok", type: "earthquake" })]);
    const bad = new FailingSource("phivolcs");
    const svc = new CalamityService({
      sources: [good, bad], notifier, dedupe,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    const cycle = await svc.runOnce();
    expect(cycle.totals.qualifying).toBe(1);
    expect(cycle.totals.dispatched).toBe(2);
    expect(cycle.totals.errors).toBe(1);
  });

  it("dedupes events across cycles", async () => {
    const e1 = mkEvent({ id: "a", type: "earthquake" });
    const e2 = mkEvent({ id: "b", type: "earthquake" });
    const a = new FakeSource("usgs", [e1]);
    const b = new FakeSource("phivolcs", [e2]);
    const svc = new CalamityService({
      sources: [a, b], notifier, dedupe,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    const first = await svc.runOnce();
    expect(first.totals.dispatched).toBe(4);
    const second = await svc.runOnce();
    expect(second.totals.dispatched).toBe(0);
    expect(second.totals.skippedDuplicate).toBeGreaterThanOrEqual(2);
  });
});
