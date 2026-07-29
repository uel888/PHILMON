import { getStore } from "./_lib/store.js";
import { json } from "./_lib/respond.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function GET(): Promise<Response> {
  const store = getStore();
  await store.ready();
  return json({
    status: "ok",
    uptimeMs: Math.round(process.uptime() * 1000),
    startedAt: new Date(Date.now() - Math.round(process.uptime() * 1000)).toISOString(),
    sourceCount: 3,
  });
}
