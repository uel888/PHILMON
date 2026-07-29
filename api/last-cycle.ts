import { json } from "./_lib/respond.js";
import { hasDatabase } from "./_lib/sample-fallback.js";
import { getStore } from "./_lib/store.js";
import { loadLastCycle } from "./_lib/state.js";
import { SAMPLE_LAST_CYCLE } from "../src/sample/index.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function handler(_req: Request): Promise<Response> {
  if (!hasDatabase()) return json({ lastCycle: SAMPLE_LAST_CYCLE });
  const store = getStore();
  await store.ready();
  const last = await loadLastCycle(store as any);
  if (last === null) return json({ lastCycle: null });
  return json({
    lastCycle: {
      ...last,
      startedAt: new Date(last.startedAt).toISOString(),
      finishedAt: new Date(last.finishedAt).toISOString(),
    },
  });
}
