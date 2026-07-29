/**
 * Environment configuration loader with strict validation.
 *
 * Loads variables via dotenv and produces a frozen `AppConfig` object.
 * Fails fast at startup if any required variable is missing or invalid.
 */

import { config as loadDotenv } from "dotenv";

loadDotenv();

export interface AppConfig {
  readonly telegramBotToken: string;
  readonly allowlistChatIds: ReadonlySet<string>;
  readonly dbPath: string;
  readonly usgsFeedUrl: string;
  readonly pollIntervalMs: number;
  readonly minMagnitude: number;
  readonly fetchTimeoutMs: number;
  readonly port: number;
  readonly publicDir: string;
  readonly debug: boolean;
}

class ConfigError extends Error {
  constructor(message: string) {
    super(`[config] ${message}`);
    this.name = "ConfigError";
  }
}

function requireEnv(name: string): string {
  const raw = process.env[name];
  if (raw === undefined || raw.trim().length === 0) {
    throw new ConfigError(`required environment variable ${name} is missing or empty`);
  }
  return raw.trim();
}

function optionalEnv(name: string, fallback: string): string {
  const raw = process.env[name];
  return raw === undefined || raw.trim().length === 0 ? fallback : raw.trim();
}

function parsePositiveInt(name: string, raw: string): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new ConfigError(`${name} must be a positive integer, got "${raw}"`);
  }
  return parsed;
}

function parsePort(name: string, raw: string): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 65535) {
    throw new ConfigError(`${name} must be a valid port (1-65535), got "${raw}"`);
  }
  return parsed;
}

function parsePositiveFloat(name: string, raw: string): number {
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new ConfigError(`${name} must be a positive number, got "${raw}"`);
  }
  return parsed;
}

function parseAllowlist(raw: string): ReadonlySet<string> {
  const ids = raw
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
  if (ids.length === 0) {
    throw new ConfigError(
      "ALLOWLIST_CHAT_IDS resolved to an empty list; refusing to start with zero permitted recipients",
    );
  }
  for (const id of ids) {
    if (!/^-?\d+$/.test(id)) {
      throw new ConfigError(
        `ALLOWLIST_CHAT_IDS contains invalid Telegram chat id "${id}" (must be integer)`,
      );
    }
  }
  return new Set(ids);
}

export function loadConfig(): AppConfig {
  const telegramBotToken = requireEnv("TELEGRAM_BOT_TOKEN");
  const allowlistRaw = requireEnv("ALLOWLIST_CHAT_IDS");
  const allowlistChatIds = parseAllowlist(allowlistRaw);
  const dbPath = optionalEnv("CALAMITY_DB_PATH", "./data/calamity.db");
  const usgsFeedUrl = optionalEnv(
    "USGS_FEED_URL",
    "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson",
  );
  const pollIntervalMs = parsePositiveInt(
    "POLL_INTERVAL_MS",
    optionalEnv("POLL_INTERVAL_MS", "180000"),
  );
  const minMagnitude = parsePositiveFloat(
    "MIN_MAGNITUDE",
    optionalEnv("MIN_MAGNITUDE", "5.0"),
  );
  const fetchTimeoutMs = parsePositiveInt(
    "FETCH_TIMEOUT_MS",
    optionalEnv("FETCH_TIMEOUT_MS", "15000"),
  );
  const port = parsePort("PORT", optionalEnv("PORT", "3000"));
  const publicDir = optionalEnv("PUBLIC_DIR", "./public");
  const debug = optionalEnv("DEBUG", "false").toLowerCase() === "true";

  return Object.freeze({
    telegramBotToken,
    allowlistChatIds,
    dbPath,
    usgsFeedUrl,
    pollIntervalMs,
    minMagnitude,
    fetchTimeoutMs,
    port,
    publicDir,
    debug,
  });
}
