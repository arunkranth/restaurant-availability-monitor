# Restaurant Availability Monitor

---

## Overview

This repository delivers a full-stack monitoring platform that continually verifies whether restaurant listings on third-party delivery marketplaces reflect the hours and status expected by the operations team. A single `make up` command boots the entire stack, provisions the database schema + seed data, and starts:

- A scraper service that polls marketplace pages and pushes structured availability checks.
- An API service that stores history, resolves mismatches against expected hours, and emits alerts.
- A React dashboard for operations to supervise live status and acknowledge alerts.
- Supporting infrastructure: PostgreSQL for persistence and Mailpit for development email testing.

The goal is to enable an ops manager to identify “order tablet off” incidents within minutes, validate resolution, and maintain audit history without manual intervention.

---

## Architecture & Tech Stack

| Layer                    | Technology                                           | Responsibilities                                                                 |
|--------------------------|-------------------------------------------------------|----------------------------------------------------------------------------------|
| Scraper (`/scraper`)     | Node 20 · TypeScript · Axios · Luxon                 | Fetches public marketplace pages, normalises availability + business hours       |
| API (`/server`)          | Node 20 · Express · Prisma · PostgreSQL · Nodemailer | Exposes REST APIs, persists checks & alerts, drives email notifications          |
| Frontend (`/web`)        | React 18 · Vite · TypeScript                         | Provides live dashboard, alert acknowledgements, and history drill-down          |
| Database                 | PostgreSQL 15 (Docker)                               | Stores chains, locations, operating windows, availability checks, alerts        |
| Infrastructure           | Docker Compose · Make · Mailpit                      | One-command environment, SMTP sandbox, container lifecycle management           |
| Testing                  | Mocha · Chai · Sinon · Supertest                     | Integration suites for API alert behaviour                                       |

Security hardening features:

- Shared-secret authentication for internal scraper→API traffic (`x-scraper-secret` header).
- Helmet-secured HTTP headers and per-IP rate limiting on all public API routes.
- Strict `.env` validation with immediate fail-fast on missing configuration.
- ESG-friendly logging.

---

## Repository Layout

```
.
├── Makefile                         # make up/down/logs helpers
├── docker-compose.yml               # Service orchestration
├── server/                          # API service (Express + Prisma)
├── scraper/                         # Scraper service
├── web/                             # React dashboard
└── env                              # Environment Specific Variables
```

---

## Prerequisites

