# PHILMON — Asia Calamity Monitor

Real-time, multi-source calamity aggregator with a Mindanao-priority dashboard and Telegram alerts. The service polls authoritative feeds (USGS, PAGASA, GDACS), filters and classifies events across the Asia → Philippines → Mindanao hierarchy, and surfaces them on a professional dark-theme dashboard.

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                   Sources (parallel)                    │
│  ┌───────────┐  ┌───────────┐  ┌───────────┐            │
│  │   USGS    │  │  PAGASA   │  │  GDACS    │            │
│  │ (M≥4.5/wk)│  │ (typhoons)│  │ (multi)   │            │
│  └─────┬─────┘  └─────┬─────┘  └─────┬─────┘            │
│        │ normalize  │            │                     │
│        ▼            ▼            ▼                     │
│  ┌─────────────────────────────────────┐               │
│  │  Region classifier  (mindanao→ph→   │               │
│  │  asia→global) + Severity escalator  │               │
│  └────────────┬────────────────────────┘               │
│               ▼                                         │
│  ┌────────────────────┐  ┌──────────────────────┐       │
│  │  DedupeStore       │  │  TelegramNotifier    │       │
│  │  (SQLite WAL)      │  │  (allowlist gate)    │       │
│  │  + event log       │  │  per-type formatting │       │
│  └─────────┬──────────┘  └──────────┬───────────┘       │
│            ▼                        ▼                   │
│  ┌──────────────────────────────────────────────┐       │
│  │   Hono HTTP API + Vanilla-JS Dashboard       │       │
│  │   GET /api/{health,stats,sources,events,    │       │
│  │       events/:type,last-cycle,types}        │       │
│  │   GET /*  →  public/index.html              │       │
│  └──────────────────────────────────────────────┘       │
└─────────────────────────────────────────────────────────┘
```

## Calamity Coverage

| Type        | Source(s)         | Severity mapping                         |
| ----------- | ----------------- | ---------------------------------------- |
| Earthquake  | USGS, GDACS       | M (Green/Orange/Red)                     |
| Typhoon     | PAGASA, GDACS     | Saffir-Simpson Cat 1-5                   |
| Volcano     | GDACS             | Alert level                              |
| Fire        | GDACS             | Alert level                              |
| Flood       | GDACS             | Alert level                              |
| Tsunami     | GDACS             | Alert level                              |
| Landslide   | GDACS             | Alert level                              |
| Storm       | GDACS             | Alert level                              |

## Region Hierarchy

Every event is tagged with one of four regions (most-specific wins):

```
mindanao    →  Mindanao bbox OR keyword
philippines →  Philippines bbox OR keyword
asia        →  Asia bbox OR keyword
global      →  everything else
```

Mindanao-priority events get the "🚨 [MINDANAO PRIORITY]" header in Telegram.

## Sources

| Source   | URL                                                                | Auth | Auth-replacement rationale |
| -------- | ------------------------------------------------------------------ | ---- | --------------------------- |
| USGS     | `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson` | none | global earthquakes (M4.5+ / week, post-filter to M≥5.0) |
| PAGASA   | `https://www.pagasa.dost.gov.ph/climate/tropical-cyclone-information?format=feed&type=rss` | none | Philippine tropical cyclones |
| GDACS    | `https://www.gdacs.org/xml/rss.xml`                                 | none | UN OCHA global disaster alerts (fires, floods, volcanoes, cyclones, earthquakes) |

### Sources tried but not viable in this build

- **PHIVOLCS** — earthquake data is loaded via JavaScript on a 5.5 MB HTML shell; static scraping returns no data. Would need a headless browser or a different feed.
- **ReliefWeb UN OCHA** — the `/v2/disasters` API requires a registered `appname`; `philmon` was rejected with 403.

## Polling / Filter Rules

| Concern             | Setting                                                                |
| ------------------- | ----------------------------------------------------------------------- |
| Poll interval       | `POLL_INTERVAL_MS` (default **180000** = 3 minutes)                     |
| Magnitude floor     | `MIN_MAGNITUDE` (default **5.0**)                                      |
| Allowlist           | Every Telegram `chat_id` must appear in `ALLOWLIST_CHAT_IDS` (comma-separated). Off-list ids are rejected **before** any HTTP call. |
| Deduplication       | SQLite `processed_events` keyed by `${source}:${id}`; idempotent.    |
| Region              | Auto-classified via bbox + keyword cascade.                             |
| Dashboard port      | `PORT` (default **3000**) — serves `public/` and the JSON API.         |

## Setup

```bash
cp .env.example .env
# fill in TELEGRAM_BOT_TOKEN and ALLOWLIST_CHAT_IDS
npm install
```

## Run

```bash
npm start              # production: node dist/index.js
npm run dev            # dev: tsx watch src/index.ts
```

Open `http://localhost:3000` for the dashboard. The first poll runs immediately, then every 3 minutes.

## Dashboard API

| Method | Path                                       | Returns                                                       |
| ------ | ------------------------------------------ | ------------------------------------------------------------- |
| GET    | `/api/health`                              | `{ status, uptimeMs, sourceCount, lastCycleAt, startedAt }`   |
| GET    | `/api/stats`                               | `{ totalProcessed, byType{}, byRegion{}, bySource{}, bySeverity{}, last24hCount, lastIngestedAt }` |
| GET    | `/api/sources`                             | `{ sources: [{ id, displayName, description }] }`              |
| GET    | `/api/events?type=&region=&source=&limit=` | `{ events: [...] }` (filterable)                              |
| GET    | `/api/events/:type`                        | shortcut for `?type=`                                         |
| GET    | `/api/last-cycle`                          | per-source + aggregate cycle stats                            |
| GET    | `/api/types`                               | taxonomy: types, regions, sources                             |
| GET    | `/`, `/app.js`, `/styles.css`, `/favicon.svg` | Static dashboard assets                                    |

## Test

```bash
npm test               # vitest run, 46 cases across 6 files
npm run typecheck
```

## Layout

```
src/
  index.ts              entry point + graceful shutdown
  config.ts             env loader (fails fast on misconfig)
  types.ts              CalamityType, Region, Severity, CalamityEvent, ...
  region.ts             geographic region classifier (bbox + keyword cascade)
  api.ts                Hono HTTP API + static file server
  telegramNotifier.ts   HTML formatter + allowlist-gated dispatcher (per-type)
  calamityService.ts    polling-cycle orchestrator (parallel source fetch)
  dedupeStore.ts        SQLite (WAL) dedup store + event log + stats
  sources/
    base.ts             CalamitySource interface + severity helpers
    usgsEarthquakes.ts  USGS earthquakes
    pagasaTyphoons.ts   PAGASA tropical cyclones
    gdacsDisasters.ts   GDACS global disaster alerts (multi-type)
public/
  index.html            dashboard markup
  styles.css            dark theme + severity pills + responsive grid
  app.js                vanilla-JS dashboard logic with filters
  favicon.svg           inline SVG icon
tests/
  *.test.ts             vitest suites
  fixtures/usgs-sample.json
.github/
  workflows/ci.yml      CI on push/PR (Node 20.x + 22.x)
  PULL_REQUEST_TEMPLATE.md
  ISSUE_TEMPLATE/
```

## Security Notes

- **Fail-closed allowlist.** `TelegramNotifier` rejects any chat id not in the allowlist locally — no HTTP request leaves the host.
- **HTML escaping.** `formatAlert` escapes user-supplied strings to prevent Telegram-side XSS via `parse_mode: HTML`.
- **Bot token hygiene.** Token is read from env, never logged, never committed. `.env` is `chmod 600` and gitignored.
- **Dashboard XSS.** All USGS/GDACS-supplied strings rendered in the dashboard are escaped via `escapeHtml()`.
- **SQLite WAL.** Concurrent readers (dashboard) + single writer (polling); the service is single-process by design.
- **Source isolation.** Each source's `fetch()` is wrapped in a try/catch; one source's failure does not block the others. The orchestrator surfaces per-source errors via `/api/last-cycle`.
