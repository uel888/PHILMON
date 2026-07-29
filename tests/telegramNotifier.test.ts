import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AllowlistRejectionError,
  TelegramNotifier,
  formatAlert,
} from "../src/services/telegramNotifier.js";
import type { CalamityEvent } from "../src/types.js";

function makeEvent(overrides: Partial<CalamityEvent> = {}): CalamityEvent {
  return {
    id: "us7000xx",
    source: "usgs",
    type: "earthquake",
    severity: "warning",
    title: "100km S of Davao, Philippines",
    description: "M 6.0 - 100km S of Davao, Philippines",
    latitude: 5.5,
    longitude: 125.5,
    magnitude: 6.0,
    magnitudeUnit: "M",
    depth: 35.5,
    region: "mindanao",
    occurredAt: 1_721_000_000_000,
    ingestedAt: 1_721_000_000_000,
    url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000xx",
    attributes: {},
    ...overrides,
  };
}

describe("formatAlert", () => {
  it("renders Mindanao priority header", () => {
    const text = formatAlert(makeEvent({ region: "mindanao" }));
    expect(text).toContain("🚨");
    expect(text).toContain("[MINDANAO PRIORITY]");
  });
  it("renders Philippines header (non-Mindanao)", () => {
    const text = formatAlert(makeEvent({ region: "philippines", title: "Luzon" }));
    expect(text).toContain("[PHILIPPINES]");
    expect(text).not.toContain("MINDANAO");
  });
  it("omits region headers for asia/global", () => {
    const text = formatAlert(makeEvent({ region: "asia", title: "Japan" }));
    expect(text).not.toContain("[MINDANAO");
    expect(text).not.toContain("[PHILIPPINES]");
  });
  it("renders per-type emoji", () => {
    expect(formatAlert(makeEvent({ type: "typhoon" }))).toContain("🌀");
    expect(formatAlert(makeEvent({ type: "volcano" }))).toContain("🌋");
    expect(formatAlert(makeEvent({ type: "fire" }))).toContain("🔥");
    expect(formatAlert(makeEvent({ type: "flood" }))).toContain("🌊");
  });
  it("renders typhoon category when present", () => {
    const text = formatAlert(makeEvent({
      type: "typhoon",
      magnitude: 185,
      magnitudeUnit: "km/h",
      region: "global",
      title: "Typhoon X",
      attributes: { category: 5 },
    }));
    expect(text).toContain("Category: <b>5</b>");
    expect(text).toContain("🌀");
  });
  it("escapes HTML in place/title", () => {
    const text = formatAlert(makeEvent({ title: "<script>alert(1)</script>", region: "global" }));
    expect(text).not.toContain("<script>");
    expect(text).toContain("&lt;script&gt;");
  });
});

describe("TelegramNotifier", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve({
        ok: true, status: 200, statusText: "OK",
        text: async () => '{"ok":true}',
        json: async () => ({ ok: true, result: { message_id: 1 } }),
      } as Response),
    );
  });

  it("rejects construction with empty allowlist", () => {
    expect(() => new TelegramNotifier({ botToken: "t", allowlist: new Set(), useDirectIp: false, fetchImpl: fetchMock as unknown as typeof fetch })).toThrow();
  });
  it("rejects construction with empty bot token", () => {
    expect(() => new TelegramNotifier({ botToken: "", allowlist: new Set(["1"]), useDirectIp: false, fetchImpl: fetchMock as unknown as typeof fetch })).toThrow();
  });
  it("throws AllowlistRejectionError when target id is not in the allowlist", async () => {
    const n = new TelegramNotifier({ botToken: "T", allowlist: new Set(["111"]), useDirectIp: false, fetchImpl: fetchMock as unknown as typeof fetch });
    await expect(n.sendAlert(makeEvent(), "999")).rejects.toBeInstanceOf(AllowlistRejectionError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("calls Telegram with the expected payload when target id is allowlisted", async () => {
    const n = new TelegramNotifier({ botToken: "T", allowlist: new Set(["111"]), apiBaseUrl: "https://x", useDirectIp: false, fetchImpl: fetchMock as unknown as typeof fetch });
    const result = await n.sendAlert(makeEvent(), "111");
    expect(result.ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://x/botT/sendMessage");
    const body = JSON.parse(String(init.body));
    expect(body.chat_id).toBe("111");
    expect(body.parse_mode).toBe("HTML");
    expect(body.text).toContain("MINDANAO");
  });
  it("broadcasts to every allowlisted id", async () => {
    const n = new TelegramNotifier({ botToken: "T", allowlist: new Set(["111", "222", "333"]), useDirectIp: false, fetchImpl: fetchMock as unknown as typeof fetch });
    const results = await n.broadcast(makeEvent());
    expect(results).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
