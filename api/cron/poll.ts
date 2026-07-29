/**
 * Vercel Cron handler — runs every 3 minutes per vercel.json crons config.
 *
 * When no DB is configured, bails gracefully (returns 200 with mode=sample).
 * Otherwise: polls sources, dedupes, dispatches to Telegram, persists cycle.
 *
 * Auth: requires `Authorization: Bearer <CRON_SECRET>`.
 */

import type { CalamitySource } from "../../src/sources/base.js";
import { USGSEarthquakesSource } from "../../src/sources/usgsEarthquakes.js";
import { PAGASATyphoonsSource } from "../../src/sources/pagasaTyphoons.js";
import { GDACSDisastersSource } from "../../src/sources/gdacsDisasters.js";
import { TelegramNotifier } from "../../src/services/telegramNotifier.js";
import { CalamityService } from "../../src/services/calamityService.js";
import { getStore } from "../_lib/store.js";
import { saveLastCycle } from "../_lib/state.js";
import { hasDatabase } from "../_lib/sample-fallback.js";
import { json } from "../_lib/respond.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

function buildSources(): CalamitySource[] {
  return [
    new USGSEarthquakesSource({
      feedUrl: process.env["USGS_FEED_URL"] ?? "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson",
      minMagnitude: Number.parseFloat(process.env["MIN_MAGNITUDE"] ?? "5.0"),
      fetchTimeoutMs: Number.parseInt(process.env["FETCH_TIMEOUT_MS"] ?? "25000", 10),
    }),
    new PAGASATyphoonsSource({
      feedUrl: process.env["PAGASA_FEED_URL"] ?? "https://www.pagasa.dost.gov.ph/climate/tropical-cyclone-information?format=feed&type=rss",
      fetchTimeoutMs: 25000,
    }),
    new GDACSDisastersSource({
      feedUrl: process.env["GDACS_FEED_URL"] ?? "https://www.gdacs.org/xml/rss.xml",
      countries: (process.env["GDACS_COUNTRIES"] ?? "philippines,indonesia,japan,taiwan,vietnam,malaysia,myanmar,thailand,china,brunei,papua new guinea").split(",").map((s) => s.trim()),
      limit: Number.parseInt(process.env["GDACS_LIMIT"] ?? "100", 10),
      fetchTimeoutMs: 25000,
    }),
  ];
}

function buildNotifier(): TelegramNotifier | undefined {
  const token = process.env["TELEGRAM_BOT_TOKEN"];
  const allowlistRaw = process.env["ALLOWLIST_CHAT_IDS"];
  if (!token || !allowlistRaw) return undefined;
  const ids = allowlistRaw.split(",").map((s) => s.trim()).filter(Boolean);
  if (ids.length === 0) return undefined;
  return new TelegramNotifier({ botToken: token, allowlist: new Set(ids) });
}

function authorized(req: Request): boolean {
  const expected = process.env["CRON_SECRET"];
  if (!expected) return false;
  return req.headers.get("authorization") === `Bearer ${expected}`;
}

export async function POST(req: Request): Promise<Response> {
  if (!authorized(req)) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (!hasDatabase()) {
    return json({
      ok: true,
      mode: "sample",
      note: "no TURSO_DATABASE_URL configured; cron is a no-op until a DB is provisioned",
    });
  }

  const store = getStore();
  const notifier = buildNotifier();
  const sources = buildSources();
  const service = new CalamityService({
    sources,
    notifier: notifier ?? new TelegramNotifier({ botToken: "noop", allowlist: new Set() }),
    dedupe: store,
  });

  try {
    const cycle = await service.runOnce();
    await saveLastCycle(store as any, cycle);
    return json({
      ok: true,
      mode: "live",
      cycle: {
        ...cycle,
        startedAt: new Date(cycle.startedAt).toISOString(),
        finishedAt: new Date(cycle.finishedAt).toISOString(),
      },
    });
  } catch (err) {
    return json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }, { status: 500 });
  }
}

// Vercel Cron sends GET to the path. Accept GET too.
export async function GET(req: Request): Promise<Response> {
  return POST(req);
}
