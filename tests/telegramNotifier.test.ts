import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AllowlistRejectionError,
  TelegramNotifier,
  formatAlert,
} from "../src/telegramNotifier.js";
import type { NormalizedEvent } from "../src/types.js";

function makeEvent(overrides: Partial<NormalizedEvent> = {}): NormalizedEvent {
  return {
    id: "us7000xx",
    magnitude: 6.0,
    place: "100km S of Davao, Philippines",
    time: 1_721_000_000_000,
    latitude: 5.5,
    longitude: 125.5,
    depth: 35.5,
    url: "https://earthquake.usgs.gov/earthquakes/eventpage/us7000xx",
    isMindanaoPriority: true,
    ...overrides,
  };
}

describe("formatAlert", () => {
  it("prepends the Mindanao priority header when flagged", () => {
    const text = formatAlert(makeEvent({ isMindanaoPriority: true }));
    expect(text).toContain("🚨");
    expect(text).toContain("[MINDANAO PRIORITY]");
    // Header must precede the body line.
    const priorityIdx = text.indexOf("[MINDANAO PRIORITY]");
    const bodyIdx = text.indexOf("Earthquake Alert");
    expect(priorityIdx).toBeGreaterThanOrEqual(0);
    expect(bodyIdx).toBeGreaterThan(priorityIdx);
  });

  it("omits the Mindanao header when not flagged", () => {
    const text = formatAlert(makeEvent({ isMindanaoPriority: false, place: "Fiji" }));
    expect(text).not.toMatch(/MINDANAO PRIORITY/);
  });

  it("escapes HTML-sensitive characters in the place string", () => {
    const text = formatAlert(makeEvent({ place: "<script>alert(1)</script>" }));
    expect(text).not.toContain("<script>");
    expect(text).toContain("&lt;script&gt;");
  });

  it("includes magnitude with one decimal", () => {
    const text = formatAlert(makeEvent({ magnitude: 5.4567 }));
    expect(text).toContain("M5.5");
  });
});

describe("TelegramNotifier", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        text: async () => "{\"ok\":true}",
        json: async () => ({ ok: true, result: { message_id: 1 } }),
      } as Response),
    );
  });

  it("rejects construction with an empty allowlist", () => {
    expect(
      () =>
        new TelegramNotifier({
          botToken: "t",
          allowlist: new Set(),
          fetchImpl: fetchMock as unknown as typeof fetch,
        }),
    ).toThrow();
  });

  it("rejects construction with an empty bot token", () => {
    expect(
      () =>
        new TelegramNotifier({
          botToken: "",
          allowlist: new Set(["1"]),
          fetchImpl: fetchMock as unknown as typeof fetch,
        }),
    ).toThrow();
  });

  it("throws AllowlistRejectionError when target id is not in the allowlist", async () => {
    const notifier = new TelegramNotifier({
      botToken: "TEST-TOKEN",
      allowlist: new Set(["111"]),
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await expect(notifier.sendAlert(makeEvent(), "999")).rejects.toBeInstanceOf(
      AllowlistRejectionError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("calls Telegram with the expected payload when target id is allowlisted", async () => {
    const notifier = new TelegramNotifier({
      botToken: "TEST-TOKEN",
      allowlist: new Set(["111"]),
      apiBaseUrl: "https://api.telegram.example",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const result = await notifier.sendAlert(makeEvent(), "111");
    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe("https://api.telegram.example/botTEST-TOKEN/sendMessage");
    expect(calledInit.method).toBe("POST");
    const body = JSON.parse(String(calledInit.body));
    expect(body.chat_id).toBe("111");
    expect(body.parse_mode).toBe("HTML");
    expect(body.text).toContain("[MINDANAO PRIORITY]");
  });

  it("broadcasts to every allowlisted id", async () => {
    const notifier = new TelegramNotifier({
      botToken: "TEST-TOKEN",
      allowlist: new Set(["111", "222", "333"]),
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const results = await notifier.broadcast(makeEvent());
    expect(results).toHaveLength(3);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("surfaces a per-chat error without throwing", async () => {
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve({
        ok: false,
        status: 403,
        statusText: "Forbidden",
        text: async () => "{\"ok\":false,\"description\":\"chat not found\"}",
        json: async () => ({ ok: false, description: "chat not found" }),
      } as Response),
    );
    const notifier = new TelegramNotifier({
      botToken: "TEST-TOKEN",
      allowlist: new Set(["111"]),
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const result = await notifier.sendAlert(makeEvent(), "111");
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/HTTP 403/);
  });
});
