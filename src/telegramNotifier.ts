/**
 * Telegram Bot API wrapper with an explicit allowlist gate.
 *
 * SECURITY MODEL:
 *   1. The notifier is constructed with an immutable allowlist
 *      (a `ReadonlySet<string>` of chat IDs).
 *   2. Any `sendMessage` call MUST target a chat id that is present
 *      in the allowlist. If the id is missing, the call is rejected
 *      locally WITHOUT contacting Telegram — fail-closed.
 *   3. Network/HTTP failures are surfaced as `ok: false` results
 *      so the orchestrator can decide on retries.
 *
 * Format:
 *   - All alerts use HTML parse mode.
 *   - Mindanao-priority events are prefixed with the required
 *     "🚨 [MINDANAO PRIORITY]" header.
 */

import type { DispatchResult, NormalizedEvent } from "./types.js";

export interface TelegramNotifierOptions {
  botToken: string;
  allowlist: ReadonlySet<string>;
  /** Override for tests; defaults to global `fetch`. */
  fetchImpl?: typeof fetch;
  /** Base URL for the Telegram Bot API. Override for tests. */
  apiBaseUrl?: string;
}

export class AllowlistRejectionError extends Error {
  constructor(public readonly chatId: string) {
    super(`chat id "${chatId}" is not in the allowlist; refusing to dispatch`);
    this.name = "AllowlistRejectionError";
  }
}

const TELEGRAM_API_BASE = "https://api.telegram.org";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function formatAlert(event: NormalizedEvent): string {
  const mindanaoHeader = event.isMindanaoPriority
    ? "🚨 <b>[MINDANAO PRIORITY]</b>\n"
    : "";
  const timeIso = new Date(event.time).toISOString();
  const depthLine = `Depth: <b>${event.depth.toFixed(1)} km</b>`;
  const urlLine = event.url ? `\n<a href="${escapeHtml(event.url)}">USGS event page</a>` : "";
  return (
    `${mindanaoHeader}🌍 <b>Earthquake Alert</b>\n\n` +
    `Magnitude: <b>M${event.magnitude.toFixed(1)}</b>\n` +
    `Location: ${escapeHtml(event.place)}\n` +
    `Coordinates: <code>${event.latitude.toFixed(3)}°N, ${event.longitude.toFixed(3)}°E</code>\n` +
    `${depthLine}\n` +
    `Time (UTC): <code>${escapeHtml(timeIso)}</code>\n` +
    `USGS ID: <code>${escapeHtml(event.id)}</code>${urlLine}`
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

  /** Returns the (read-only) allowlist of permitted chat IDs. */
  getAllowedChatIds(): ReadonlySet<string> {
    return new Set(this.allowlist);
  }

  /**
   * Dispatches a formatted alert to a single chat id. The chat id is
   * gated against the allowlist BEFORE any HTTP call is made.
   */
  async sendAlert(event: NormalizedEvent, chatId: string): Promise<DispatchResult> {
    if (!this.allowlist.has(chatId)) {
      throw new AllowlistRejectionError(chatId);
    }
    const text = formatAlert(event);
    return this.sendMessage(chatId, text);
  }

  /**
   * Dispatches a formatted alert to every chat id in the allowlist.
   * Allowlist-rejected ids short-circuit and are surfaced via the
   * caller (this method never throws on per-chat rejection).
   */
  async broadcast(event: NormalizedEvent): Promise<DispatchResult[]> {
    const results: DispatchResult[] = [];
    for (const chatId of this.allowlist) {
      try {
        const result = await this.sendAlert(event, chatId);
        results.push(result);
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
