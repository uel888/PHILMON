/**
 * Entry point for the Calamity Notifier service.
 *
 * Bootstraps config, dedupe store, USGS client, Telegram notifier,
 * the polling service, and the read-only HTTP API + dashboard server.
 * Runs `runOnce()` immediately and on a fixed interval. Handles
 * graceful shutdown on SIGINT / SIGTERM.
 */

import { loadConfig } from "./config.js";
import { DedupeStore } from "./dedupeStore.js";
import { USGSClient } from "./usgsClient.js";
import { TelegramNotifier } from "./telegramNotifier.js";
import { CalamityService } from "./calamityService.js";
import { createApiServer } from "./api.js";

async function main(): Promise<void> {
  const config = loadConfig();

  const dedupe = new DedupeStore({ dbPath: config.dbPath, verbose: config.debug });
  const usgs = new USGSClient({
    feedUrl: config.usgsFeedUrl,
    fetchTimeoutMs: config.fetchTimeoutMs,
  });
  const notifier = new TelegramNotifier({
    botToken: config.telegramBotToken,
    allowlist: config.allowlistChatIds,
  });
  const service = new CalamityService({
    usgs,
    notifier,
    dedupe,
    minMagnitude: config.minMagnitude,
  });
  const api = createApiServer({
    dedupe,
    service,
    publicDir: config.publicDir,
    port: config.port,
  });

  const log = (msg: string): void => {
    const stamp = new Date().toISOString();
    // eslint-disable-next-line no-console
    console.log(`[${stamp}] ${msg}`);
  };

  // Bind the HTTP server BEFORE the first cycle so the dashboard is
  // reachable immediately. start() resolves once the port is open.
  const { port: boundPort } = await api.start();
  log(
    `Calamity Notifier starting | poll=${config.pollIntervalMs}ms ` +
      `minMag=${config.minMagnitude} recipients=${config.allowlistChatIds.size} ` +
      `feed=${config.usgsFeedUrl} dashboard=http://localhost:${boundPort}`,
  );

  let shuttingDown = false;
  let timer: NodeJS.Timeout | undefined;

  const cycle = async (): Promise<void> => {
    if (shuttingDown) return;
    try {
      const result = await service.runOnce();
      log(
        `cycle: fetched=${result.fetched} qualifying=${result.qualifying} ` +
          `dispatched=${result.dispatched} dedup=${result.skippedDuplicate} ` +
          `rejected=${result.rejectedByAllowlist} errors=${result.errors.length}`,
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
        try {
          dedupe.close();
        } catch (err) {
          log(`error closing database: ${err instanceof Error ? err.message : String(err)}`);
        }
        process.exit(0);
      });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  // Run immediately, then on interval.
  await cycle();
  timer = setInterval(() => {
    void cycle();
  }, config.pollIntervalMs);
  timer.unref?.();
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("fatal:", err);
  process.exit(1);
});
