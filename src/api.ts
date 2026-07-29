/**
 * Read-only HTTP API for the PHILMON dashboard.
 *
 * Endpoints:
 *   GET /api/health              uptime, last-cycle timestamp, source health
 *   GET /api/stats               aggregate counts (by type / region / source / severity)
 *   GET /api/events              recent events (filterable: type, region, source)
 *   GET /api/events/:type        recent events of a single type
 *   GET /api/sources             registered sources + their display names
 *   GET /api/last-cycle          most recent CycleResult with per-source breakdown
 *   GET /*                       static dashboard
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { Hono, type Context } from "hono";
import { serve, type ServerType } from "@hono/node-server";

import type { DedupeStore } from "./dedupeStore.js";
import type { CalamityService } from "./calamityService.js";
import type { CalamitySource } from "./sources/base.js";
import {
  ALL_CALAMITY_TYPES,
  ALL_REGIONS,
  ALL_SOURCE_IDS,
  isCalamityType,
  type CalamityType,
  type Region,
  type SourceId,
} from "./types.js";

export interface ApiServerOptions {
  dedupe: DedupeStore;
  service: CalamityService;
  sources: ReadonlyArray<CalamitySource>;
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
  const { dedupe, service, sources, publicDir, port } = options;
  const app = new Hono();

  // ---- JSON API ----
  app.get("/api/health", (c) => {
    const last = service.getLastCycle();
    return c.json({
      status: "ok",
      uptimeMs: Math.round(process.uptime() * 1000),
      startedAt: new Date(Date.now() - Math.round(process.uptime() * 1000)).toISOString(),
      lastCycleAt: last !== undefined ? new Date(last.finishedAt).toISOString() : null,
      sourceCount: sources.length,
    });
  });

  app.get("/api/stats", (c) => {
    return c.json(dedupe.stats());
  });

  app.get("/api/sources", (c) => {
    return c.json({
      sources: sources.map((s) => ({
        id: s.id,
        displayName: s.displayName,
        description: s.description,
      })),
    });
  });

  app.get("/api/events", (c) => {
    const limit = clampLimit(c.req.query("limit"), 50);
    const typeRaw = c.req.query("type");
    const regionRaw = c.req.query("region");
    const sourceRaw = c.req.query("source");
    const filter: Parameters<DedupeStore["recentEvents"]>[1] = {};
    if (typeRaw && isCalamityType(typeRaw)) filter.type = typeRaw as CalamityType;
    if (regionRaw && (ALL_REGIONS as ReadonlyArray<string>).includes(regionRaw)) filter.region = regionRaw as Region;
    if (sourceRaw && (ALL_SOURCE_IDS as ReadonlyArray<string>).includes(sourceRaw)) filter.source = sourceRaw as SourceId;
    const rows = dedupe.recentEvents(limit, filter);
    return c.json({ events: rows, filter: filter });
  });

  // Per-type shortcut.
  app.get("/api/events/:type", (c) => {
    const type = c.req.param("type");
    if (!isCalamityType(type)) return notFound(c);
    const limit = clampLimit(c.req.query("limit"), 50);
    const rows = dedupe.recentEvents(limit, { type: type as CalamityType });
    return c.json({ events: rows, type });
  });

  app.get("/api/last-cycle", (c) => {
    const last = service.getLastCycle();
    if (last === undefined) return c.json({ lastCycle: null });
    return c.json({
      lastCycle: {
        ...last,
        startedAt: new Date(last.startedAt).toISOString(),
        finishedAt: new Date(last.finishedAt).toISOString(),
      },
    });
  });

  app.get("/api/types", (c) => {
    return c.json({ types: ALL_CALAMITY_TYPES, regions: ALL_REGIONS, sources: ALL_SOURCE_IDS });
  });

  // ---- Static dashboard ----
  const root = resolve(publicDir);

  app.get("/", (c) => serveFile(c, join(root, "index.html")));

  app.get("*", (c) => {
    const reqPath = c.req.path === "/" ? "/index.html" : c.req.path;
    const candidate = resolve(root, "." + reqPath);
    if (!candidate.startsWith(root + "/") && candidate !== root) return notFound(c);
    return serveFile(c, candidate);
  });

  app.notFound((c) => {
    if (c.req.path.startsWith("/api/")) return c.json({ error: "not found" }, 404);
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
        if (server === undefined) { resolveStop(); return; }
        server.close((err) => {
          server = undefined;
          if (err !== undefined) rejectStop(err); else resolveStop();
        });
      }),
  };
}
