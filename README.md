# PGaas — Postgres as a Service (read-only console)

PGaas connects to a PostgreSQL server through a Spring Boot datasource and shows what is going on in it through a terminal-styled React UI made of tables. A dashboard lists every database on the server. Pick one to see its server details, the live state of its connection pool, its sessions and settings, and its tables, each with its schema and recent operations.

It is **read-only**: the API has only fixed `GET` endpoints, never runs user-supplied SQL, and no connection pool can write. Every pool, including those opened for other databases, is set to read-only (`hikari.read-only`, `readOnlyMode=always`), and each session runs `SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY`. Tests check that writes through the pools fail.

The current version is **0.4.0**. See [CHANGELOG.md](CHANGELOG.md) and the [releases](https://github.com/Himanshu-Koshti-lab/PGaas/releases).

![PGaas dashboard](docs/dashboard.png)

## Stack

| Part | Tech |
|---|---|
| Backend | Spring Boot 4.2 (Java 25), JDBC, HikariCP, Actuator |
| Frontend | React 19 + TypeScript, Vite |
| Database (local) | PostgreSQL 17 in Docker |
| Tests | JUnit 5 + Testcontainers |

## Quick start

You need Java 25 or newer, Node 20 or newer, and Docker.

```bash
# 1. Start a local Postgres on port 5433 with a read-only role and sample data
docker compose up -d

# 2. Build the UI into the backend's static folder
cd frontend && npm install && npm run build && cd ..

# 3. Run the backend: it serves both the API and the UI
cd backend && ./mvnw spring-boot:run
```

To build a jar instead, run `./mvnw clean package` in `backend/`, after building the UI, and start it with `java -jar target/pgaas-0.4.0.jar`. Always build the UI first: the jar takes whatever is in `backend/src/main/resources/static`.

Open http://localhost:8090.

For UI development with hot reload, keep the backend running and run `npm run dev` in `frontend/`. Then open http://localhost:5174, which proxies `/api` to port 8090.

## Pointing at your own Postgres

Set these environment variables. Use a role that can only read, ideally one granted `pg_monitor` so it can see every session.

| Variable | Default |
|---|---|
| `PGAAS_DB_URL` | `jdbc:postgresql://localhost:5433/pgaas` |
| `PGAAS_DB_USER` | `pgaas_reader` |
| `PGAAS_DB_PASSWORD` | `reader` |
| `PGAAS_POOL_NAME` | `pgaas-pool` |
| `PGAAS_POOL_MAX` | `10` |
| `PGAAS_POOL_MIN_IDLE` | `2` |
| `PGAAS_POOL_MAX_PER_DB` | `3` (pool size for each other database opened from the dashboard) |
| `PGAAS_PORT` | `8090` |

A read-only role on your own server:

```sql
CREATE ROLE pgaas_reader LOGIN PASSWORD '...';
ALTER ROLE pgaas_reader SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE mydb TO pgaas_reader;
GRANT pg_monitor TO pgaas_reader;
```

## Dashboard

The landing tab. It shows the server (version, uptime, connections out of the maximum, number of databases, total size) and a card for every database: size, connections, cache hit rate, commits, rollbacks, deadlocks, rows inserted/updated/deleted and temp space.

Click a card, or use the **database** selector at the top right of every tab, to choose the database that Info and Tables show. The choice is kept in the URL (`?db=inventory`), so a view can be linked.

PGaas reads the configured database through its own pool. For any other database it opens a small pool the first time you pick it: the same user and the same read-only settings, at most `PGAAS_POOL_MAX_PER_DB` connections, closed again when idle. It only opens databases the user may connect to. Others are shown locked ("no access").

The local Docker setup adds two demo databases: `inventory`, with a few tables, and `archive`, which `pgaas_reader` may not connect to. These scripts run only when the data volume is first created, so to add them to an older setup, run `docker compose down -v && docker compose up -d` (this deletes the local demo data).

## Info

Everything about the selected database. Every section is a table. The tab opens on the Server and Connection pool tables. The PGaas banner and the toolbar (database name, last update, refresh button) are at the bottom right, after Settings.

It updates in the background: the pool every 2 s, and the server and sessions every 5 s.

![Info](docs/screenshot.png)

| Section | Shows |
|---|---|
| **Server** | PG name, version, host, user, primary or replica, read-only, size, connections, uptime, encoding, time zone |
| **Connection pool** | Pool name and type, usage bars for active, idle and total out of the maximum, waiting threads, and the configuration (sizes, timeouts, JDBC URL) |
| **Sessions** | Other clients' sessions on this database from `pg_stat_activity` (PGaas's own pool is shown under Connection pool instead) |
| **Settings** | Key settings from `pg_settings` |

The status bar at the bottom shows the PG name and pool usage on every tab, refreshed every 3 seconds.

## Tables

The third tab is the selected database's tables. It lists every user table: rows, columns, size, index size, inserts/updates/deletes, dead rows, and sequential and index scans. Click a header to sort. Click a table to show its details underneath, in two tabs:

| Detail tab | Shows |
|---|---|
| **Schema** | The table's columns (type, nullable, primary key, foreign key target, default) and indexes (size, scans, definition) |
| **Recent ops** | The 5 most recent operations on this table, or on the whole database, refreshed every 5 s. Postgres keeps no statement history, so this merges what it does record: each other client session's latest statement, and each table's last vacuum, analyze, sequential scan and index scan. PGaas's own queries are left out. |

The largest table is selected when the tab opens. Switch tabs with `Alt+1` (Dashboard), `Alt+2` (Info) and `Alt+3` (Tables), or open one directly with `#info` or `#tables` at the end of the URL.

| Tables with Schema | Tables with Recent ops |
|---|---|
| ![Tables with Schema](docs/tab-tables.png) | ![Tables with Recent ops](docs/tab-table-ops.png) |

## API

All endpoints are `GET`:

`/api/dashboard` · `/api/status` · `/api/server` · `/api/pool` · `/api/databases` · `/api/activity` · `/api/tables` · `/api/settings` · `/actuator/health`

Every endpoint except `/api/dashboard` and `/api/databases` takes an optional `db` parameter that chooses the database, for example `/api/status?db=inventory`. Without it, they read the configured database.

Explorer: `/api/explorer/tables` · `/api/explorer/schemas` · `/api/explorer/tables/{schema}/{table}` (columns and indexes) · `/api/explorer/operations?limit=5[&schema=…&table=…]`

## Tests

```bash
cd backend && ./mvnw test   # starts postgres:17 with Testcontainers; needs Docker
```

The 12 tests cover:
- the status, list and explorer endpoints (columns, keys, indexes, recent operations capped at 5 and filtered by table)
- the dashboard's database list and switching database with `db`
- writes being refused through the configured pool and through the per-database pools
- unknown, closed (`template0`) and malformed database names being refused
- `/` serving the UI with cache headers that keep browsers from holding an old build (skipped if the UI has not been built)

## Project layout

| Path | What it is |
|---|---|
| `backend/` | Spring Boot app: `pg/` holds the read-only queries and the per-database pool registry, `web/` the REST controllers, `config/` caching for the UI |
| `frontend/` | React app; `npm run build` writes into `backend/src/main/resources/static` |
| `db/` | Init scripts for the local Postgres: the read-only role, sample data and demo databases |
| `docs/` | Screenshots used here |
