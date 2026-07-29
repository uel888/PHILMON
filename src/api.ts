/**
 * Read-only HTTP API for the Calamity dashboard.
 *
 * Endpoints (all JSON unless noted):
 *   GET  /api/health              service liveness + uptime + last cycle ts
 *   GET  /api/stats               aggregate counts (total, mindanao, last 24h)
 *   GET  /api/events?limit=N      recent events (newest first)
 *   GET  /api/events/mindanao     recent Mindanao-priority events only
 *   GET  /api/last-cycle          most recent CycleResult
 *   GET  /*                       static files from PUBLIC_DIR (dashboard)
 *
 * Implemented with Hono — minimal, ESM-native, runs on @hono/node-server.
 * Binding happens in start(); tests can use the in-process `app.request()`
 * without ever opening a real port.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { Hono, type Context } from "hono";
import { serve, type ServerType } from "@hono/node-server";

import type { DedupeStore } from "./dedupeStore.js";
import type { CalamityService, LastCycle } from "./calamityService.js";

export interface ApiServerOptions {
  dedupe: DedupeStore;
  service: CalamityService;
  publicDir: string;
  port: number;
}

export interface ApiServerHandle {
  app: Hono;
  start: () => Promise<{ port: number }>;
  stop: () => Promise<void>;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

function contentTypeFor(path: string): string {
  return MIME[extname(path).toLowerCase()] ?? "application/octet-stream";
}

function clampLimit(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(500, n);
}

function notFound(c: Context): Response {
  return c.json({ error: "not found" }, 404);
}

export function createApiServer(options: ApiServerOptions): ApiServerHandle {
  const { dedupe, service, publicDir, port } = options;
  const app = new Hono();

  // ---- JSON API ----
  app.get("/api/health", (c) => {
    const last = service.getLastCycle();
    return c.json({
      status: "ok",
      uptimeMs: Math.round(process.uptime() * 1000),
      startedAt: new Date(
        Date.now() - Math.round(process.uptime() * 1000),
      ).toISOString(),
      lastCycleAt:
        last !== undefined ? new Date(last.finishedAt).toISOString() : null,
    });
  });

  app.get("/api/stats", (c) => {
    return c.json(dedupe.stats());
  });

  app.get("/api/events", (c) => {
    const limit = clampLimit(c.req.query("limit"), 50);
    return c.json({ events: dedupe.recentEvents(limit) });
  });

  app.get("/api/events/mindanao", (c) => {
    const limit = clampLimit(c.req.query("limit"), 50);
    return c.json({ events: dedupe.mindanaoEvents(limit) });
  });

  app.get("/api/last-cycle", (c) => {
    const last: LastCycle | undefined = service.getLastCycle();
    if (last === undefined) {
      return c.json({ lastCycle: null });
    }
    return c.json({
      lastCycle: {
        startedAt: new Date(last.startedAt).toISOString(),
        finishedAt: new Date(last.finishedAt).toISOString(),
        durationMs: last.finishedAt - last.startedAt,
        ...last.result,
      },
    });
  });

  // ---- Static file serving for the dashboard ----
  const root = resolve(publicDir);

  app.get("/", (c) => serveFile(c, join(root, "index.html")));

  app.get("*", (c) => {
    const reqPath = c.req.path === "/" ? "/index.html" : c.req.path;
    // Defend against path traversal.
    const candidate = resolve(root, "." + reqPath);
    if (!candidate.startsWith(root + "/") && candidate !== root) {
      return notFound(c);
    }
    return serveFile(c, candidate);
  });

  app.notFound((c) => {
    if (c.req.path.startsWith("/api/")) {
      return c.json({ error: "not found" }, 404);
    }
    return notFound(c);
  });

  function serveFile(c: Context, filePath: string): Response {
    if (!existsSync(filePath)) return notFound(c);
    const stat = statSync(filePath);
    if (!stat.isFile()) return notFound(c);
    const body = readFileSync(filePath);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": contentTypeFor(filePath),
        "Cache-Control": "no-cache",
      },
    });
  }

  let server: ServerType | undefined;

  return {
    app,
    start: () =>
      new Promise<{ port: number }>((resolveStart) => {
        server = serve({ fetch: app.fetch, port }, (info) => {
          // eslint-disable-next-line no-console
          console.log(`[api] dashboard listening on http://localhost:${info.port}`);
          resolveStart({ port: info.port });
        });
        server.on("error", (err) => {
          // eslint-disable-next-line no-console
          console.error(`[api] server error: ${err.message}`);
        });
      }),
    stop: () =>
      new Promise<void>((resolveStop, rejectStop) => {
        if (server === undefined) {
          resolveStop();
          return;
        }
        server.close((err) => {
          server = undefined;
          if (err !== undefined) rejectStop(err);
          else resolveStop();
        });
      }),
  };
}
