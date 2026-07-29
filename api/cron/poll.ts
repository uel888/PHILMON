/**
 * Vercel Cron handler — runs every 3 minutes per vercel.json crons config.
 *
 * Polls all configured sources, dedupes, and dispatches new events to
 * Telegram. Persists the cycle result so the dashboard's
 * /api/last-cycle endpoint can show it.
 *
 * Auth: requires a `CRON_SECRET` env var to prevent public invocation
 * (Vercel Cron sends a `Authorization: Bearer <CRON_SECRET>` header).
 */

import type { CalamitySource } from "../../src/sources/base.js";
import { USGSEarthquakesSource } from "../../src/sources/usgsEarthquakes.js";
import { PAGASATyphoonsSource } from "../../src/sources/pagasaTyphoons.js";
import { GDACSDisastersSource } from "../../src/sources/gdacsDisasters.js";
import { TelegramNotifier } from "../../src/services/telegramNotifier.js";
import { CalamityService } from "../../src/services/calamityService.js";
import { getStore } from "../_lib/store.js";
import { saveLastCycle } from "../_lib/state.js";
import { json } from "../_lib/respond.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

function makeSources() {
  const sources: CalamitySource[] = [];
  if (process.env["USGS_FEED_URL"] !== undefined) {
    sources.push(new USGSEarthquakesSource({
      feedUrl: process.env["USGS_FEED_URL"] ?? "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson",
      minMagnitude: Number.parseFloat(process.env["MIN_MAGNITUDE"] ?? "5.0"),
      fetchTimeoutMs: Number.parseInt(process.env["FETCH_TIMEOUT_MS"] ?? "25000", 10),
    }));
  } else {
    sources.push(new USGSEarthquakesSource({
      feedUrl: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson",
      minMagnitude: 5.0,
      fetchTimeoutMs: 25000,
    }));
  }
  sources.push(new PAGASATyphoonsSource({
    feedUrl: process.env["PAGASA_FEED_URL"] ?? "https://www.pagasa.dost.gov.ph/climate/tropical-cyclone-information?format=feed&type=rss",
    fetchTimeoutMs: 25000,
  }));
  sources.push(new GDACSDisastersSource({
    feedUrl: process.env["GDACS_FEED_URL"] ?? "https://www.gdacs.org/xml/rss.xml",
    countries: (process.env["GDACS_COUNTRIES"] ?? "philippines,indonesia,japan,taiwan,vietnam,malaysia,myanmar,thailand,china,brunei,papua new guinea").split(",").map((s) => s.trim()),
    limit: Number.parseInt(process.env["GDACS_LIMIT"] ?? "100", 10),
    fetchTimeoutMs: 25000,
  }));
  return sources;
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
  if (!expected) return false;  // misconfigured — refuse
  const got = req.headers.get("authorization") ?? "";
  return got === `Bearer ${expected}`;
}

export async function POST(req: Request): Promise<Response> {
  if (!authorized(req)) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const store = getStore();
  const notifier = buildNotifier();
  const sources = makeSources();
  const service = new CalamityService({ sources, notifier: notifier ?? new TelegramNotifier({ botToken: "noop", allowlist: new Set() }), dedupe: store });

  try {
    const cycle = await service.runOnce();
    await saveLastCycle(store as any, cycle);
    return json({
      ok: true,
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

// Vercel Cron sends GET to the path. We accept GET too.
export async function GET(req: Request): Promise<Response> {
  return POST(req);
}
