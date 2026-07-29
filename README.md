# PHILMON — Asia Calamity Monitor (Vercel)

Real-time, multi-source calamity aggregator with a Mindanao-priority dashboard and Telegram alerts. Deployed as a serverless stack on Vercel: static dashboard + per-route serverless API functions + Vercel Cron polling.

## Vercel architecture

```
Vercel project (this repo, uel888/PHILMON)
├── public/*                  static dashboard (Leaflet map, ticker, charts)
├── api/health.ts             GET /api/health
├── api/stats.ts              GET /api/stats
├── api/events.ts             GET /api/events?type=&region=&source=&limit=
├── api/events/[type].ts      GET /api/events/:type (earthquake|typhoon|…)
├── api/sources.ts            GET /api/sources
├── api/last-cycle.ts         GET /api/last-cycle
├── api/types.ts              GET /api/types (taxonomy)
├── api/cron/poll.ts          POST/GET  (Vercel Cron, every 3 minutes)
└── vercel.json               cron schedule + function config

External state (stateless functions, shared DB):
└── Turso (libSQL)           hosted SQLite-compatible DB
    ├── processed_events      dedup log + dashboard data
    └── cycle_state           most recent CycleResult for /api/last-cycle
```

Each serverless invocation creates a fresh process; libSQL is the shared state. Telegram dispatch uses an **IP-direct + SNI bypass** to reach api.telegram.org despite Globe Telecom's Amicus transparent proxy.

## Polling / Filter Rules

| Concern             | Setting                                                                |
| ------------------- | ----------------------------------------------------------------------- |
| Poll interval       | Vercel Cron `*/3 * * * *` (3 minutes)                                  |
| Magnitude floor     | `MIN_MAGNITUDE` (default **5.0**)                                      |
| Mindanao priority   | Lat 5.0°–10.0°N **AND** Lng 121.5°–126.8°E, **OR** keyword match         |
| Allowlist           | Every Telegram `chat_id` must appear in `ALLOWLIST_CHAT_IDS`            |
| Deduplication       | Turso `processed_events` keyed by `${source}:${id}`                     |

## Setup

```bash
cp .env.example .env
# fill in TELEGRAM_BOT_TOKEN, ALLOWLIST_CHAT_IDS, TURSO_*, CRON_SECRET
npm install
```

For local dev (uses libsql local file):

```bash
TURSO_DATABASE_URL="file:./data/calamity.db" npm run dev
```

## Run locally (legacy long-running mode)

If you'd rather not deploy to Vercel yet, the service still runs locally as a single Node process:

```bash
# Install
npm install
npm run build && npm start
# or: npm run dev  (tsx watch)
```

Local dev uses libsql's local-file mode (`file:./data/calamity.db`); production uses Turso.

## Deploy to Vercel

### Prerequisites (one-time setup)

