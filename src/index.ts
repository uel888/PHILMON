/**
 * Entry point for the PHILMON calamity aggregator.
 *
 * Wires up the dedupe store, three data sources (USGS earthquakes,
 * PAGASA tropical cyclones, GDACS global disaster alerts), the Telegram
 * notifier, the orchestration service, and the read-only HTTP API +
 * dashboard server.
 */

import { loadConfig } from "./config.js";
import { DedupeStore } from "./dedupeStore.js";
import { TelegramNotifier } from "./telegramNotifier.js";
import { CalamityService } from "./calamityService.js";
import { createApiServer } from "./api.js";

import { USGSEarthquakesSource } from "./sources/usgsEarthquakes.js";
import { PAGASATyphoonsSource } from "./sources/pagasaTyphoons.js";
import { GDACSDisastersSource } from "./sources/gdacsDisasters.js";

async function main(): Promise<void> {
  const config = loadConfig();

  const dedupe = new DedupeStore({ dbPath: config.dbPath, verbose: config.debug });
  const sources = [
    new USGSEarthquakesSource({
      feedUrl: config.usgsFeedUrl,
      minMagnitude: config.minMagnitude,
      fetchTimeoutMs: config.fetchTimeoutMs,
    }),
    new PAGASATyphoonsSource({
      feedUrl: config.pagasaFeedUrl,
      fetchTimeoutMs: config.fetchTimeoutMs,
    }),
    new GDACSDisastersSource({
      feedUrl: config.gdacsFeedUrl,
      countries: config.gdacsCountries,
      limit: config.gdacsLimit,
      fetchTimeoutMs: config.fetchTimeoutMs,
    }),
  ];
  const notifier = new TelegramNotifier({
    botToken: config.telegramBotToken,
    allowlist: config.allowlistChatIds,
  });
  const service = new CalamityService({ sources, notifier, dedupe });
  const api = createApiServer({
    dedupe,
    service,
    sources,
    publicDir: config.publicDir,
    port: config.port,
  });

  const log = (msg: string): void => {
    const stamp = new Date().toISOString();
    // eslint-disable-next-line no-console
    console.log(`[${stamp}] ${msg}`);
  };

  const { port: boundPort } = await api.start();
  log(
    `PHILMON starting | poll=${config.pollIntervalMs}ms ` +
      `minMag=${config.minMagnitude} recipients=${config.allowlistChatIds.size} ` +
      `sources=${sources.length} dashboard=http://localhost:${boundPort}`,
  );

  let shuttingDown = false;
  let timer: NodeJS.Timeout | undefined;

  const cycle = async (): Promise<void> => {
    if (shuttingDown) return;
    try {
      const result = await service.runOnce();
      const bySrc = result.sources.map((s) => `${s.source}:${s.qualifying}`).join(",");
      log(
        `cycle ${bySrc} | ` +
          `qualifying=${result.totals.qualifying} dispatched=${result.totals.dispatched} ` +
          `dedup=${result.totals.skippedDuplicate} rejected=${result.totals.rejectedByAllowlist} ` +
          `errors=${result.totals.errors}`,
      );
    } catch (err) {
      log(`cycle error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`received ${signal}; shutting down`);
    if (timer !== undefined) clearInterval(timer);
    Promise.allSettled([api.stop()])
      .catch(() => undefined)
      .finally(() => {
        try { dedupe.close(); }
        catch (err) { log(`error closing database: ${err instanceof Error ? err.message : String(err)}`); }
        process.exit(0);
      });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  await cycle();
  timer = setInterval(() => { void cycle(); }, config.pollIntervalMs);
  timer.unref?.();
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("fatal:", err);
  process.exit(1);
});
