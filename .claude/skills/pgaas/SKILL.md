---
name: pgaas
description: Run, test and change PGaas, the read-only Postgres console (Spring Boot 4 / Java 25 backend, React 19 + Vite frontend) that watches many PostgreSQL servers and shows their databases, connection pools, sessions, settings and tables. Use when asked to start PGaas or its local Postgres, build the UI, add or change an API endpoint or dashboard view, add servers to watch, run the Testcontainers tests, or debug a server shown as down or a database shown as "no access".
---

# PGaas

A read-only console for PostgreSQL. One backend watches the server behind `PGAAS_DB_URL` plus any servers in `pgaas-servers.yml`, and serves the API and the built React UI on port 8090. `docs/` is the full reference (one topic per page, index in `docs/README.md`); this file is the working summary.

## The rule that matters most: read-only

PGaas must never be able to write to a database. Keep every layer of this intact:

- The API has only fixed `GET` endpoints. Never add `POST`/`PUT`/`DELETE`, and never run SQL that comes from the request. Schema, table and database names from the request are validated and passed as parameters or checked against the catalog, never concatenated in.
- Every Hikari pool (the configured one, each server's pool, each per-database pool) sets `read-only: true`, `readOnlyMode=always` and `connection-init-sql: SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY`. A new pool must copy all three.
- Tests assert that writes fail through every kind of pool. A new pool type needs the same test.

## Layout

| Path | What |
|------|------|
| `backend/src/main/java/dev/pgaas/pg/` | `ServerRegistry` (servers and their pools), `PgServer`, `PgaasProperties`, `PgInfoService` (server/pool/sessions/settings), `DashboardService`, `ExplorerService` (tables, schema, recent ops) |
| `backend/src/main/java/dev/pgaas/web/` | `PgController` (`/api/*`), `ExplorerController` (`/api/explorer/*`), `ApiErrorHandler` |
| `backend/src/main/java/dev/pgaas/config/WebConfig.java` | Cache headers so browsers don't keep an old UI build |
| `backend/src/main/resources/application.yml` | Ports, pool settings, `PGAAS_*` env vars, import of `pgaas-servers.yml` |
| `backend/src/test/java/dev/pgaas/PgaasApplicationTests.java` | JUnit 5 + Testcontainers (two Postgres servers + one unreachable) |
| `frontend/src/` | `App.tsx` (breadcrumb, server/db selectors, URL state, view), `Dashboard.tsx` (the one page: servers pane, databases pane, hosts Info/Tables), `Info.tsx`, `Explorer.tsx` (Tables view), `DataGrid.tsx`, `api.ts`, `format.ts` |
| `db/` | Init scripts for the local Postgres: read-only role, sample data, demo DBs `inventory` and `archive` (no access) |
| `pgaas-servers.example.yml` | Template for the git-ignored `pgaas-servers.yml` |

Git-ignored: `pgaas-servers.yml` (holds passwords; never commit it or print its passwords), `.env`, `backend/src/main/resources/static/` (built UI), `frontend/dist/`, `backend/target/`.

## Running

Needs Java 25+, Node 20+ and Docker.

```bash
docker compose up -d                                   # Postgres 17 on :5433 (pgaas-postgres), role pgaas_reader/reader
cd frontend && npm install && npm run build && cd ..   # builds the UI into backend/src/main/resources/static
cd backend && ./mvnw spring-boot:run                   # API + UI on http://localhost:8090
```

- UI hot reload: keep the backend running, `cd frontend && npm run dev`, open http://localhost:5174 (proxies `/api` to 8090).
- Jar: build the UI first, then `cd backend && ./mvnw clean package` and `java -jar target/pgaas-<version>.jar`. The jar contains whatever is in `static/` at build time.
- Health: http://localhost:8090/actuator/health.

## Checks before calling work done

```bash
cd backend && ./mvnw test          # needs Docker (Testcontainers postgres:17)
cd frontend && npm run build       # tsc -b + vite build
cd frontend && npm run lint        # oxlint
```

The UI cache-header test is skipped if the UI hasn't been built, so build it before `./mvnw test` when touching `WebConfig` or the UI.

## Configuration

Env vars (defaults in `application.yml`): `PGAAS_DB_URL` (`jdbc:postgresql://localhost:5433/pgaas`), `PGAAS_DB_USER` (`pgaas_reader`), `PGAAS_DB_PASSWORD` (`reader`), `PGAAS_SERVER_NAME` (`pgaas`), `PGAAS_POOL_NAME`, `PGAAS_POOL_MAX` (10), `PGAAS_POOL_MIN_IDLE` (2), `PGAAS_POOL_MAX_PER_DB` (3), `PGAAS_POOL_MAX_PER_SERVER` (5), `PGAAS_SERVERS_FILE` (`../pgaas-servers.yml`, relative to `backend/`), `PGAAS_PORT` (8090).

To watch more servers, copy `pgaas-servers.example.yml` to `pgaas-servers.yml` and list `id` (lowercase, digits, dashes; used as `?server=`), `url`, `username`, `password`. Recommend a role with `default_transaction_read_only = on` and `pg_monitor`.

## API

All `GET`. Every endpoint except `/api/servers` takes optional `server` (default: `PGAAS_SERVER_NAME`); single-database endpoints also take `db` (default: that server's configured database).

- `/api/servers`, `/api/dashboard`, `/api/databases` — whole-server views; a down server returns `"status": "down"` with the error instead of failing the request.
- `/api/status`, `/api/server`, `/api/pool`, `/api/activity`, `/api/tables`, `/api/settings`
- `/api/explorer/tables`, `/api/explorer/schemas`, `/api/explorer/tables/{schema}/{table}`, `/api/explorer/operations?limit=5[&schema=&table=]`

Behaviour to keep: other databases get a small pool opened on first use and closed when idle; databases the login can't connect to show as locked ("no access"); unknown servers and unknown, closed (`template0`) or malformed database names are refused; PGaas's own sessions are left out of Sessions and Recent ops; recent ops are capped at 5.

UI: one page, no tabs. Servers on the left; on the right the selected server's database cards, or Info (`info ▸` on a server row, `#info`) or Tables (`tables ▸` on a database card, `#tables`); `← databases` or Esc goes back. Server and database are kept in the URL (`?server=&db=`). Info refreshes pool every 2 s and server/sessions every 5 s; the status bar every 3 s.

## Releasing

Follow `docs/development.md#releasing`: it lists every file that carries the version. Add a `CHANGELOG.md` entry, and update the matching page in `docs/` (and screenshots in `docs/screenshots/` if the UI changed) for user-visible changes. Environment variables are documented only in `docs/configuration.md`, endpoints only in `docs/api.md`.

## Troubleshooting

| Symptom | Check |
|---------|-------|
| Backend fails to start, connection refused | `docker compose up -d`; local Postgres is on **5433**, not 5432 |
| A server shows **down** | Its URL, credentials or network; the card shows the JDBC error. Others keep working |
| Database shows "no access" | The login lacks `CONNECT` on it (expected for demo `archive`) |
| Sessions list is short | Role lacks `pg_monitor`, so other users' sessions are hidden |
| Old UI after a rebuild | Rebuild the UI before the backend/jar; hard-refresh |
| Demo DBs missing | Init scripts only run on a new volume. `docker compose down -v && docker compose up -d` deletes the local demo data: ask first |
| Tests fail to start | Docker must be running for Testcontainers |
