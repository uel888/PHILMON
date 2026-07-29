/**
 * Environment configuration loader with strict validation.
 */

import { config as loadDotenv } from "dotenv";

loadDotenv();

export interface AppConfig {
  readonly telegramBotToken: string;
  readonly allowlistChatIds: ReadonlySet<string>;
  readonly dbPath: string;
  readonly usgsFeedUrl: string;
  readonly pagasaFeedUrl: string;
  readonly gdacsFeedUrl: string;
  readonly gdacsCountries: ReadonlyArray<string>;
  readonly gdacsLimit: number;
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
  const ids = raw.split(",").map((id) => id.trim()).filter((id) => id.length > 0);
  if (ids.length === 0) {
    throw new ConfigError("ALLOWLIST_CHAT_IDS resolved to an empty list");
  }
  for (const id of ids) {
    if (!/^-?\d+$/.test(id)) {
      throw new ConfigError(`ALLOWLIST_CHAT_IDS contains invalid chat id "${id}"`);
    }
  }
  return new Set(ids);
}

function parseCsv(raw: string): ReadonlyArray<string> {
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

export function loadConfig(): AppConfig {
  const telegramBotToken = requireEnv("TELEGRAM_BOT_TOKEN");
  const allowlistRaw = requireEnv("ALLOWLIST_CHAT_IDS");
  const allowlistChatIds = parseAllowlist(allowlistRaw);
  const dbPath = optionalEnv("CALAMITY_DB_PATH", "./data/calamity.db");
  const usgsFeedUrl = optionalEnv("USGS_FEED_URL", "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson");
  const pagasaFeedUrl = optionalEnv("PAGASA_FEED_URL", "https://www.pagasa.dost.gov.ph/climate/tropical-cyclone-information?format=feed&type=rss");
  const gdacsFeedUrl = optionalEnv("GDACS_FEED_URL", "https://www.gdacs.org/xml/rss.xml");
  const gdacsCountriesRaw = optionalEnv(
    "GDACS_COUNTRIES",
    "philippines,indonesia,japan,taiwan,vietnam,malaysia,myanmar,thailand,china,brunei,papua new guinea",
  );
  const gdacsCountries = parseCsv(gdacsCountriesRaw);
  const gdacsLimit = parsePositiveInt("GDACS_LIMIT", optionalEnv("GDACS_LIMIT", "100"));
  const pollIntervalMs = parsePositiveInt("POLL_INTERVAL_MS", optionalEnv("POLL_INTERVAL_MS", "180000"));
  const minMagnitude = parsePositiveFloat("MIN_MAGNITUDE", optionalEnv("MIN_MAGNITUDE", "5.0"));
  const fetchTimeoutMs = parsePositiveInt("FETCH_TIMEOUT_MS", optionalEnv("FETCH_TIMEOUT_MS", "25000"));
  const port = parsePort("PORT", optionalEnv("PORT", "3000"));
  const publicDir = optionalEnv("PUBLIC_DIR", "./public");
  const debug = optionalEnv("DEBUG", "false").toLowerCase() === "true";

  return Object.freeze({
    telegramBotToken,
    allowlistChatIds,
    dbPath,
    usgsFeedUrl,
    pagasaFeedUrl,
    gdacsFeedUrl,
    gdacsCountries,
    gdacsLimit,
    pollIntervalMs,
    minMagnitude,
    fetchTimeoutMs,
    port,
    publicDir,
    debug,
  });
}
