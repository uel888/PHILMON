import { json } from "./_lib/respond.js";
import { getStore } from "./_lib/store.js";
import { hasDatabase } from "./_lib/sample-fallback.js";
import { SAMPLE_EVENTS } from "../src/sample/index.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function buildSampleStats() {
  const byType = {
    earthquake: 0, typhoon: 0, volcano: 0, fire: 0, flood: 0,
    tsunami: 0, landslide: 0, storm: 0, other: 0,
  } as Record<string, number>;
  const byRegion = {
    mindanao: 0, philippines: 0, asia: 0, global: 0,
  } as Record<string, number>;
  const bySource = {
    usgs: 0, phivolcs: 0, pagasa: 0, reliefweb: 0,
  } as Record<string, number>;
  const bySeverity = {
    info: 0, advisory: 0, warning: 0, critical: 0, catastrophic: 0,
  } as Record<string, number>;
  for (const e of SAMPLE_EVENTS) {
    byType[e.type] += 1;
    byRegion[e.region] += 1;
    bySource[e.source] += 1;
    bySeverity[e.severity] += 1;
  }
  return {
    totalProcessed: SAMPLE_EVENTS.length,
    byType, byRegion, bySource, bySeverity,
    last24hCount: SAMPLE_EVENTS.length,
    lastIngestedAt: Math.max(...SAMPLE_EVENTS.map((e) => e.ingestedAt)),
  };
}

export default async function handler(_req: Request): Promise<Response> {
  if (!hasDatabase()) return json(buildSampleStats());
  const store = getStore();
  return json(await store.stats());
}
