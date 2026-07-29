import { getStore } from "./_lib/store.js";
import { loadLastCycle } from "./_lib/state.js";
import { json } from "./_lib/respond.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function GET(): Promise<Response> {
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
