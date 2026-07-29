import { json } from "./_lib/respond.js";
import { ALL_CALAMITY_TYPES, ALL_REGIONS, ALL_SOURCE_IDS } from "../src/types.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function handler(_req: Request): Promise<Response> {
  return json({
    types: ALL_CALAMITY_TYPES,
    regions: ALL_REGIONS,
    sources: ALL_SOURCE_IDS,
  });
}
