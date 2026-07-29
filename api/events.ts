import { json } from "./_lib/respond.js";
import { getStore } from "./_lib/store.js";
import { hasDatabase } from "./_lib/sample-fallback.js";
import { SAMPLE_EVENTS } from "../src/sample/index.js";
import {
  ALL_REGIONS,
  ALL_SOURCE_IDS,
  isCalamityType,
  type CalamityType,
  type Region,
  type SourceId,
} from "../src/types.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface Filter { type?: CalamityType; region?: Region; source?: SourceId; }

function applyFilter(events: ReadonlyArray<any>, filter: Filter) {
  let out = events;
  if (filter.type)   out = out.filter((e) => e.type === filter.type);
  if (filter.region) out = out.filter((e) => e.region === filter.region);
  if (filter.source) out = out.filter((e) => e.source === filter.source);
  return [...out].sort((a, b) => (b.ingestedAt ?? 0) - (a.ingestedAt ?? 0));
}

function clamp(raw: string | null, fallback: number): number {
  if (raw === null) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(500, n);
}

export default async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const limit = clamp(url.searchParams.get("limit"), 50);
  const filter: Filter = {};
  const typeRaw = url.searchParams.get("type");
  const regionRaw = url.searchParams.get("region");
  const sourceRaw = url.searchParams.get("source");
  if (typeRaw && isCalamityType(typeRaw)) filter.type = typeRaw as CalamityType;
  if (regionRaw && (ALL_REGIONS as ReadonlyArray<string>).includes(regionRaw)) {
    filter.region = regionRaw as Region;
  }
  if (sourceRaw && (ALL_SOURCE_IDS as ReadonlyArray<string>).includes(sourceRaw)) {
    filter.source = sourceRaw as SourceId;
  }
  if (!hasDatabase()) {
    const filtered = applyFilter(SAMPLE_EVENTS, filter).slice(0, limit);
    return json({ events: filtered, filter });
  }
  const store = getStore();
  const events = await store.recentEvents(limit, filter);
  return json({ events, filter });
}
