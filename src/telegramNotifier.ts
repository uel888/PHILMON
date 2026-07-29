/**
 * Telegram Bot API wrapper with fail-closed allowlist.
 *
 * Per-type formatting: each CalamityType has its own emoji + format so
 * alerts are immediately recognizable in the chat:
 *   🌍 earthquake   (with M-magnitude and depth)
 *   🌀 typhoon      (with category + max wind)
 *   🌋 volcano      (with alert level)
 *   🔥 fire         (with area burned)
 *   🌊 flood/tsunami/landslide/storm
 *
 * SECURITY MODEL:
 *   1. Allowlist is immutable after construction.
 *   2. sendAlert rejects any chat id not in the allowlist BEFORE any HTTP call.
 *   3. broadcast fans out to all allowlisted ids; per-chat failures are captured.
 */

import type { CalamityEvent, CalamityType, DispatchResult } from "./types.js";

export interface TelegramNotifierOptions {
  botToken: string;
  allowlist: ReadonlySet<string>;
  fetchImpl?: typeof fetch;
  apiBaseUrl?: string;
}

export class AllowlistRejectionError extends Error {
  constructor(public readonly chatId: string) {
    super(`chat id "${chatId}" is not in the allowlist; refusing to dispatch`);
    this.name = "AllowlistRejectionError";
  }
}

const TELEGRAM_API_BASE = "https://api.telegram.org";

const TYPE_EMOJI: Record<CalamityType, string> = {
  earthquake: "🌍",
  typhoon: "🌀",
  volcano: "🌋",
  fire: "🔥",
  flood: "🌊",
  tsunami: "🌊",
  landslide: "⛰️",
  storm: "⛈️",
  other: "⚠️",
};

const TYPE_LABEL: Record<CalamityType, string> = {
  earthquake: "Earthquake",
  typhoon: "Tropical Cyclone",
  volcano: "Volcanic Activity",
  fire: "Fire",
  flood: "Flood",
  tsunami: "Tsunami",
  landslide: "Landslide",
  storm: "Severe Storm",
  other: "Calamity",
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Format a CalamityEvent for Telegram. Mindanao-priority events prepend
 * "🚨 [MINDANAO PRIORITY]". Different calamity types render with their
 * type-specific field set.
 */
export function formatAlert(event: CalamityEvent): string {
  const emoji = TYPE_EMOJI[event.type] ?? "⚠️";
  const label = TYPE_LABEL[event.type] ?? "Calamity";
  const mindanaoHeader =
    event.region === "mindanao"
      ? "🚨 <b>[MINDANAO PRIORITY]</b>\n"
      : event.region === "philippines"
        ? "🇵🇭 <b>[PHILIPPINES]</b>\n"
        : "";

  const sev = `<i>${escapeHtml(event.severity.toUpperCase())}</i>`;

  let magnitudeLine = "";
  if (event.magnitude !== null && event.magnitudeUnit !== null) {
    magnitudeLine = `<b>${event.magnitudeUnit}${event.magnitude.toFixed(1)}</b>`;
  }

  let depthLine = "";
  if (event.depth !== null) {
    depthLine = `Depth: <b>${event.depth.toFixed(1)} km</b>\n`;
  }

  let coordLine = "";
  if (event.latitude !== null && event.longitude !== null) {
    coordLine = `Coordinates: <code>${event.latitude.toFixed(3)}°N, ${event.longitude.toFixed(3)}°E</code>\n`;
  }

  const occurred = new Date(event.occurredAt).toISOString();
  const urlLine = event.url ? `\n<a href="${escapeHtml(event.url)}">Source</a>` : "";

  let extraLine = "";
  if (event.type === "typhoon") {
    const cat = event.attributes["category"];
    if (typeof cat === "number") {
      extraLine = `Category: <b>${cat}</b>\n`;
    }
  } else if (event.type === "volcano") {
    const lvl = event.attributes["alertLevel"];
    if (typeof lvl === "number") {
      extraLine = `Alert level: <b>${lvl}</b>\n`;
    }
  }

  return (
    `${mindanaoHeader}${emoji} <b>${label} Alert</b>  ${sev}\n\n` +
    (magnitudeLine ? `Magnitude: ${magnitudeLine}\n` : "") +
    `Location: ${escapeHtml(event.title)}\n` +
    (extraLine) +
    coordLine +
    depthLine +
    `Time (UTC): <code>${escapeHtml(occurred)}</code>\n` +
    `Source: <code>${escapeHtml(event.source)}</code>${urlLine}`
  );
}

export class TelegramNotifier {
  private readonly botToken: string;
  private readonly allowlist: ReadonlySet<string>;
  private readonly fetchImpl: typeof fetch;
  private readonly apiBaseUrl: string;

  constructor(options: TelegramNotifierOptions) {
    if (options.allowlist.size === 0) {
      throw new Error("TelegramNotifier requires a non-empty allowlist");
    }
    if (options.botToken.trim().length === 0) {
      throw new Error("TelegramNotifier requires a non-empty botToken");
    }
    this.botToken = options.botToken;
    this.allowlist = new Set(options.allowlist);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.apiBaseUrl = options.apiBaseUrl ?? TELEGRAM_API_BASE;
  }

  getAllowedChatIds(): ReadonlySet<string> {
    return new Set(this.allowlist);
  }

  async sendAlert(event: CalamityEvent, chatId: string): Promise<DispatchResult> {
    if (!this.allowlist.has(chatId)) throw new AllowlistRejectionError(chatId);
    return this.sendMessage(chatId, formatAlert(event));
  }

  async broadcast(event: CalamityEvent): Promise<DispatchResult[]> {
    const results: DispatchResult[] = [];
    for (const chatId of this.allowlist) {
      try {
        results.push(await this.sendAlert(event, chatId));
      } catch (err) {
        results.push({
          chatId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return results;
  }

  private async sendMessage(chatId: string, text: string): Promise<DispatchResult> {
    const url = `${this.apiBaseUrl}/bot${this.botToken}/sendMessage`;
    try {
      const response = await this.fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        }),
      });
      if (!response.ok) {
        const body = await response.text().catch(() => "");
        return { chatId, ok: false, error: `HTTP ${response.status}: ${body.slice(0, 200)}` };
      }
      return { chatId, ok: true };
    } catch (err) {
      return {
        chatId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
