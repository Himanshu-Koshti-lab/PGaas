# PGaas — Postgres as a Service (read-only console)

PGaas connects to a PostgreSQL server through a Spring Boot datasource and shows what is going on in it through a terminal-styled React UI made of tables: the PG name, server details, the live state of the connection pool, tables, databases, sessions and settings.

It is **read-only**: the API has only fixed `GET` endpoints, never runs user-supplied SQL, and the connection pool cannot write. The pool is set to read-only (`hikari.read-only`, `readOnlyMode=always`) and each session runs `SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY`. A test checks that a write through the pool fails.

![PGaas info page](docs/screenshot.png)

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
| `PGAAS_PORT` | `8090` |

A read-only role on your own server:

```sql
CREATE ROLE pgaas_reader LOGIN PASSWORD '...';
ALTER ROLE pgaas_reader SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE mydb TO pgaas_reader;
GRANT pg_monitor TO pgaas_reader;
```

## Info

The landing tab. Every section is a table. It updates in the background: the pool every 2 s, the server and sessions every 5 s, and tables and databases every 10 s.

| Section | Shows |
|---|---|
| **Server** | PG name, version, host, user, primary or replica, read-only, size, connections, uptime, encoding, time zone |
| **Connection pool** | Pool name and type, usage bars for active, idle and total out of the maximum, waiting threads, and the configuration (sizes, timeouts, JDBC URL) |
| **Tables** | User tables with rows, columns, size, index size, dead rows and scans |
| **Databases** | Databases on the server with owner, encoding, size and connections |
| **Schemas** | Schemas with owner, table and view counts, and size |
| **Sessions** | Other clients' sessions from `pg_stat_activity` (PGaas's own pool is shown under Connection pool instead) |
| **Settings** | Key settings from `pg_settings` |

The status bar at the bottom shows the PG name and pool usage on every tab, refreshed every 3 seconds.

## Tables

The second tab is the database section. It lists every user table: rows, columns, size, index size, inserts/updates/deletes, dead rows, and sequential and index scans. Click a header to sort. Click a table to show its details underneath, in two tabs:

| Detail tab | Shows |
|---|---|
| **Schema** | The table's columns (type, nullable, primary key, foreign key target, default) and indexes (size, scans, definition) |
| **Recent ops** | The 5 most recent operations on this table, or on the whole database, refreshed every 5 s. Postgres keeps no statement history, so this merges what it does record: each other client session's latest statement, and each table's last vacuum, analyze, sequential scan and index scan. PGaas's own queries are left out. |

The largest table is selected when the tab opens. Switch tabs with `Alt+1` (Info) and `Alt+2` (Tables), or open Tables directly with `#tables` at the end of the URL.

| Tables with Schema | Tables with Recent ops |
|---|---|
| ![Tables with Schema](docs/tab-tables.png) | ![Tables with Recent ops](docs/tab-table-ops.png) |

## API

All endpoints are `GET`:

`/api/status` · `/api/server` · `/api/pool` · `/api/databases` · `/api/activity` · `/api/tables` · `/api/settings` · `/actuator/health`

Explorer: `/api/explorer/tables` · `/api/explorer/schemas` · `/api/explorer/tables/{schema}/{table}` (columns and indexes) · `/api/explorer/operations?limit=5[&schema=…&table=…]`

## Tests

```bash
cd backend && ./mvnw test   # starts postgres:17 with Testcontainers; needs Docker
```
