# PGaas — PostgreSQL monitoring and provisioning

PGaas watches any number of PostgreSQL servers from one place and shows what is going on in them through a one-page React UI. Servers are listed in the sidebar with their health and connections; the selected server's databases fill the page. **Info** shows a database's server details, the live state of its connection pool, its sessions and settings. **Tables** shows each table with its schema and recent operations.

The monitoring console is **read-only**. Its API uses fixed `GET` endpoints and never runs user-supplied SQL. Every pool, on every server and database, is set to read-only (`hikari.read-only`, `readOnlyMode=always`), and each session runs `SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY`. Tests check that writes through the pools fail.

Everything except the login page needs a **signed-in user**. Viewers see the dashboards; admins also manage logins and managed databases. Logins and sessions live in PGaas's own small metadata database, the only place PGaas writes. See [Logins](#logins).

The current version is **0.14.1**. See [CHANGELOG.md](CHANGELOG.md) and the [releases](https://github.com/Himanshu-Koshti-lab/PGaas/releases).

![PGaas: servers and admin screens in the sidebar, the selected server's databases on the right](docs/servers.png)

## Stack

| Part | Tech |
|---|---|
| Backend | Spring Boot 4.2 (Java 25), JDBC, HikariCP, Actuator |
| Frontend | React 19 + TypeScript, Vite |
| Database (local) | PostgreSQL 17 in Docker |
| Tests | JUnit 5 + Testcontainers |

## Using PGaas with RPaaS and monitoring

To run a Spring Boot or Node.js project on PGaas, [RPaaS](https://github.com/Himanshu-Koshti-lab/RPaaS) and [monitoring-infrastructure](https://github.com/Himanshu-Koshti-lab/monitoring-infrastructure) together, see **[platform-docs](https://github.com/Himanshu-Koshti-lab/platform-docs)**. Its [PGaas guide](https://github.com/Himanshu-Koshti-lab/platform-docs/blob/main/docs/pgaas/README.md) covers adding your app's database with a read-only role, logins, and managed databases.

## Quick start

You need Java 25 or newer, Node 20 or newer, and Docker.

```bash
# 1. Start a local Postgres on port 5433 with a read-only role, sample data and PGaas's metadata database
docker compose up -d

# 2. Build the UI into the backend's static folder
cd frontend && npm install && npm run build && cd ..

# 3. Run the backend: it serves both the API and the UI.
#    The first start creates the login "admin" with this password (at least 12 characters).
cd backend && PGAAS_ADMIN_PASSWORD='choose-a-long-one' ./mvnw spring-boot:run
```

Postgres volumes made before 0.9.0 have no metadata database. Add it without losing data:

```bash
docker exec -i pgaas-postgres psql -U pgaas_admin -d pgaas < db/metadata.sql
```

To build a jar instead, run `./mvnw clean package` in `backend/`, after building the UI, and start it with `java -jar target/pgaas-0.14.1.jar`. Always build the UI first: the jar takes whatever is in `backend/src/main/resources/static`.

Open http://localhost:8090 and sign in as `admin`.

For UI development with hot reload, keep the backend running and run `npm run dev` in `frontend/`. Then open http://localhost:5174, which proxies `/api` to port 8090. To work against the PGaas in kind instead, run `make port-forward` and then `API_TARGET=http://localhost:8102 npm run dev`.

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
| `PGAAS_SERVER_NAME` | `pgaas` (id of the server behind `PGAAS_DB_URL`) |
| `PGAAS_POOL_MAX_PER_SERVER` | `5` (pool size for each server listed in the servers file) |
| `PGAAS_SERVERS_FILE` | `../pgaas-servers.yml` (more servers to watch; see below) |
| `PGAAS_PORT` | `8090` |
| `PGAAS_METADATA_URL` | `jdbc:postgresql://localhost:5433/pgaas_meta` (PGaas's own writable database: logins, sessions, provisioning jobs) |
| `PGAAS_METADATA_USER` | `pgaas_app` |
| `PGAAS_METADATA_PASSWORD` | `app` |
| `PGAAS_ADMIN_USERNAME` | `admin` (first admin, created only when there are no logins yet) |
| `PGAAS_ADMIN_PASSWORD` | none: required on the first start |
| `PGAAS_SESSION_IDLE_MINUTES` | `60` (a session ends after this long without requests) |
| `PGAAS_SESSION_MAX_HOURS` | `12` (and at the latest this long after login) |
| `PGAAS_SECURE_COOKIE` | `false` (set `true` when PGaas is served over HTTPS behind a proxy) |
| `PGAAS_DEV_QUICK_LOGIN` | `false` (**development only**: the login page offers the first admin with its password; see [Logins](#logins)) |

A read-only role on your own server:

```sql
CREATE ROLE pgaas_reader LOGIN PASSWORD '...';
ALTER ROLE pgaas_reader SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE mydb TO pgaas_reader;
GRANT pg_monitor TO pgaas_reader;
```

## Watching more servers

The server behind `PGAAS_DB_URL` is always watched. To add more, copy `pgaas-servers.example.yml` to `pgaas-servers.yml` in the repo root and list them:

```yaml
pgaas:
  servers:
    - id: rpaas                 # used in URLs (?server=rpaas)
      url: jdbc:postgresql://localhost:5432/rpaas
      username: pgaas_reader
      password: change-me
```

`pgaas-servers.yml` is git-ignored because it holds passwords. Point `PGAAS_SERVERS_FILE` at another path if you keep it elsewhere, for example when running the jar from another folder.

Each listed server gets its own read-only pool (at most `PGAAS_POOL_MAX_PER_SERVER` connections, closed when idle). PGaas never writes, whatever the login may do, though a read-only role granted `pg_monitor` is still the safest choice. A server that is down doesn't stop PGaas: the dashboard marks it **down** with the error and the others keep working.

## Dashboard

PGaas uses one layout throughout: a **sidebar** on the left and the selected view on the right. It shares its look with Red Skull: charcoal surfaces, one accent colour (Postgres blue here), status colours kept apart from it, and JetBrains Mono throughout (bundled, so no font install is needed).

- **Sidebar:** the servers, each with a health dot, database count, a connection bar and its Postgres version, or its error if it is down. Admins also get **Managed databases**, **Registry** and **Users**. At the bottom are the signed-in user with their role, **Change password** and **Sign out**.
- **Top bar:** where you are (`server / database`) and a **Database** selector. Below it are three tabs: **Databases**, **Info** and **Tables**.
- **Totals across all servers:** servers up, databases, connections (with a usage bar), total size and the Postgres versions in use.
- **Databases** tab: a card with the selected server's address, login, version, uptime, connections, cache hit rate, commits, rollbacks and deadlocks. Below it is a card for each database with size, connections, cache hit rate, commits, rollbacks, deadlocks, rows inserted/updated/deleted and temp space. A server that is down shows only its error.
- **Dark or light:** the **Dark / Light** switch in the sidebar (and on the login page) changes the theme with a short fade. The light theme uses soft blue-grey surfaces rather than white. The choice is kept in this browser; until you pick one, PGaas follows the system setting.
- **Status bar** at the bottom: connected or not, the server and database, the Postgres version and the pool's usage, refreshed every 3 seconds.

Click a server in the sidebar to choose it. Then click a database card, or use the **Database** selector, to choose the database. **Info →** on the server card and **Tables →** on a database card open those tabs. **Esc** goes back to the Databases tab, and closes the admin screens.

The server and database are kept in the URL (`?server=rpaas&db=rpaas`) and the open view in the hash (`#info`, `#tables`), so any view can be linked.

On each server, PGaas reads the configured database through that server's pool. For any other database it opens a small pool the first time you pick it: the same login and read-only settings, at most `PGAAS_POOL_MAX_PER_DB` connections, closed again when idle. It only opens databases the login may connect to. The others are hidden from the cards and the Database selector, and the heading says how many ("2 without access hidden"). The server totals still count them.

| Dark | Light |
|---|---|
| ![A selected database (inventory) with its cards](docs/server-selected.png) | ![The same page in the light theme](docs/light-theme.png) |

The local Docker setup adds two demo databases: `inventory`, with a few tables, and `archive`, which `pgaas_reader` may not connect to. These scripts run only when the data volume is first created, so to add them to an older setup, run `docker compose down -v && docker compose up -d` (this deletes the local demo data).

## Info

The **Info** tab, or **Info →** on the server card. Everything about the selected database. Every section is a table, starting with the Server and Connection pool tables. The last update time and the refresh button are at the bottom right, after Settings.

It updates in the background: the pool every 2 s, and the server and sessions every 5 s.

![Info](docs/screenshot.png)

| Section | Shows |
|---|---|
| **Server** | PG name, version, host, user, primary or replica, read-only, size, connections, uptime, encoding, time zone |
| **Connection pool** | Pool name and type, usage bars for active, idle and total out of the maximum, waiting threads, and the configuration (sizes, timeouts, JDBC URL) |
| **Sessions** | Other clients' sessions on this database from `pg_stat_activity` (PGaas's own pool is shown under Connection pool instead) |
| **Settings** | Key settings from `pg_settings` |

The status bar at the bottom shows the database and its pool usage, refreshed every 3 seconds.

## Tables

The **Tables** tab, or **Tables →** on a database card. It lists every user table in that database: rows, columns, size, index size, inserts/updates/deletes, dead rows, and sequential and index scans. Click a header to sort. Click a table to show its details underneath, in two tabs:

| Detail tab | Shows |
|---|---|
| **Schema** | The table's columns (type, nullable, primary key, foreign key target, default) and indexes (size, scans, definition) |
| **Recent ops** | The 5 most recent operations on this table, or on the whole database, refreshed every 5 s. Postgres keeps no statement history, so this merges what it does record: each other client session's latest statement, and each table's last vacuum, analyze, sequential scan and index scan. PGaas's own queries are left out. |

The largest table is selected when the view opens. Open Info or Tables directly with `#info` or `#tables` at the end of the URL.

| Tables with Schema | Tables with Recent ops |
|---|---|
| ![Tables with Schema](docs/tab-tables.png) | ![Tables with Recent ops](docs/tab-table-ops.png) |

## Logins

PGaas has its own username and password logins, with two roles:

![The PGaas login page](docs/login.png)

| Role | Can |
|---|---|
| **viewer** | see every dashboard: servers, databases, Info, Tables |
| **admin** | also add, change and delete logins (**Users** in the sidebar), create managed databases (**Managed databases**), and read `/actuator/metrics` and the health details |

- **First admin:** when there are no logins yet, PGaas creates one from `PGAAS_ADMIN_USERNAME` and `PGAAS_ADMIN_PASSWORD`, and refuses to start without the password. After that the variables are ignored. Change the password after the first login with **Change password** at the bottom of the sidebar.
- **Passwords** are at least 12 characters and are stored as bcrypt hashes. Five wrong passwords in a row lock the login for 15 minutes; an admin's password reset unlocks it at once.
- **Sessions** are kept in the metadata database, so they work across replicas and survive restarts. The browser holds only a random token in an `HttpOnly`, `SameSite=Strict` cookie, and the database holds only its SHA-256. A password change or reset signs that user out everywhere. Role changes take effect on the next request.
- **Passwords never travel in readable form.** Before sending one (sign-in, password change, adding a login, a
  reset), the UI fetches `GET /api/auth/challenge`: an RSA-2048 public key and a single-use nonce valid for 60 s.
  It encrypts `nonce + "\n" + password` with Web Crypto (RSA-OAEP, SHA-256) and sends only the ciphertext, so
  DevTools, proxies and access logs never see the password. PGaas decrypts it and uses up the nonce, so a captured
  request cannot be replayed. Plain `password` fields are refused with `400 plaintext_password`. The key pair and the
  nonces (SHA-256 only) live in the metadata database (`pgaas_login_key`, `pgaas_login_nonces`), so every replica
  can open what another one challenged. Password fields are read only at submit and cleared, never kept in React
  state. Web Crypto needs HTTPS or `localhost`; over a network, HTTPS is still what protects the session cookie.
- **CSRF:** every change sends the `XSRF-TOKEN` cookie's value back in an `X-XSRF-TOKEN` header. Requests with an `Authorization: Bearer` header, which browsers cannot send cross-site, are exempt.
- PGaas always keeps at least one admin, and you cannot delete your own login.
- **Dev quick login (development only):** with `PGAAS_DEV_QUICK_LOGIN=true` the login page lists the first admin
  (`PGAAS_ADMIN_USERNAME`) with its password, and a tap signs in. It is listed only while `PGAAS_ADMIN_PASSWORD` is
  still that login's password, so it disappears once the password is changed. Off by default, including in
  `deploy/`; PGaas logs a warning at startup when it is on. **Never turn it on where others can reach PGaas.**

  ![Dev quick login on the login page](docs/dev-quick-login.png)

Auth endpoints: `GET /api/auth/csrf` (sets the CSRF cookie) · `GET /api/auth/challenge` (`publicKey`, `nonce`) · `POST /api/auth/login` `{"username","credential"}` · `POST /api/auth/logout` · `GET /api/auth/me` · `POST /api/auth/password` `{"current","next"}` (both encrypted under one nonce) · `GET /api/auth/dev-accounts` (only with `PGAAS_DEV_QUICK_LOGIN`, `404` otherwise).
Admin only: `GET /api/users` · `POST /api/users` `{"username","credential","role"}` · `PUT /api/users/{name}/role` `{"role"}` · `PUT /api/users/{name}/password` `{"credential"}` · `DELETE /api/users/{name}`.

## API

The monitoring endpoints use `GET` and need a signed-in user (see [Logins](#logins)). Only `/actuator/health` and its probes are open.

`/api/servers` · `/api/dashboard` · `/api/status` · `/api/server` · `/api/pool` · `/api/databases` · `/api/activity` · `/api/tables` · `/api/settings` · `/actuator/health`

- `/api/servers` lists every server with its summary, or `"status": "down"` and the error.
- Every other endpoint takes an optional `server` (a server id; default: the server behind `PGAAS_DB_URL`).
- Endpoints that read one database also take `db` (default: that server's configured database), for example `/api/status?server=rpaas&db=postgres`. `/api/dashboard` and `/api/databases` read the whole server.

Explorer: `/api/explorer/tables` · `/api/explorer/schemas` · `/api/explorer/tables/{schema}/{table}` (columns and indexes) · `/api/explorer/operations?limit=5[&schema=…&table=…]`

## Managed database provisioning

When provisioning is on, **Managed databases** in the sidebar lets admins create a database. Viewers don't see it; other teams' apps will get their databases through the JSON registry instead (coming next). Give an app name and pick an environment; the database is named

```
<app>-<env>-<your login>-db        e.g. orders-dev-alice-db
```

where the last part is the admin who created it, and gets an owner login with the same name.

![Managed databases: create, list, connection details, wipe and delete](docs/managed-databases.png)
 The name is shown as you type. `.` and `_` in a login become `-`, and the whole name must fit Postgres's 63 characters. Asking again for the same app and environment returns the existing database (and retries one that failed). The list shows every managed database and who created it, with connection details (endpoint, login, password, JDBC URL) for each. The environments come from `PGAAS_PROVISIONING_ENVIRONMENTS` (default `dev,qa,stage,prod`).

Each row also has two destructive actions, for admins only. Both ask you to type the database name, and both disconnect anyone still using the database:

| Action | What happens | API (`?confirm=<database>` required) |
|---|---|---|
| **wipe** | drops every table, view, sequence, function and schema the database's owner login created. The database, login and password stay, so the app reconnects to an empty database | `POST /api/instances/{id}/wipe` |
| **delete** | drops the database and its login (`DROP DATABASE … WITH (FORCE)`, `DROP ROLE`), and PGaas forgets it. A registry app that asks again gets a new, empty database of the same name | `DELETE /api/instances/{id}` |

Both are logged with who did them. There is no undo: take a backup first if the data matters.

With `PGAAS_PROVISIONING_MONITOR_ROLE` set (for example `pgaas_reader`), each new database grants that login `CONNECT`, so the dashboard can watch it when the managed cluster is also a watched server.

This opt-in workflow is for a private deployment. It creates a PostgreSQL database and an owner login on a dedicated provisioning cluster. Each database starts with public connection privileges revoked. The dashboard's monitoring connections remain read-only.

Provisioning keeps its jobs in PGaas's metadata database (`PGAAS_METADATA_*`, next to logins). Set up a separate PostgreSQL cluster for provisioned databases. Give the provisioning login permission to create roles and databases, assign database ownership to the generated roles, and manage those databases. Serve the console over HTTPS, use private PostgreSQL endpoints, and configure TLS with certificate verification in the JDBC URLs and application clients. Restrict application logins on the managed cluster to their intended databases with database ACLs and PostgreSQL access rules.

| Environment variable | Value |
|---|---|
| `PGAAS_PROVISIONING_ENABLED` | `true` |
| `PGAAS_PROVISIONING_ADMIN_URL` | JDBC URL for the managed cluster's maintenance database |
| `PGAAS_PROVISIONING_ADMIN_USER`, `PGAAS_PROVISIONING_ADMIN_PASSWORD` | Provisioning credentials |
| `PGAAS_PROVISIONING_ENDPOINT` | Private PostgreSQL host and port reachable by apps |
| `PGAAS_PROVISIONING_TOKEN` | Operator bearer token, for example generated by `openssl rand -hex 32` |
| `PGAAS_PROVISIONING_PASSWORD_KEY` | Stable Base64-encoded credential key, generated with `openssl rand -base64 32` |
| `PGAAS_PROVISIONING_ENVIRONMENTS` | The `<env>` choices, default `dev,qa,stage,prod` |
| `PGAAS_PROVISIONING_EXTERNAL_ENDPOINT` | Shown under connection details as "from your laptop", for when `ENDPOINT` resolves only inside the cluster; e.g. `localhost:15432` with `make db-port-forward` |
| `PGAAS_PROVISIONING_MONITOR_ROLE` | Login granted `CONNECT` on each new database, e.g. `pgaas_reader`; empty for none |

Keep the credential key in your secrets manager and reuse it across restarts and replicas. PGaas derives each database password from the key and the instance ID. Changing the key requires rotating the actual database passwords.

In the UI the session is enough; no token is needed there. `PGAAS_PROVISIONING_METADATA_URL`, `_USER` and `_PASSWORD` from 0.7.0 still work as fallbacks for `PGAAS_METADATA_*`. API clients send the operator token. The API accepts `POST /api/instances` with a JSON body `{"app":"orders","env":"dev"}` (from the UI, or with the token, which makes `orders-dev-operator-db`) or, as in 0.7.0, `{"name":"orders"}` with the token (database `pgaas_<id>`), and an `Idempotency-Key` header. Reuse the key when retrying the same request. Use `GET /api/instances` to see status and `GET /api/instances/{id}/connection` after the instance is ready. Send the bearer token on each of these requests; when the `Authorization` header is present only the token counts, not a session.

If a worker stops before committing the job's status, it resumes the same database and role after restart. A job marked **Failed** can leave a role or database behind. Inspect the managed cluster using the instance ID before submitting a new request. Project access, credential rotation, backups, and restore are outside this workflow.

## Registry: apps ask for their own database

With provisioning on, apps listed in [`registry/databases.json`](registry/README.md) get a database without anyone clicking anything.

![Registry: an app's entry, its token, database and credential delivery](docs/registry.png)
 The file is also the access list: credentials only ever go to the `url` in an app's entry.

1. The app's team adds `{"app": "orders", "env": "dev", "url": "http://orders.orders.svc.cluster.local:8080"}` by pull request. PGaas reads the file every `PGAAS_REGISTRY_POLL_SECONDS` (default 120), or at once with **sync now**.
2. An admin opens **Registry** in the sidebar and clicks **issue token** for the entry. The token is shown once; only its SHA-256 is stored. Tokens can be replaced or revoked there.
3. The app calls `POST /api/v1/databases/orders/dev` with `Authorization: Bearer <token>`. PGaas answers `202` without credentials, creates `orders-dev-host-request-db` if needed, and POSTs the credentials to `<url>/pgaas/credentials`. The body is signed: `X-PGaas-Signature: sha256=HMAC-SHA256(SHA-256(token), "<X-PGaas-Timestamp>.<body>")`.
4. Failed deliveries are retried after `PGAAS_REGISTRY_RETRY_SECONDS` (10), doubling up to 10 minutes, `PGAAS_REGISTRY_DELIVERY_ATTEMPTS` (10) times. Asking again, or **resend**, sends them again.

Requests are refused when the token is missing or belongs to another entry (401/403), or when the entry is not (or no longer) in the registry (403). Just after PGaas starts, before it has read the registry, requests get `503` with `Retry-After: 10`. A file that cannot be read keeps the last good copy, and bad entries are listed on the Registry screen and skipped. Every good read is also saved in the metadata database, so PGaas starting while GitHub is down uses that saved copy at once; the Registry screen says so, and the next good read replaces it. [registry/README.md](registry/README.md) is the guide for app teams, with signature checks for Spring Boot and Node.js.

**In Kubernetes, apps don't need any code for this:** [pgaas-agent](agent/README.md) runs next to the app, asks for the database, checks the delivery and writes the credentials to a Secret (`SPRING_DATASOURCE_*`, `DATABASE_URL`, `PG*`) that the app reads as environment variables. TaskManager (Spring Boot), RPaaS (Node.js), Vault Manager (Spring Boot, its own `VAULT_DB_*` names) and Red Skull (Spring Boot) get their databases this way. **[How it works, with flow charts and benefits](docs/database-setup.md).**

| Variable | Default |
|---|---|
| `PGAAS_REGISTRY_SOURCE` | `file:../registry/databases.json`; in kind, the raw file on GitHub's `main` |
| `PGAAS_REGISTRY_POLL_SECONDS` | `120` |
| `PGAAS_REGISTRY_RETRY_SECONDS` | `10` |
| `PGAAS_REGISTRY_DELIVERY_ATTEMPTS` | `10` |

## Container image

The `Dockerfile` at the repository root builds the UI and the backend into one image, which serves both on port 8090. Its settings are the environment variables in this README. The image contains no passwords.

```bash
docker build -t pgaas:0.14.1 .
docker compose --profile app up -d --build   # local Postgres + PGaas → http://localhost:8090
```

The `app` compose profile is opt-in, so `docker compose up -d` still starts only Postgres. Tests are not run during the image build, because Testcontainers needs Docker; run `./mvnw test` in CI.

What a Kubernetes deployment needs from the image:

| | |
|---|---|
| Port | `8090` (`PGAAS_PORT`) |
| Probes | liveness `GET /actuator/health/liveness`, readiness `GET /actuator/health/readiness`. Don't use `/actuator/health` for liveness: it includes the database, so a database outage would restart the pod |
| User | UID/GID `10001`, so `runAsNonRoot: true` works. With `readOnlyRootFilesystem: true`, mount an `emptyDir` at `/tmp` |
| Secrets | `PGAAS_DB_PASSWORD` and, when provisioning is on, the `PGAAS_PROVISIONING_*` passwords, key and token, all from a Secret |
| Extra servers | mount `pgaas-servers.yml` from a Secret at `/config/pgaas-servers.yml` (`PGAAS_SERVERS_FILE`). The file is optional |
| Memory | the JVM sizes its heap to 75% of the container memory limit (`JAVA_TOOL_OPTIONS`), so set a memory limit |
| TLS | terminate at the Ingress |

## Kubernetes (kind)

`deploy/` holds plain Kubernetes manifests that run PGaas and a Postgres for it to watch in a local [kind](https://kind.sigs.k8s.io/) cluster (default name `learn`, see `KIND_CLUSTER` in the `Makefile`).

```bash
make deploy          # build image → kind load → secrets + init scripts → kubectl apply → wait for rollout
make port-forward    # → http://localhost:8102
make admin-password  # the first admin's password (login "admin")
# development only: show it on the login page (undo with PGAAS_DEV_QUICK_LOGIN-)
kubectl -n pgaas set env deploy/pgaas PGAAS_DEV_QUICK_LOGIN=true
make db-port-forward # the cluster's Postgres on localhost:15432, to reach managed databases from the laptop
make status          # pods, services, volumes
make undeploy        # deletes the pgaas namespace, data included
```

| File | What it creates |
|---|---|
| `deploy/00-namespace.yaml` | the `pgaas` namespace that holds everything below |
| `deploy/10-postgres.yaml` | PostgreSQL 17: a StatefulSet with its own 1 Gi volume, behind the headless Service `postgres`. On first start it runs the `pgaas-db-init` ConfigMap's scripts |
| `deploy/20-app.yaml` | PGaas: ConfigMap `pgaas-config`, Service `pgaas`, and a Deployment with 2 replicas spread over nodes (an init container waits for Postgres first) |
| `deploy/postgres-init/03-reader-password.sh` | first-start script that gives `pgaas_reader` the random password from the Secret instead of the demo one |
| `db/provisioner.sql` | the login `pgaas_provisioner` that creates managed databases on the same Postgres: `CREATEDB CREATEROLE`, not a superuser. `make provisioner-db` runs it on every deploy and sets its password from the Secret |
| `db/metadata.sql` | the metadata database `pgaas_meta` and its login `pgaas_app`. `make metadata-db` runs it on every deploy (it creates only what is missing, so older volumes get it too) and sets the password from the Secret |

`make deploy` builds the `pgaas-db-init` ConfigMap from `db/init.sql`, `db/demo-databases.sql` and the script above, the same files docker-compose uses. Passwords are not in git: `make secrets` creates the Secret `pgaas-secrets` with random values, and adds keys that a newer version needs (`PGAAS_METADATA_PASSWORD`, `PGAAS_ADMIN_PASSWORD` and the three `PGAAS_PROVISIONING_*` secrets) without touching existing ones. The Deployment sets `enableServiceLinks: false`. Without it, Kubernetes injects `PGAAS_PORT=tcp://…` for the Service `pgaas`, which overrides PGaas's own `PGAAS_PORT` setting, and PGaas fails to start.

## Tests

```bash
cd backend && ./mvnw test   # starts postgres:17 with Testcontainers; needs Docker
python3 -m unittest discover -s agent   # pgaas-agent: 6 tests, no Docker or cluster needed
```

The 29 tests run Postgres servers in Docker plus one unreachable address, and cover:
- the status, list and explorer endpoints (columns, keys, indexes, recent operations capped at 5 and filtered by table)
- the server list (including a server that is down), reading another server with `server`, the dashboard's database list, and switching database with `db`
- writes being refused through every kind of pool: the configured one, other servers' pools, and per-database pools
- unknown servers, and unknown, closed (`template0`) or malformed database names, being refused
- `/` serving the UI with cache headers that keep browsers from holding an old build (skipped if the UI has not been built)
- logins: everything but login and probes refused without a session, passwords accepted only encrypted (plain text, garbage and a replayed request refused), CSRF required, viewers kept out of user management, the last admin kept, five wrong passwords locking a login, password changes and logout ending sessions, only token hashes stored; dev quick login `404` by default, and when on, listing the first admin only while its seed password still works
- the registry: bad and duplicate entries skipped, tokens checked per entry, credentials POSTed to the entry's url with a valid signature (and retried after a failure), the delivered password logging in, entries removed from the file refused, a broken file keeping the last good copy, a restart with the source down using the copy saved in the database (and a refused connection with no copy staying unloaded), revoked tokens refused
- wiping (data gone, login still works, connected apps cut off) and deleting (database and login gone, a repeat request makes a new one), both needing the name repeated
- managed databases: the bearer token or an admin session (with CSRF), viewers refused; `<app>-<env>-<user>-db` names, get-or-create, bad names and environments refused

## Project layout

| Path | What it is |
|---|---|
| `backend/` | Spring Boot app: `pg/` holds the read-only queries, the server registry and each server's pools, `web/` the REST controllers, `config/` caching for the UI, `auth/` logins, sessions and access rules, `metadata/` the pool for PGaas's own writable database, `provisioning/` managed databases, the app API and credential delivery, `registry/` reading the registry file and app tokens |
| `pgaas-servers.example.yml` | Template for `pgaas-servers.yml`, the git-ignored list of extra servers |
| `frontend/` | React app; `npm run build` writes into `backend/src/main/resources/static` |
| `registry/` | `databases.json`, the apps that may ask for a database, and the guide for app teams |
| `agent/` | pgaas-agent: receives an app's credentials and writes them to a Kubernetes Secret |
| `db/` | Init scripts for the local Postgres: the read-only role, sample data, demo databases and the metadata database |
| `docs/` | Screenshots used here |
