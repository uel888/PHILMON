import { json } from "./_lib/respond.js";
import { hasDatabase } from "./_lib/sample-fallback.js";

export default async function handler(_req: Request): Promise<Response> {
  return json({
    status: "ok",
    uptimeMs: Math.round(process.uptime() * 1000),
    startedAt: new Date(Date.now() - Math.round(process.uptime() * 1000)).toISOString(),
    sourceCount: 3,
    mode: hasDatabase() ? "live" : "sample",
  });
}
