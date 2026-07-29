/**
 * Calamity orchestration service.
 *
 * One polling cycle:
 *   1. Fetch USGS GeoJSON features via USGSClient.
 *   2. Normalize each feature and apply the magnitude floor.
 *   3. Test-and-mark against the dedup store; drop already-seen ids.
 *   4. Hand qualifying, unseen events to TelegramNotifier for broadcast
 *      behind the allowlist gate.
 *   5. Emit a CycleResult summary for observability.
 *
 * The service also retains the most recent `CycleResult` in memory so
 * the HTTP dashboard can display it without persisting cycle history.
 *
 * The service is intentionally side-effect isolated: it accepts
 * injected clients/notifiers so unit tests can substitute fakes.
 */

import type { CycleResult, NormalizedEvent, USGSFeature } from "./types.js";
import type { DedupeStore } from "./dedupeStore.js";
import { type TelegramNotifier } from "./telegramNotifier.js";
import { USGSClient, normalizeFeature } from "./usgsClient.js";

export interface CalamityServiceOptions {
  usgs: USGSClient;
  notifier: TelegramNotifier;
  dedupe: DedupeStore;
  minMagnitude: number;
  /** Optional logger. Defaults to console. */
  logger?: Pick<Console, "info" | "warn" | "error">;
}

export interface LastCycle {
  result: CycleResult;
  startedAt: number;
  finishedAt: number;
}

export class CalamityService {
  private readonly usgs: USGSClient;
  private readonly notifier: TelegramNotifier;
  private readonly dedupe: DedupeStore;
  private readonly minMagnitude: number;
  private readonly logger: Pick<Console, "info" | "warn" | "error">;
  private lastCycle: LastCycle | undefined;

  constructor(options: CalamityServiceOptions) {
    this.usgs = options.usgs;
    this.notifier = options.notifier;
    this.dedupe = options.dedupe;
    this.minMagnitude = options.minMagnitude;
    this.logger = options.logger ?? console;
  }

  /** Returns the most recent cycle result, if any. */
  getLastCycle(): LastCycle | undefined {
    return this.lastCycle;
  }

  /** Runs a single polling cycle. */
  async runOnce(): Promise<CycleResult> {
    const startedAt = Date.now();
    const result: CycleResult = {
      fetched: 0,
      qualifying: 0,
      dispatched: 0,
      skippedDuplicate: 0,
      rejectedByAllowlist: 0,
      errors: [],
    };

    let features: USGSFeature[];
    try {
      features = await this.usgs.fetchFeatures();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      result.errors.push(`fetch: ${msg}`);
      this.logger.error("[calamity] USGS fetch failed:", msg);
      this.lastCycle = { result, startedAt, finishedAt: Date.now() };
      return result;
    }
    result.fetched = features.length;

    const events: NormalizedEvent[] = [];
    for (const feature of features) {
      try {
        const ev = normalizeFeature(feature, this.minMagnitude);
        if (ev !== null) {
          events.push(ev);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        result.errors.push(`normalize: ${msg}`);
      }
    }
    result.qualifying = events.length;

    for (const event of events) {
      const isNew = this.dedupe.markIfNew({
        eventId: event.id,
        processedAt: Date.now(),
        magnitude: event.magnitude,
        wasMindanao: event.isMindanaoPriority,
        place: event.place,
        latitude: event.latitude,
        longitude: event.longitude,
        depth: event.depth,
        url: event.url,
      });
      if (!isNew) {
        result.skippedDuplicate++;
        continue;
      }
      try {
        const dispatchResults = await this.notifier.broadcast(event);
        for (const r of dispatchResults) {
          if (r.ok) {
            result.dispatched++;
          } else {
            result.rejectedByAllowlist++;
            result.errors.push(`dispatch ${r.chatId}: ${r.error ?? "unknown error"}`);
          }
        }
        this.logger.info(
          `[calamity] dispatched M${event.magnitude.toFixed(1)} ${event.id}` +
            (event.isMindanaoPriority ? " [MINDANAO]" : ""),
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        result.errors.push(`broadcast ${event.id}: ${msg}`);
        this.logger.error(`[calamity] broadcast failed for ${event.id}:`, msg);
      }
    }

    this.lastCycle = { result, startedAt, finishedAt: Date.now() };
    return result;
  }
}