1. **Turso account** — https://turso.tech (free tier works). Create a database and grab the connection URL + auth token.
2. **Vercel account** — https://vercel.com (you have one already).
3. **Telegram bot** — DM [@BotFather](https://t.me/BotFather) to create a bot; note the bot token.

### Two deployment paths

#### Path A — Vercel web UI (simplest)

1. Go to https://vercel.com/new
2. **Import** the `uel888/PHILMON` repo from GitHub
3. Vercel auto-detects it as a Node project; no framework config needed (vercel.json handles it)
4. On the "Configure Project" screen, add these environment variables:
   - `TELEGRAM_BOT_TOKEN` — from @BotFather
   - `ALLOWLIST_CHAT_IDS` — comma-separated chat IDs that can receive alerts
   - `TURSO_DATABASE_URL` — from your Turso DB
   - `TURSO_AUTH_TOKEN` — from your Turso DB
   - `CRON_SECRET` — any random string; used by Vercel Cron auth header
5. Click **Deploy**

That's it. Vercel:
- Serves the static dashboard at the project URL (e.g. `philmon.vercel.app`)
- Registers the cron schedule from `vercel.json`
- Routes every `/api/*` request to the right serverless function

#### Path B — Vercel CLI (from your terminal)

```bash
# Install CLI (or use npx vercel)
npx vercel login                    # OAuth to your Vercel account
export VERCEL_TOKEN=$(npx vercel token create --scope full)  # optional: programmatic

cd /Users/ivran/Documents/PHILMON

# First deploy (interactive)
npx vercel
# Follow prompts: scope to your user, link to existing or new project, accept defaults

# Subsequent deploys
npx vercel --prod

# Set env vars (one-time)
npx vercel env add TELEGRAM_BOT_TOKEN production
npx vercel env add ALLOWLIST_CHAT_IDS production
npx vercel env add TURSO_DATABASE_URL production
npx vercel env add TURSO_AUTH_TOKEN production
npx vercel env add CRON_SECRET production

# Verify
npx vercel ls
npx vercel inspect <project-name>
```

### Required env vars (all 5)

| Var | Where to get it |
|---|---|
| `TELEGRAM_BOT_TOKEN` | DM [@BotFather](https://t.me/BotFather) → `/newbot` |
| `ALLOWLIST_CHAT_IDS` | comma-separated numeric chat IDs; e.g. `59838581,-1001234567890` |
| `TURSO_DATABASE_URL` | Turso dashboard → DB → "Connect" → libSQL URL (`libsql://...`) |
| `TURSO_AUTH_TOKEN` | Turso dashboard → DB → "Tokens" |
| `CRON_SECRET` | any random string (e.g. `openssl rand -hex 32`); must match what `vercel.json` sends |

### Verifying deployment

After deploy, hit your project URL:

```
GET https://<your-project>.vercel.app/api/health
GET https://<your-project>.vercel.app/api/stats
```

If those return JSON, the dashboard and API are live. The cron will start firing on the next `*/3` minute boundary (e.g. `:00`, `:03`, `:06`, …). Telegram alerts start arriving in your allowlisted chats once new events are detected.

### Sources tried / not used

- **PHIVOLCS** — earthquake data is JavaScript-loaded on a 5.5 MB HTML shell; static scraping returns no rows. Documented.
- **ReliefWeb UN OCHA** — requires a registered `appname`; anonymous requests return 403. Documented.

The README above links to the test fixture for the GDACS adapter used to replace ReliefWeb.

## Dashboard API

| Method | Path                                       | Returns                                                       |
| ------ | ------------------------------------------ | ------------------------------------------------------------- |
| GET    | `/api/health`                              | `{ status, uptimeMs, sourceCount, startedAt }`                 |
| GET    | `/api/stats`                               | `{ totalProcessed, byType, byRegion, bySource, bySeverity, last24hCount, lastIngestedAt }` |
| GET    | `/api/sources`                             | list of registered sources                                    |
| GET    | `/api/events?type=&region=&source=&limit=` | `{ events, filter }`                                          |
| GET    | `/api/events/:type`                        | shortcut for `?type=`                                         |
| GET    | `/api/last-cycle`                          | most recent CycleResult with per-source breakdown              |
| GET    | `/api/types`                               | `{ types, regions, sources }` taxonomy                        |

## Test

```bash
npm test              # vitest run, 35 cases across 5 files
npm run typecheck    # tsc --noEmit (strict)
npm run typecheck:all # src + tests in one command
```

## Layout

```
api/                        Vercel serverless functions
  _lib/                     shared helpers (store, state, respond)
  health.ts                 GET /api/health
  stats.ts                  GET /api/stats
  events.ts                 GET /api/events
  events/[type].ts          GET /api/events/:type
  sources.ts                GET /api/sources
  last-cycle.ts             GET /api/last-cycle
  types.ts                  GET /api/types
  cron/poll.ts              Vercel Cron entry (every 3 min)

src/
  types.ts                  CalamityType, Region, Severity, CalamityEvent
  region.ts                 geographic region classifier
  store/
    libsqlStore.ts          Turso/local-file libSQL store (production)
    inMemoryStore.ts        in-memory store (tests + fallback)
    index.ts                barrel export
  services/
    calamityService.ts      orchestrator: parallel source fetch, dedup, broadcast
    telegramNotifier.ts     HTML formatter + allowlist gate + IP-direct bypass
  sources/
    base.ts                 CalamitySource interface + severity helpers
    usgsEarthquakes.ts      USGS earthquakes
    pagasaTyphoons.ts       PAGASA tropical cyclones
    gdacsDisasters.ts       GDACS global disasters

public/                      static dashboard
  index.html                Leaflet world map, ticker, hero, panels
  styles.css                dark theme + severity pills + map styles
  app.js                    vanilla-JS dashboard logic
  favicon.svg

tests/                      vitest suites (35 cases)
vercel.json                 cron schedule + function config
tsconfig.json               strict TS config (covers src/ + api/)
```

## Security Notes

- **Fail-closed allowlist.** `TelegramNotifier` rejects any chat id not in the allowlist locally — no HTTP request leaves the host.
- **HTML escaping.** `formatAlert` escapes user-supplied strings to prevent Telegram-side XSS via `parse_mode: HTML`.
- **Bot token hygiene.** Token is read from env, never logged, never committed.
- **Cron auth.** `/api/cron/poll` checks `Authorization: Bearer <CRON_SECRET>` and refuses all other calls (returns 401).
- **Dashboard XSS.** All USGS/GDACS-supplied strings rendered in the dashboard are escaped via `escapeHtml()`.
- **IP-direct Telegram bypass.** Uses Cloudflare DNS-over-HTTPS + IP+SNI to bypass Globe Telecom Amicus transparent proxy. Opt-in via `useDirectIp` (default true); tests disable it.
