/**
 * Calamity orchestration service.
 *
 * One polling cycle:
 *   1. For each source (USGS, PHIVOLCS, PAGASA, GDACS) in parallel:
 *      a. SourceAdapter.fetch() → SourceFetchResult with normalized CalamityEvents
 *   2. For every event: test-and-mark against the dedup store
 *   3. For new events: dispatch via Telegram (with allowlist gate)
 *   4. Emit a CycleResult summary with per-source + aggregate stats
 *
 * The store and notifier are injected so the same code works against
 * Turso (production / Vercel) and InMemoryStore (tests).
 */

import type {
  CalamityEvent,
  CycleResult,
  SourceCycleResult,
  SourceId,
} from "../types.js";
import type { LibsqlStore, InMemoryStore } from "../store/index.js";
import { TelegramNotifier } from "./telegramNotifier.js";
import type { CalamitySource } from "../sources/base.js";

type AnyStore = LibsqlStore | InMemoryStore;

export interface CalamityServiceOptions {
  sources: ReadonlyArray<CalamitySource>;
  notifier: TelegramNotifier;
  dedupe: AnyStore;
  logger?: Pick<Console, "info" | "warn" | "error">;
}

export class CalamityService {
  private readonly sources: ReadonlyArray<CalamitySource>;
  private readonly notifier: TelegramNotifier;
  private readonly dedupe: AnyStore;
  private readonly logger: Pick<Console, "info" | "warn" | "error">;
  private lastCycle: CycleResult | undefined;

  constructor(options: CalamityServiceOptions) {
    this.sources = options.sources;
    this.notifier = options.notifier;
    this.dedupe = options.dedupe;
    this.logger = options.logger ?? console;
  }

  getLastCycle(): CycleResult | undefined {
    return this.lastCycle;
  }

  getSourceIds(): ReadonlyArray<SourceId> {
    return this.sources.map((s) => s.id);
  }

  async runOnce(): Promise<CycleResult> {
    const startedAt = Date.now();

    const sourceResults = await Promise.all(
      this.sources.map(async (s) => {
        try {
          return await s.fetch();
        } catch (err) {
          return {
            source: s.id,
            fetched: 0,
            qualifying: 0,
            events: [] as CalamityEvent[],
            errors: [err instanceof Error ? err.message : String(err)],
            durationMs: 0,
          };
        }
      }),
    );

    const cycle: CycleResult = {
      startedAt,
      finishedAt: Date.now(),
      sources: sourceResults.map((r): SourceCycleResult => ({
        source: r.source,
        fetched: r.fetched,
        qualifying: r.qualifying,
        dispatched: 0,
        skippedDuplicate: 0,
        rejectedByAllowlist: 0,
        errors: r.errors,
        durationMs: r.durationMs,
      })),
      totals: {
        fetched: sourceResults.reduce((a, r) => a + r.fetched, 0),
        qualifying: sourceResults.reduce((a, r) => a + r.qualifying, 0),
        dispatched: 0,
        skippedDuplicate: 0,
        rejectedByAllowlist: 0,
        errors: sourceResults.reduce((a, r) => a + r.errors.length, 0),
      },
    };

    const allEvents: CalamityEvent[] = [];
    for (const r of sourceResults) allEvents.push(...r.events);
    allEvents.sort((a, b) => {
      const sevOrder = { catastrophic: 4, critical: 3, warning: 2, advisory: 1, info: 0 } as const;
      const sd = sevOrder[b.severity] - sevOrder[a.severity];
      if (sd !== 0) return sd;
      return b.occurredAt - a.occurredAt;
    });

    for (const event of allEvents) {
      const sourceStats = cycle.sources.find((s) => s.source === event.source);
      const isNew = await this.dedupe.markIfNew(event);
      if (!isNew) {
        if (sourceStats) sourceStats.skippedDuplicate++;
        cycle.totals.skippedDuplicate++;
        continue;
      }
      try {
        const dispatchResults = await this.notifier.broadcast(event);
        for (const r of dispatchResults) {
          if (r.ok) {
            if (sourceStats) sourceStats.dispatched++;
            cycle.totals.dispatched++;
          } else {
            if (sourceStats) sourceStats.rejectedByAllowlist++;
            cycle.totals.rejectedByAllowlist++;
          }
        }
        this.logger.info(
          `[calamity] ${event.source} ${event.type} ${event.severity}` +
            ` ${event.id}` +
            (event.region === "mindanao" ? " [MINDANAO]" :
             event.region === "philippines" ? " [PH]" : ""),
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (sourceStats) sourceStats.errors.push(msg);
        cycle.totals.errors++;
        this.logger.error(`[calamity] broadcast failed for ${event.id}:`, msg);
      }
    }

    cycle.finishedAt = Date.now();
    this.lastCycle = cycle;
    return cycle;
  }
}