| Requirement          | Notes                                                                 |
|----------------------|-----------------------------------------------------------------------|
| Docker & Docker Compose | Required for the one-command bring-up (`Docker Desktop`) |
| GNU Make             | Used to wrap Docker commands                                          |
| Node.js ≥ 20 | Only necessary if running services outside Docker for local dev      |
| `.env` file in repo root | See [Environment Configuration](#environment-configuration)         |

> **Tip:** If you already have Node 18 installed locally, rely on Docker containers to avoid version mismatch warnings. Each service’s Dockerfile pins Node 20.

---

## Quick Start

1. **Clone and bootstrap**
   ```bash
   git clone https://github.com/arunkranth/restaurant-availability-monitor
   Update .env   # if you want to change the ports and environment values
   cd restaurant-availability-monitor
   ```

2. **Bring the stack up**
   ```bash
   make up
   ```
   The Make target builds Docker images, runs Prisma `db push` + `seed`, and starts services. On success you’ll see endpoints:
   - Frontend: `http://localhost:5173`
   - API health: `http://localhost:4000/health`
   - Scraper health: `http://localhost:9999/alive`
   - Mailpit UI: `http://localhost:8025`
   - PostgreSQL: `localhost:5432` (host port configurable via `.env`)

3. **Watch logs (optional)**
   ```bash
   make logs
   # or per-service
   make logs-api
   make logs-scraper
   ```

4. **Shut everything down**
   ```bash
   make down            # stop containers
   make clean           # stop + drop volumes (full reset)
   ```

---

## Environment Configuration

All configuration lives in the root `.env` file and is injected into each container. The API enforces the presence of required variables via runtime validation—missing entries will abort startup.

### Core Variables

| Key                         | Required | Default (dev)                 | Description                                                          |
|-----------------------------|----------|-------------------------------|----------------------------------------------------------------------|
| `APP_URL`                   | ✅        | `http://localhost`            | Base URL used for healthcheck probes                                 |
| `WEB_APP_ORIGIN`            | ✅        | `http://localhost:5173`       | CORS allow-list for the API                                          |
| `API_BASE_URL`              | ✅        | `http://api:4000`             | Internal URL used by the scraper container to reach the API          |
| `VITE_API_URL`              | ✅        | `http://localhost:4000`       | API endpoint consumed by the frontend build                          |
| `API_PORT` / `WEB_PORT` / `SCRAPER_PORT` | ✅ | `4000` / `5173` / `9999`    | Service ports exposed on the host                                    |
| `POSTGRES_PORT`             | ✅        | `5432`                        | Host port mapping for PostgreSQL                                     |
| `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` | ✅ | `restaurant_availability_monitor`, `monitor_app`, generated | Credentials for Postgres and Prisma |
| `DATABASE_URL`              | ✅        | `postgresql://…`              | Prisma connection string (containers use service name `postgres`)    |
| `SCRAPER_SHARED_SECRET`     | ✅        | Random 32-char hex            | Shared secret for `/internal` API routes (scraper → API). Keep private. |
| `API_RATE_LIMIT_WINDOW_MS`  | ✅        | `60000`                       | Rolling window (ms) for API rate limiting                            |
| `API_RATE_LIMIT_MAX`        | ✅        | `120`                         | Requests per IP per window for public `/api/*` routes                |
| `SMTP_HOST` / `SMTP_PORT`   | ✅        | `mailpit` / `1025`            | SMTP settings for Nodemailer                                         |
| `FROM_EMAIL` / `ALERT_EMAIL`| ✅        | `monitor@example.com` / `ops@example.com` | Sender & recipient for alert notifications               |
| `SCRAPE_INTERVAL_MS`        | ✅        | `60000`                       | Polling interval (ms) for the scraper cycle                          |

> **Hardening note:** In production, set `WEB_APP_ORIGIN` to the deployed dashboard domain, choose high-entropy secrets, and tune rate limit thresholds to match expected traffic.

---

## How Scraping Works

1. **Source of truth:** The scraper uses Axios to perform HTTP GET requests against public restaurant pages listed in the database (`location.url`). No authenticated APIs are required.
2. **Parsing:** We evaluate this script in a Node VM sandbox to extract `SECTION_BASIC_INFO`, including current status text, timing descriptions, and customised operating hours.
3. **Normalisation:** Opening hours are translated into 24-hour windows with support for overnight spans (e.g., 09:30 → 02:30 the next day). Luxon handles timezone-aware comparisons.
4. **Availability logic:** We derive a `status` of `AVAILABLE`, `UNAVAILABLE`, or `UNKNOWN` by inspecting the status strings, “open now” flags, HTTP status codes, and failure scenarios (timeouts mark locations unavailable).
5. **Expected window:** Using the same operating hours, the scraper computes whether we *expect* the location to be serving at the moment (`expectedOpen`). This ensures the API receives a single source of truth for “should be open”.
6. **Reporting:** For each cycle, the scraper POSTs `cycleStartedAt` and an array of checks to `POST /internal/checks` (authenticated via `x-scraper-secret`). The payload includes:
   ```json
   {
     "locationId": "<uuid>",
     "status": "UNAVAILABLE",
     "httpStatus": 503,
     "durationMs": 812,
     "observedAt": "2024-05-20T18:45:12.345Z",
     "expectedOpen": true,
     "expectedWindow": { "openTime": "09:30", "closeTime": "02:30", "isOpenNow": true },
     "openingHours": [ { "dayOfWeek": 1, "openTime": "09:30", "closeTime": "02:30" }, ... ],
     "rawSignal": "..."            // truncated diagnostic string
   }
   ```
7. **Resilience:** Each cycle logs duration + status per location. HTTP timeouts or parse failures are caught, and the cycle continues across remaining locations.

---

## How Alerts Work

Alerting resides in the API service (`server/src/app.ts`) and follows a deterministic flow:

1. **Persistence:** Every check is recorded in `AvailabilityCheck`. The location’s `currentStatus` & `lastCheckedAt` fields are updated.
2. **Mismatch detection:** A mismatch is defined as:
   - `expectedOpen === true` but observed status is not `AVAILABLE`..
3. **Alert lifecycle:**
   - If no active alert exists or the note/status changed, a new `Alert` row is created with `previousStatus`, `currentStatus`, and contextual note.
   - Nodemailer delivers an email (subject: `⚠ Availability alert: <Location> is <Status>`) via Mailpit/SMTP. The alert is marked `emailSent`.
   - Once the store recovers (scraper reports `expectedOpen === true` and `status === AVAILABLE`), the API auto-acknowledges any outstanding alert.
4. **Manual acknowledgement:** Operators can PATCH `/api/alerts/:id/ack` to mark alerts done. Acknowledged alerts are excluded from active lists but remain in history.

Mailpit (http://localhost:8025) collects email notifications during development. In production, configure SMTP to deliver to your incident inbox or escalation pipeline.

---

## API Surface

| Method & Path                     | Auth                        | Description                                                         |
|-----------------------------------|-----------------------------|---------------------------------------------------------------------|
| `GET /health`                     | Public                      | Liveness probe                                                      |
| `GET /api/locations`              | Public                      | List active locations with latest check, expected window, alert info |
| `GET /api/locations/:id/checks`   | Public (UUID validated)     | Last 200 historic checks for a location                             |
| `GET /api/alerts`                 | Public                      | Active (unacknowledged) alerts                                      |
| `PATCH /api/alerts/:id/ack`       | Public (UUID validated)     | Marks an alert as acknowledged                                      |
| `GET /api/summary`                | Public                      | Aggregated counts (total/available/unavailable/unknown)             |
| `GET /internal/locations`         | Requires `x-scraper-secret` | Scraper target list (id, url, timezone)                             |
| `POST /internal/checks`           | Requires `x-scraper-secret` | Payload of checks from scraper cycle                                |

> Rate limiting is enforced on the `/api/*` namespace. Exceeding `API_RATE_LIMIT_MAX` within the configured window yields `429 Too Many Requests`.

---

## Frontend Highlights

- React + Vite single-page dashboard served on port `5173`.
- Consumes the API via `VITE_API_URL` (injected at build time from root `.env`).
- Displays each location with colour-coded status, expected window text, last check time, and active alert badge.
- Includes history modal & alert acknowledgment workflows (fetching `/api/locations/:id/checks` and `/api/alerts`).
- Styled to align with the colour palette guidelines (deep blues, teal gradients), without inline styles.

To hack on the UI outside Docker:
```bash
cd web
npm install
VITE_API_URL=http://localhost:4000 npm run dev
```

---

## Database & Prisma

- **Schema:** Defined in `server/prisma/schema.prisma`, featuring `Chain`, `Location`, `OperatingHour`, `AvailabilityCheck`, and `Alert`.
- **Seeding:** `prisma db seed` (executed automatically on API container startup).
- **Operating hours** are refreshed idempotently—runtime status fields persist between restarts.

### Inspecting the database

```bash
# Open a psql shell
docker exec -it postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"

# List tables
\dt

# Inspect recent availability checks
SELECT location_id, status, observed_at FROM "AvailabilityCheck" ORDER BY observed_at DESC LIMIT 10;
```

Feel free to connect with GUI tools (TablePlus, PGAdmin, DBeaver) using host `localhost`, port `POSTGRES_PORT`, and the credentials in `.env`.

---

## Testing & Quality Gates

- **API integration tests** (`server/tests/api.integration.test.js`) stub Prisma and the email service to validate:
  - Alert creation only on mismatches.
  - Automatic acknowledgement on recovery.
  - Zod validation errors (invalid UUIDs) return HTTP 400.
- **Run tests:**
  ```bash
  cd server
  npm install          # once
  npm test
  ```
- TypeScript builds (`npm run build`) are executed in Docker image builds to prevent runtime TS regressions.

---

## Security & Operational Considerations

- **Secrets:** Replace `SCRAPER_SHARED_SECRET`, `POSTGRES_PASSWORD`, and SMTP credentials in production. Rotate regularly.
- **Transport security:** Production deployments should sit behind TLS (reverse proxy / load balancer). CORS should be limited to the official dashboard domain.
- **Rate limiting:** Tune `API_RATE_LIMIT_MAX` based on expected dashboard/API consumer traffic. Consider WAF integration for additional abuse protection.
- **Observability:** Current logs are stdout-streamed. For production, forward Docker logs to centralized systems (ELK, Loki, CloudWatch) and add structured metadata.
- **Scaling:** For tens of thousands of restaurants, consider:
  - Horizontal scaling of scraper pods with partitioned queues (e.g., SQS).
  - Moving from per-cycle HTTP POSTs to a message bus to decouple ingestion from persistence.
  - Sharding `AvailabilityCheck` history or offloading to data warehouse for analytics.

---

## Troubleshooting

| Symptom | Diagnosis & Resolution |
|---------|------------------------|
| `API` container exits immediately with Zod error | A required env variable is missing or malformed. Verify `.env` values against the table above. |
| Frontend throws “`VITE_API_URL is not defined`” | Ensure `VITE_API_URL` is set in `.env` **before** running `make up` or `npm run dev` for the web project. |
| Scraper logs `unauthorized` | The shared secret in `.env` must match across API, scraper, and frontend builds. Restart the stack after updating. |
| Alerts fire for every status change | Confirm the expected windows are accurate; adjust schedules in `server/prisma/seed.ts` or allow the scraper to send updated `openingHours`. |
| Emails aren’t visible | Visit Mailpit at `http://localhost:8025`. If empty, ensure the API logs show “📧 Alert sent…”. For real SMTP, update `SMTP_HOST/PORT` and credentials. |
| PostgreSQL connection refused | Check container health (`make status`). Ports may be occupied; adjust `POSTGRES_PORT` in `.env` if necessary. |
| Rate limiting blocks legitimate traffic | Raise `API_RATE_LIMIT_MAX` or reduce `API_RATE_LIMIT_WINDOW_MS`. Remember to restart the API container after changes. |
| `npm install` warns about Node version | Local Node 18 is fine when using Docker. For local-only development, install Node ≥ 20 via nvm. |

---

## Make Targets Reference

```
make up           # build & start all services (idempotent)
make down         # stop everything (containers stay removed)
make restart      # rebuild & restart all services
make logs-api     # tail API logs
make status       # show container status
make clean        # full cleanup, including volumes & networks
```

---

## Deployment Notes

- **Production secrets** should be injected through a secrets manager (Vault, SSM Parameter Store, etc.) instead of `.env` files.
- **Images**: CI/CD can leverage the Dockerfiles in `server/`, `scraper/`, and `web/`. Compose can be replaced by Kubernetes manifests for multi-region deployments.
- **Mailpit swap**: For staging/production, remove the Mailpit service and plug in a real SMTP service (SES, SendGrid). Ensure environment variables follow suit.
- **Monitoring**: Add health probes to orchestrators (`/health`, `/alive`). Extend logs with structured JSON for metrics ingestion.

---

## Additional Resources

- `server/prisma/schema.prisma` — authoritative schema definition.
- `server/prisma/seed.ts` — seed data with documented operating hours.
- `server/tests/api.integration.test.js` — canonical reference for alert behaviour.

---

