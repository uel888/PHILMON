/**
 * Telegram Bot API wrapper with fail-closed allowlist.
 *
 * Supports an "IP-direct" transport that bypasses ISP-level transparent
 * proxies (e.g. Globe Telecom's Amicus) by resolving api.telegram.org
 * via DNS-over-HTTPS and connecting directly to the resolved IP with
 * SNI = api.telegram.org. Enable with `useDirectIp: true` (default).
 *
 * SECURITY MODEL:
 *   1. Allowlist is immutable after construction.
 *   2. sendAlert rejects any chat id not in the allowlist BEFORE any HTTP call.
 *   3. broadcast fans out to all allowlisted ids; per-chat failures are captured.
 */

import https from "node:https";
import type { CalamityEvent, CalamityType, DispatchResult } from "../types.js";

export interface TelegramNotifierOptions {
  botToken: string;
  allowlist: ReadonlySet<string>;
  fetchImpl?: typeof fetch;
  apiBaseUrl?: string;
  /**
   * If true (default), resolves api.telegram.org via DNS-over-HTTPS and
   * connects directly to the resolved IP with SNI = api.telegram.org.
   * This bypasses ISP-level transparent proxies (Globe Telecom Amicus,
   * etc.) that intercept api.telegram.org and serve their own content
   * with a proxy cert.
   */
  useDirectIp?: boolean;
}

export class AllowlistRejectionError extends Error {
  constructor(public readonly chatId: string) {
    super(`chat id "${chatId}" is not in the allowlist; refusing to dispatch`);
    this.name = "AllowlistRejectionError";
  }
}

const TELEGRAM_API_BASE = "https://api.telegram.org";
const TELEGRAM_DEFAULT_IP = "149.154.166.110";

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
    magnitudeLine = `<b>${event.magnitudeUnit} ${event.magnitude.toFixed(1)}</b>`;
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

/**
 * Resolve api.telegram.org via Cloudflare DNS-over-HTTPS. This avoids
 * ISP-level DNS interception (Globe Telecom Amicus etc.).
 */
async function resolveTelegramIpViaDoh(): Promise<string> {
  const res = await fetch("https://cloudflare-dns.com/dns-query?name=api.telegram.org&type=A", {
    headers: { Accept: "application/dns-json" },
  });
  if (!res.ok) throw new Error(`DoH HTTP ${res.status}`);
  const j = (await res.json()) as { Answer?: Array<{ type: number; data: string }> };
  const a = (j.Answer || []).find((x) => x.type === 1);
  if (!a) throw new Error("DoH returned no A record for api.telegram.org");
  return a.data;
}

let cachedIp: string | undefined;
let cachedAt = 0;
async function getTelegramIp(): Promise<string> {
  const now = Date.now();
  if (cachedIp && now - cachedAt < 5 * 60 * 1000) return cachedIp;
  try {
    cachedIp = await resolveTelegramIpViaDoh();
    cachedAt = now;
    return cachedIp;
  } catch {
    cachedIp = TELEGRAM_DEFAULT_IP;
    cachedAt = now;
    return cachedIp;
  }
}

/**
 * Post a JSON payload to api.telegram.org via IP-direct HTTPS, bypassing
 * ISP-level transparent proxies (Globe Telecom Amicus etc.).
 */
function postTelegramDirect(
  url: string,
  body: string,
  ip: string,
): Promise<{ status: number; text: string }> {
  const u = new URL(url);
  return new Promise((resolveP, rejectP) => {
    const req = https.request(
      {
        hostname: ip,
        port: 443,
        path: u.pathname + u.search,
        method: "POST",
        servername: "api.telegram.org", // SNI: tell TLS the host we want
        headers: {
          Host: "api.telegram.org",
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolveP({ status: res.statusCode ?? 0, text }));
      },
    );
    req.on("error", (err) => rejectP(err));
    req.write(body);
    req.end();
  });
}

export class TelegramNotifier {
  private readonly botToken: string;
  private readonly allowlist: ReadonlySet<string>;
  private readonly fetchImpl: typeof fetch;
  private readonly apiBaseUrl: string;
  private readonly useDirectIp: boolean;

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
    this.useDirectIp = options.useDirectIp !== false;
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
    const body = JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    });

    if (this.useDirectIp && new URL(url).hostname === "api.telegram.org") {
      // IP-direct path: resolve via DoH, connect to IP with SNI = api.telegram.org.
      try {
        const ip = await getTelegramIp();
        const res = await postTelegramDirect(url, body, ip);
        if (res.status < 200 || res.status >= 300) {
          return { chatId, ok: false, error: `HTTP ${res.status}: ${res.text.slice(0, 200)}` };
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

    // Standard fetch path (when useDirectIp is off, e.g. in tests).
    try {
      const response = await this.fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      if (!response.ok) {
        const t = await response.text().catch(() => "");
        return { chatId, ok: false, error: `HTTP ${response.status}: ${t.slice(0, 200)}` };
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
