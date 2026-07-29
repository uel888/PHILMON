import { json, notFound } from "../_lib/respond.js";
import { hasDatabase } from "../_lib/sample-fallback.js";
import { getStore } from "../_lib/store.js";
import { SAMPLE_EVENTS } from "../../src/sample/index.js";
import { isCalamityType, type CalamityType } from "../../src/types.js";

export default async function handler(
  req: Request,
  ctx: { params: Record<string, string> },
): Promise<Response> {
  const type = ctx.params["type"];
  if (!type || !isCalamityType(type)) return notFound("unknown calamity type");
  const url = new URL(req.url);
  const limit = Math.max(1, Math.min(500, Number.parseInt(url.searchParams.get("limit") ?? "50", 10) || 50));
  if (!hasDatabase()) {
    const events = SAMPLE_EVENTS
      .filter((e) => e.type === type)
      .sort((a, b) => b.ingestedAt - a.ingestedAt)
      .slice(0, limit);
    return json({ events, type });
  }
  const store = getStore();
  return json({ events: await store.recentEvents(limit, { type: type as CalamityType }), type });
}
