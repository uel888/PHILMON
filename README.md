# Calamity Notifier
<!-- BADGES -->
[![CI](https://github.com/uel888/PHILMON/actions/workflows/ci.yml/badge.svg)](https://github.com/uel888/PHILMON/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](#license)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-339933)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/typescript-strict-3178c6)](https://www.typescriptlang.org)

Real-time backend + dashboard that polls the **USGS GeoJSON earthquake feed**, filters events of interest, dispatches formatted alerts to a Telegram chat allowlist, and exposes a live monitoring dashboard.

## Architecture

```
┌────────────────┐  fetchFeatures()   ┌─────────────────┐
│  USGSClient    │ ─────────────────▶ │  Normalized     │
│  (HTTP + parse)│                    │  Event[]        │
└────────────────┘                    └────────┬────────┘
                                                │ minMagnitude filter
                                                ▼
        ┌─────────────────┐   markIfNew()
        │  DedupeStore    │ ───▶ already seen? skip
        │  (SQLite WAL)   │      (also: full event log for dashboard)
        └─────────────────┘
                  │
                  ▼
        ┌─────────────────┐   broadcast()
        │ TelegramNotifier│ ───▶ allowlist gate ─▶ Bot API
        └─────────────────┘
                  ▲
                  │
┌─────────────────┴───────────────┐
│  Hono HTTP API + Static UI      │
│  GET /api/{health,stats,        │
│      events,events/mindanao,    │
│      last-cycle}                │
│  GET /*  → public/index.html    │
└─────────────────────────────────┘
                ▲ polling + LastCycle in mem
┌───────────────┴───────────────┐
│  index.ts (orchestrator)      │
└───────────────────────────────┘
```

## Polling / Filter Rules

| Concern             | Setting                                                                |
| ------------------- | ----------------------------------------------------------------------- |
| Poll interval       | `POLL_INTERVAL_MS` (default **180000** = 3 minutes)                     |
| Magnitude floor     | `MIN_MAGNITUDE` (default **5.0**)                                      |
| Mindanao priority   | Lat 5.0°–10.0°N **AND** Lng 121.5°–126.8°E, **OR** place/title matches `Mindanao`, `Davao`, `Surigao`, `Cotabato`, `Zamboanga` (case-insensitive). |
| Allowlist           | Every Telegram `chat_id` must appear in `ALLOWLIST_CHAT_IDS` (comma-separated). Off-list ids are rejected **before** any HTTP call. |
| Deduplication       | SQLite `processed_events` keyed by USGS `id`; `INSERT OR IGNORE` is idempotent across restarts. |
| Dashboard port      | `PORT` (default **3000**) — serves `public/` and the JSON API. |

## Setup

```bash
cp .env.example .env
# fill in TELEGRAM_BOT_TOKEN and ALLOWLIST_CHAT_IDS
npm install
```

## Run

```bash
npm start              # build + run dist/ (production)
npm run dev            # tsx watch
```

Open `http://localhost:3000` for the dashboard. The service runs an
initial poll immediately, then every 3 minutes.

## Dashboard API

| Method | Path                         | Returns                                       |
| ------ | ---------------------------- | --------------------------------------------- |
| GET    | `/api/health`                | `{ status, uptimeMs, startedAt, lastCycleAt }`|
| GET    | `/api/stats`                 | `{ totalProcessed, mindanaoCount, last24hCount, lastProcessedAt }` |
| GET    | `/api/events?limit=N`        | `{ events: EventLogEntry[] }` (newest first, default 50) |
| GET    | `/api/events/mindanao?limit=N` | Mindanao-priority subset only               |
| GET    | `/api/last-cycle`            | `{ lastCycle: { fetched, qualifying, dispatched, skippedDuplicate, rejectedByAllowlist, errors[], durationMs, startedAt, finishedAt } \| null }` |
| GET    | `/`, `/app.js`, `/styles.css`, `/favicon.svg` | Static dashboard assets |

## Test

```bash
npm test         # vitest run, 45 cases
npm run typecheck
```

## Layout

```
src/
  index.ts              entry point + graceful shutdown
  config.ts             env loader (fails fast on misconfig)
  types.ts              USGS + internal types
  mindanaoDetector.ts   bbox ∪ keyword detector
  usgsClient.ts         HTTP fetch + runtime-validated parser + normalize
  dedupeStore.ts        SQLite (WAL) dedup store + event log + stats
  telegramNotifier.ts   HTML formatter + allowlist-gated dispatcher
  calamityService.ts    polling-cycle orchestrator
  api.ts                Hono HTTP API + static file server
public/
  index.html            dashboard markup
  styles.css            dark theme + severity color scale
  app.js                vanilla-JS dashboard logic
  favicon.svg           inline SVG icon
tests/
  *.test.ts             vitest suites (mindanao, dedupe, telegram, calamityService, api)
  fixtures/usgs-sample.json
```

## Security Notes

- **Fail-closed allowlist.** `TelegramNotifier` rejects any chat id not in the allowlist locally — no HTTP request leaves the host.
- **HTML escaping.** `formatAlert` escapes user-supplied strings (USGS `place`) to prevent Telegram-side XSS via `parse_mode: HTML`.
- **Bot token hygiene.** Token is read from env, never logged, never committed. `.env` is `chmod 600` and gitignored.
- **Dashboard XSS.** All USGS-supplied strings rendered in the dashboard are escaped via `escapeHtml()`.
- **SQLite WAL.** Concurrent readers (dashboard) + single writer (polling); the service is single-process by design.
