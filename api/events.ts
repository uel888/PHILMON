import { getStore } from "./_lib/store.js";
import { json } from "./_lib/respond.js";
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

function clamp(raw: string | null, fallback: number): number {
  if (raw === null) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(500, n);
}

interface RecentEventsFilter {
  type?: CalamityType;
  region?: Region;
  source?: SourceId;
}

export default async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const limit = clamp(url.searchParams.get("limit"), 50);
  const filter: RecentEventsFilter = {};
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
  const store = getStore();
  const events = await store.recentEvents(limit, filter);
  return json({ events, filter });
}
