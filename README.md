# PGaaS — Postgres as a Service (read-only console)

PGaaS connects to a PostgreSQL server through a Spring Boot datasource and shows what is going on in it through a terminal-style React UI: the PG name, server details, and the live state of the connection pool.

It is **read-only**: the API has only fixed `GET` endpoints, never runs user-supplied SQL, and the connection pool cannot write. The pool is set to read-only (`hikari.read-only`, `readOnlyMode=always`) and each session runs `SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY`. A test checks that a write through the pool fails.

![PGaaS terminal](docs/screenshot.png)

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

## Terminal commands

| Command | Shows |
|---|---|
| `status` | PG name, version, host, size and pool usage (runs at start) |
| `server` | Server details: version, uptime, role, encoding, connections |
| `pool` | Pool usage bars plus configuration (URL, size, timeouts) |
| `watch` | Pool usage refreshed every second; `Ctrl+C` or `Esc` stops it |
| `dbs` | Databases with owner, size and connection count |
| `activity` | Client sessions from `pg_stat_activity` |
| `tables` | The 25 largest tables with row counts and vacuum/analyze times |
| `settings` | Key settings from `pg_settings` |
| `history`, `clear`, `help` | Shell helpers |

| `open tables\|schema\|ops` | Switch to an explorer tab |

Keys: `↑`/`↓` for history, `Tab` to complete, `Ctrl+L` to clear. The status bar at the bottom shows the PG name and pool usage and refreshes every 3 seconds.

## Explorer tabs

Next to the console are three tabs. Switch with `Alt+1`…`Alt+4`, or open one directly with `#tables`, `#schema` or `#ops` at the end of the URL.

| Tab | Shows |
|---|---|
| **Tables** | Every user table: rows, columns, size, index size, inserts/updates/deletes, dead rows, sequential and index scans. Click a header to sort, click a row to select a table, and double-click to open its schema. |
| **Schema** | The selected table's columns (type, nullable, primary key, foreign key target, default) and indexes (size, scans, definition), plus a list of schemas. |
| **Recent ops** | The 5 most recent operations for the whole database or for the selected table, refreshed every 5 s. Postgres keeps no statement history, so this merges what it does record: each other client session's latest statement, and each table's last vacuum, analyze, sequential scan and index scan. PGaaS's own queries are left out. |

| Tables | Schema | Recent ops |
|---|---|---|
| ![Tables](docs/tab-tables.png) | ![Schema](docs/tab-schema.png) | ![Recent ops](docs/tab-ops.png) |

## API

All endpoints are `GET`:

`/api/status` · `/api/server` · `/api/pool` · `/api/databases` · `/api/activity` · `/api/tables` · `/api/settings` · `/actuator/health`

Explorer: `/api/explorer/tables` · `/api/explorer/schemas` · `/api/explorer/tables/{schema}/{table}` (columns and indexes) · `/api/explorer/operations?limit=5[&schema=…&table=…]`

## Tests

```bash
cd backend && ./mvnw test   # starts postgres:17 with Testcontainers; needs Docker
```
