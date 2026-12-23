# Changelog

## 1.12.0 — 2026-12-23
### Added
- **Map** (`⇶ Map` at the top right, `#map`): one server's connections drawn like Red Skull's Map. Apps connected now
  (sessions grouped by application name, or by login role when the driver sends its default name, e.g. JDBC) →
  the databases they use → the leader, with WAL lines to its standbys. Status dots: working, idle, idle in
  transaction / lag / near the connection limit, waiting on a lock. Click a box to focus it and see its details in a
  side panel (drag its left edge to resize; double-click resets); a database opens from there. Databases no app is
  connected to are hidden behind a chip. Refreshes every 3 s; wheel to zoom, drag to pan.
- `GET /api/map?server=`: the data behind it (read-only).

## 1.11.1 — 2026-12-23
### Changed
- **Bolder text.** The base font weight is 500 instead of 400, so body text no longer looks faint.

## 1.11.0 — 2026-12-22
### Removed
- **Dev quick login.** The login page no longer lists the first admin with its password. `PGAAS_DEV_QUICK_LOGIN` and
  `GET /api/auth/dev-accounts` are gone (the endpoint now needs a session like any other), and the kind dev overlay no
  longer turns it on. Sign in with the password or with Heimdall.

## 1.10.0 — 2026-12-22
### Added
- **About** (`ⓘ About` at the top right, `#about`): how an app gets and uses its own database. A moving diagram plays
  the six messages in order (PGaas reads the registry → pgaas-agent asks with its token → PGaas creates the database →
  PGaas sends signed credentials → the agent writes the Secret → the app connects), followed by the four setup steps
  with copyable snippets, Spring Boot / Node.js / psql examples and a who-talks-to-whom table. No API change.

### Removed
- **Dark theme.** PGaas is light only: the Dark / Light switch is gone from the login page and the profile menu,
  and a saved `pgaas-theme` choice is ignored.

## 1.9.0 — 2026-12-20
### Changed
- **No sidebar.** The **PGaas** logo and *Postgres as a Service* are at the left of a slimmer top bar, followed by a
  **server picker** (health dot, name, `home`, database count) that opens a list of every server with its connection
  bar or error. **◉ Users** moved next to **+ New database** above the Databases table. A database page and Users read
  `← databases / …`. Ctrl+B (collapse sidebar) is gone with it.
- **Server numbers in the top bar, details in the status bar.** The server card is gone: connections, databases,
  size, cache hit and commits (rollbacks / deadlocks when any) sit beside the server picker on the databases list.
  The status bar shows address, Postgres version, uptime, replication (databases list), the pool of the connected
  database and `registry · dev · <time> ⟳` (file, read time and errors in the tooltip); it no longer repeats the
  login, "connected to" or read-only.
- **Managed databases merged into the Databases table.** No separate screen: for admins with provisioning on, the
  home server's table also lists every managed database (registry app/env or creator under its name; a row of its own
  while the server does not list it yet). Filters (All / Registry / Created by admins / Needs attention), search and
  **+ New database** are above the table; registry read errors and skipped entries show as banners. No API change.
- **Databases table redesigned.** 8 columns, each a main value with a muted second line: database (source, owner if
  not itself), status (token, delivery), size, connections, cache hit, activity (commits, rollbacks / deadlocks when
  any), rows ins / upd / del, and **manage ›** with → at the right. 24px page gutter, framed cards and table. The
  "Databases" heading and hint line are gone; ↻ refresh is in the filter bar.
- **Manage panel reorganised.** **manage ›** opens three equal cards inline (Connection, Registry or *Created by an
  admin*, Danger zone) with aligned label / value rows, **copy** at the right and buttons at the bottom. Connection
  fields stay *hidden* until **reveal**; wipe / delete are confirmed inside the Danger zone card. Same actions.
- **Compact database page.** Leader and standby are small cards beside the facts (`▲ leader · R/W` `WAL →`
  `▽ standby · R/O`, details on hover). Server & pool shows two compact property lists, with **Sessions** under them
  (the Sessions tab is gone; old `#sessions` links open Server & pool, and clicking an app in Live flow scrolls there).

### Fixed
- **Browser Back stays in PGaas.** Each view (database page, tab, server, Users, Account) is a history entry, so
  Back / Forward (mouse buttons too) move between them instead of leaving to the sign-in page. Users and Account have
  links now (`#users`, `#account`).

## 1.8.0 — 2026-12-20
### Added
- **Live flow** tab on the database page (`#flow`), like Hawkeye's: apps (sessions by application name) → the
  database (transactions, rows read and written, rollbacks per second, cache hit) → its busiest tables (rows read and
  written per second), and the standbys it streams WAL to (lag, WAL per second), with moving dots, zoom and pan.
  Click an app for Sessions, a table to open it. New read-only endpoint `GET /api/flow` (cumulative counters; the UI
  turns two polls into rates).

## 1.7.0 — 2026-12-19
### Changed
- **Ocean-blue palette.** The accent is now the shared scale `#0077b6 #0096c7 #00b4d8 #48cae4 #90e0ef #ade8f4
  #caf0f8` (cyan on dark with dark text on solid buttons, deep ocean blue on light), like Vault Manager 2.5.0.
  Highlights, glows, the avatar and the favicon follow it; status colours are unchanged.
- **Light theme by default.** Until you pick one with the Dark / Light switch, the app opens in the light theme
  (it used to follow the system setting). A saved choice is kept.

## 1.6.0 — 2026-12-19

### Changed
- **Full width.** The pages use the whole window, as in Red Skull: the server card, the tables and the database page
  run edge to edge with one line under each; headings, filters and notes keep their inset.

## 1.5.0 — 2026-12-18

### Changed
- **Profile menu at the top right.** Your avatar at the right end of the top bar opens a menu with who you are (name,
  role, what it may do), the **Dark / Light** switch, **Change password** (**Account** for Heimdall users) and
  **Sign out**. It closes on Escape or a click elsewhere. The sidebar no longer has the user block at its foot (nor
  the collapsed rail's avatar, theme and sign-out icons): it is servers and admin screens only.

## 1.4.0 — 2026-12-18

### Added
- **Sign in with Heimdall** next to the password login (OpenID Connect, Spring Security oauth2Login, PKCE). On when
  `PGAAS_HEIMDALL_CLIENT_SECRET` is set. Roles by Heimdall account id (`PGAAS_HEIMDALL_ADMINS` / `_VIEWERS`); other
  accounts are refused with their id shown. The first sign-in creates a passwordless login named after the email
  (`pgaas_users.heimdall_sub`); Users tags it *Heimdall*. Sign-ins in progress wait in the metadata DB
  (`pgaas_oidc_requests`), so any replica can finish them. `GET /api/auth/options`, `provider` in `/api/auth/me`,
  optional Secret `pgaas-heimdall`, `make heimdall-secret`.

## 1.3.0 — 2026-12-13

- **Registry: `hawkeye/dev`.** Hawkeye (Kafka console) gets `hawkeye-dev-host-request-db` for its users and sign-in
  history, delivered to `hawkeye-pgaas-agent` in infra-dev.

## 1.2.0 — 2026-12-13

- **Managed databases and Registry are one screen.** Every database PGaas manages is in one table, matched by name:
  the ones admins create and the ones apps ask for through the registry, each with its source (`registry` or
  `admin · <login>`), status, token and delivery. **Filter** (All / Registry / Created by admins / Needs attention)
  and **search** narrow it. **Click a row** to open its connection (password hidden until **show**, **copy** on every
  value), its registry token and delivery (**New token**, **Revoke token**, **Resend credentials**) and a **Danger
  zone** where wipe and delete are confirmed by typing the name inline instead of in a browser prompt. **+ New
  database** opens the create form only when needed; the new row opens once created. The **Registry** sidebar item
  is gone. No API changes.

- **Replication in the database overview.** A database page shows its leader and standby right under its owner, size,
  connections and the other facts, instead of in a tab of its own. The tabs are now **Server & pool** (opens first),
  **Tables**, **Sessions**, **Settings**. Older `#replication` and `#info` links open Server & pool.

- **Dashboard revamp: each fact shown once.** The five totals tiles and the server card are now one **server header**:
  address, login, Postgres version, uptime and replication on one line, then connections, databases, size, cache hit
  and commits (with rollbacks and deadlocks). The database cards are now one **sortable table**, one row per database,
  so labels are said once in the header; click a row to open it. Gone because they repeated something else on screen:
  the **Databases / database** tabs (the top bar's `← server` and **Esc** go back), the **Database** selector on the
  databases list (on a database page it stays, as **Switch to**), the **Open →** buttons, the "selected" badge, the
  database page's own title and back button, the Postgres version in the sidebar (now in its tooltip) and the server,
  database, version and pool name in the status bar. Owners equal to the database name read `self`; temp space moved
  to the database page.

- **qa and prod environments removed.** kind runs dev only: `deploy/overlays/qa` and `prod` are gone (with their
  local ports 8202/8302 and 25432/35432), and `registry/databases.json` keeps only `dev` entries. `make deploy ENV=qa`
  now stops with "No overlay". `PGAAS_REGISTRY_ENVIRONMENTS` stays, for when another environment comes back.

- **Collapsible sidebar.** **«** in the sidebar (or Ctrl+B / ⌘B) folds it into a 60 px rail of icons, leaving more
  room for the database tabs; tooltips name each item. **»** expands it. The browser remembers the choice.

- **Database page in tabs.** Opening a database now shows its overview on top and **Replication, Tables, Sessions,
  Server & pool, Settings as tabs**, one at a time, instead of one long page. The tab is in the URL
  (`#replication`, `#tables`, `#sessions`, `#server`, `#settings`; old `#info` links open Replication).

## 1.1.0 — 2026-12-12

- **Database page.** Clicking a database card opens one page with everything about it: an overview with an ASCII
  database icon, **Replication** (the leader and standby holding this database, as ASCII cylinders joined by the WAL
  stream), Tables (schema and recent operations), Sessions, Server & pool, and Settings, with a sticky bar that
  jumps between them. It replaces the separate Info and Tables tabs; the top bar's second tab is named after the
  database, and `#tables` links still land on Tables.
- The server card on the Databases list shows a one-line replication summary (`▲ leader → ▽ standby (streaming)`)
  instead of the full diagram.

## 1.0.0 — 2026-12-12

- **Postgres with a standby that takes over.** In kind, the Postgres holding the managed databases is now a
  [CloudNativePG](https://cloudnative-pg.io/) cluster `pgaas-db` of two instances: a leader and a streaming-replication
  standby, on different nodes when possible. If the leader fails, the operator promotes the standby; the Service
  `postgres` always points at the leader, so PGaas and the apps keep the same address. `make db-status` and
  `make failover-test` show it (docs/deployment.md#postgres-failover).
- **Replication card on the dashboard:** the leader and each standby as ASCII database icons (leader `R / W`, standby
  `R / O`), with the standby's state, sync mode, lag and how long it has been following. `GET /api/dashboard`
  gains `replication` (`role`, `leader`, `standbys`).
- **Upgrading:** `make cnpg-operator` once per kind cluster, then `make migrate-to-cnpg ENV=<env>` once per
  environment: it copies every database and role, passwords included, from the old StatefulSet and keeps its volume
  as a backup. `pgaas_admin` is no longer a superuser; the `make` targets use the cluster's `postgres` superuser over
  the local socket. The `pgaas-db-init` ConfigMap and `deploy/postgres-init/` are gone: `make db-seed` creates the
  reader and demo data once.

## 0.16.0 — 2026-12-06

- **Prometheus metrics** on `/actuator/prometheus` (public, like health; every other actuator endpoint still needs an admin), with HTTP latency histograms. The pod is annotated for the monitoring stack, and every namespace gets the NetworkPolicy `allow-monitoring`, which lets only its Prometheus in.
- **Less memory.** The JVM now uses the serial GC, the C1 compiler only and 512 KiB thread stacks, with the heap at 60 % of the limit (`JAVA_TOOL_OPTIONS` in the `Dockerfile`). PGaas: request 384 → 320 Mi, limit 768 → 512 Mi, CPU 100 → 25m (it used ~240 Mi and a few mCPU). Its Postgres: request 128 → 192 Mi (it used ~155 Mi), CPU 50 → 25m.
- **dev runs one PGaas replica**, as qa does; prod keeps two.

## 0.15.0 — 2026-12-06

- **qa and prod environments (platform-docs#13).** `deploy/overlays/qa` and `prod` run PGaas in `infra-qa` (one
  replica) and `infra-prod`, each with its own Postgres. `make deploy ENV=qa|prod`; local ports per environment
  (UI 8102/8202/8302, Postgres 15432/25432/35432). Every overlay's namespace now also has a NetworkPolicy (only pods
  of namespaces with the same `env` label may connect), a ResourceQuota and container defaults.
- **`PGAAS_REGISTRY_ENVIRONMENTS`:** a PGaas serves only the registry entries of these environments; the others are
  left out without being reported as problems, for the PGaas of their environment. Empty (the default) serves all.
  The Registry screen shows it. `registry/databases.json` gains qa and prod entries for TaskManager, RPaaS and Vault
  Manager.

- **Namespace `infra-dev` (platform-docs#13).** In kind, PGaas and its Postgres now run in `infra-dev`, shared with
  the other infra apps, instead of their own `pgaas` namespace. The manifests use Kustomize: `deploy/base/` is the
  same everywhere and `deploy/overlays/dev/` holds what differs (namespace, Postgres address, dev quick login on).
  `make deploy ENV=dev` is the default. `make undeploy` removes only PGaas's own objects, data included, and keeps
  the shared namespace. Addresses change to `pgaas.infra-dev.svc.cluster.local:8090` and
  `postgres.infra-dev.svc.cluster.local:5432`; this is also pgaas-agent's new default `PGAAS_URL`. Registry entries
  now deliver to agents in `infra-dev` (RPaaS, vault-manager, Red Skull) and `product-dev` (TaskManager).

- **Docs reorganised.** The README is now short: what PGaas is, three screenshots, and how to run it. Everything else
  moved to `docs/`, one topic per page, with an index grouped by audience (`docs/README.md`). Environment variables
  are listed only in `docs/configuration.md`, and endpoints only in `docs/api.md`, which now also covers the
  Registry admin endpoints, `GET /api/v1/databases/{app}/{env}` and `/api/instances/available`. Screenshots moved to
  `docs/screenshots/`. `docs/database-setup.md` keeps its path, because other repos link to it.

## 0.14.1 — 2026-12-05

- **JetBrains Mono everywhere.** The whole UI uses JetBrains Mono (it was Inter, with JetBrains Mono only where the system had it), bundled with the app (`@fontsource-variable/jetbrains-mono`) so it looks the same on machines without the font. The base size is 12.5 px, since a monospace font is wider. Red Skull uses the same font.

## 0.14.0 — 2026-12-05

- **New look, shared with Red Skull:** the terminal theme is replaced by Red Skull's design: charcoal surfaces, one accent colour (Postgres blue for PGaas), Inter, cards and status colours kept apart from the accent.
  - **Sidebar:** servers with health, database count, connection bar and version; the admin screens (Managed databases, Registry, Users); the signed-in user with **Change password** and **Sign out**.
  - **Top bar:** `server / database` with a Database selector, and **Databases / Info / Tables** tabs in place of the in-pane `info ▸` / `tables ▸` / `← databases` buttons.
  - Stat cards with usage bars, a server card, database cards, restyled tables, a new login page and a new icon. The text bars (`█░`) are now real meters.
  - **Light theme and a Dark / Light switch** in the sidebar and on the login page. The light theme uses soft blue-grey surfaces, never pure white. Colours fade over 0.25 s when switching. The choice is saved in the browser (`localStorage`); without one, PGaas follows the system setting, applied before the first paint so there is no flash.
  - **Databases PGaas may not connect to are hidden** from the cards and the Database selector, instead of being shown greyed out. The heading says how many are hidden.
  - `npm run dev` can proxy to another backend: `API_TARGET=http://localhost:8102 npm run dev` uses the PGaas in kind.

**Upgrading** from 0.13.0 needs only the new build: this release changes only the UI. The theme choice is kept per browser. pgaas-agent did not change; apps can keep `pgaas-agent:0.11.0`.

## 0.13.0 — 2026-12-05

- **Encrypted passwords:** passwords no longer travel in readable form between the browser and PGaas. Before signing in, changing a password, adding a login or resetting one, the UI fetches `GET /api/auth/challenge` (RSA-2048 public key + single-use nonce, 60 s) and sends only `RSA-OAEP(nonce + "\n" + password)`. A captured request cannot be replayed, and plain `password` fields are refused with `400 plaintext_password`. The key pair and nonces live in the metadata database, so it works across replicas. Password fields are no longer kept in React state. **Breaking for scripts** that call these endpoints with plain passwords: they must encrypt the same way (see README, Logins).
- **Dev quick login (development only):** `PGAAS_DEV_QUICK_LOGIN=true` makes the login page list the first admin with its password; a tap signs in. It is shown only while `PGAAS_ADMIN_PASSWORD` still is that login's password, so it goes away once the password is changed. New endpoint `GET /api/auth/dev-accounts` (`404` when off). Off by default, including in `deploy/`; a warning is logged at startup when on. In kind: `kubectl -n pgaas set env deploy/pgaas PGAAS_DEV_QUICK_LOGIN=true`.
- **Registry:** Red Skull (`red-skull/dev`) is listed. It gets `red-skull-dev-host-request-db` through pgaas-agent and stores its users, password hashes and login history there.

**Upgrading** from 0.12.0 needs only the new build: PGaas creates `pgaas_login_key` and `pgaas_login_nonces` on start. Scripts that call `/api/auth/login`, `/api/auth/password` or `/api/users` with plain passwords must now encrypt them (see README, Logins). pgaas-agent did not change; apps can keep `pgaas-agent:0.11.0`.

## 0.12.0 — 2026-12-05

- **Registry copy in the database ([#20](https://github.com/Himanshu-Koshti-lab/PGaas/issues/20)):** every good read of `registry/databases.json` is saved in the metadata database (`pgaas_registry_copy`). If PGaas starts while the file cannot be read (GitHub down or unreachable), it uses that copy at once instead of answering `503` to every app, and the next good read replaces it. The Registry screen says when it is showing the saved copy and when that copy was read.
- **Fixed: an unreported registry error.** In some Java versions a refused connection to the registry source has no error message. That crashed the read with a `NullPointerException` in the log, so the Registry screen did not show the error, and the saved copy (above) would never have been used. The error is now reported as the exception's name, for example `ConnectException`.
- **Registry:** RPaaS (`rpaas/dev`) and Vault Manager (`vault-manager/dev`) are listed; they get `rpaas-dev-host-request-db` and `vault-manager-dev-host-request-db` through pgaas-agent, as TaskManager does. Vault Manager's master key stays in its own namespace, so PGaas holds only ciphertext.

**Upgrading** from 0.11.0 needs only the new build: PGaas creates `pgaas_registry_copy` on start and saves the registry at its first good read. pgaas-agent did not change; apps can keep `pgaas-agent:0.11.0`.

## 0.11.0 — 2026-12-05

- **pgaas-agent:** a small agent apps run next to themselves in Kubernetes. It asks PGaas for the app's database, checks the signed delivery and writes the credentials to a Secret (`SPRING_DATASOURCE_*`, `DATABASE_URL`, `PG*`), so apps need no code to use the registry. `make agent-image` builds it for kind. See [agent/README.md](agent/README.md).
- **Fixed: refusals right after a start.** Until PGaas had read the registry once (from GitHub, a moment after starting), apps got `403 not in registry`, and a pending delivery could be marked failed for good. Now the app API answers `503` with `Retry-After: 10`, and deliveries wait until the registry has been read.
- **Registry:** TaskManager (`taskmanager/dev`) is the first app listed; it gets `taskmanager-dev-host-request-db` through pgaas-agent.

**Upgrading** from 0.10.0: PGaas itself is unchanged, so only the new build is needed. To use the agent, build its image (`make agent-image` in kind, or `docker build agent/`) and follow [agent/README.md](agent/README.md).

## 0.10.0 — 2026-12-05

- **Registry:** `registry/databases.json` lists the apps that may ask for a database (`app`, `env`, `url`). Teams add an entry by pull request; PGaas reads the file from `main` every 2 minutes (`PGAAS_REGISTRY_SOURCE`, `PGAAS_REGISTRY_POLL_SECONDS`). Bad entries are skipped and shown, and a broken file keeps the last good copy.
- **Wipe or delete a managed database (admins):** **wipe** drops everything in it but keeps the database and its login; **delete** drops the database and its login. Both ask you to type the database name, disconnect anyone using it and are logged. API: `POST /api/instances/{id}/wipe` and `DELETE /api/instances/{id}`, both with `?confirm=<database>`.
- **App tokens:** admins issue, replace and revoke a token per entry on the new **Registry** screen. It is shown once; only its SHA-256 is stored.
- **App API:** `POST /api/v1/databases/{app}/{env}` with the app's token creates `<app>-<env>-host-request-db` if needed and answers `202` without credentials. PGaas then POSTs them to the entry's `url` + `/pgaas/credentials` (never to an address from the request), signed with HMAC-SHA256, and retries failures with backoff. `GET` on the same address shows the status. See [registry/README.md](registry/README.md).

**Upgrading** from 0.9.0 needs only the new build: PGaas adds its new tables and columns on start. With provisioning on, point `PGAAS_REGISTRY_SOURCE` at your `databases.json`; the default is `../registry/databases.json`, and kind reads the raw file on GitHub `main`.

## 0.9.0 — 2026-12-05

- **Logins:** PGaas now has a login page. Every API endpoint except login and the health probes needs a signed-in user. There are two roles: **viewer** (dashboards) and **admin** (also logins and managed databases). Passwords are stored as bcrypt hashes, and five wrong tries lock a login for 15 minutes.
- **Users screen** for admins: add logins, change roles, reset passwords (which unlocks the login and signs it out everywhere) and delete logins. Click your name to change your own password.
- **Sessions** are kept in the database, so they work across replicas: an `HttpOnly`, `SameSite=Strict` cookie, with CSRF protection on every change.
- **Metadata database:** logins, sessions and provisioning jobs now share one writable database, `PGAAS_METADATA_URL` / `_USER` / `_PASSWORD`. The `PGAAS_PROVISIONING_METADATA_*` variables still work as fallbacks.
- **Create databases from the UI (admins):** **Managed databases** asks for an app name and an environment. The database and its owner login are named `<app>-<env>-<admin>-db`, for example `orders-dev-alice-db`. Asking again returns the existing database. The list shows who created each database, and connection details now include a JDBC URL. The UI needs no operator token; API clients still send it. Viewers get 403; their apps will get databases through the registry.
- **Provisioning settings:** `PGAAS_PROVISIONING_ENVIRONMENTS` (default `dev,qa,stage,prod`) and `PGAAS_PROVISIONING_MONITOR_ROLE`, which grants a login such as `pgaas_reader` `CONNECT` on each new database so the dashboard can show it.
- **Connecting from the laptop:** `PGAAS_PROVISIONING_EXTERNAL_ENDPOINT` adds a "from your laptop" address and JDBC URL to the connection details. In kind it is `localhost:15432`, opened by `make db-port-forward`, because `postgres.pgaas.svc.cluster.local` resolves only inside the cluster.
- **Kind:** provisioning is on. Databases are created on the same Postgres by `pgaas_provisioner` (`CREATEDB CREATEROLE`, not a superuser), set up by `make provisioner-db`.
- `/actuator/health` shows only UP/DOWN unless an admin asks; `/actuator/info` and `/actuator/metrics` need an admin.

**Upgrading:** PGaas needs the metadata database and, on its first start, `PGAAS_ADMIN_PASSWORD`. Locally, run `docker exec -i pgaas-postgres psql -U pgaas_admin -d pgaas < db/metadata.sql` on an existing volume. In kind, `make deploy` does both.

## 0.8.0 — 2026-12-05

- **Container image:** a `Dockerfile` at the repository root builds the UI and the backend into one image, serving both on port 8090. It runs as UID 10001 and turns on the `/actuator/health/liveness` and `/readiness` probe endpoints. Extra servers come from a mounted `/config/pgaas-servers.yml`. `docker compose --profile app up -d --build` runs it next to the local Postgres.
- **Kubernetes:** `deploy/` holds plain manifests and the `Makefile` holds the commands to run PGaas and a Postgres for it in a local kind cluster. `make deploy` creates two replicas spread over nodes, random passwords kept in a Secret, and the first-start scripts from `db/`. `make port-forward` opens it on http://localhost:8102. See the README's "Kubernetes (kind)" section.

Nothing changes when you run the jar directly. Upgrading from 0.7.0 needs only the new build.

## 0.7.0 — 2026-12-04

- **Managed database provisioning (opt-in):** with `PGAAS_PROVISIONING_ENABLED=true`, PGaas creates a PostgreSQL database and an owner login on a separate provisioning cluster. Public connection rights are revoked on each new database. A background worker keeps job status in its own metadata database and, after a restart, resumes the same database and role.
- **Managed databases screen:** create databases, follow their status and view the connection details once ready. Every provisioning request needs the operator bearer token.
- **API:** `POST /api/instances` (JSON `{"name":"..."}` plus an `Idempotency-Key` header; repeating a request returns the same instance), `GET /api/instances` and `GET /api/instances/{id}/connection`.
- **Credentials:** each database password is derived from `PGAAS_PROVISIONING_PASSWORD_KEY` and the instance ID. The key must be at least 32 random bytes; keys made of one repeated byte, such as all zeros, are rejected at startup.

Provisioning is off by default, and monitoring stays read-only. Upgrading from 0.6.0 needs only the new build unless you turn provisioning on; see the README's "Managed database provisioning" section for its settings.

## 0.6.0 — 2026-12-03

- **Dashboard layout:** servers in a pane on the left, the selected server's details and databases in a pane on the right. Below 900px the panes stack.
- **Terminal look:** box panes with titles in the border, a powerline status bar, faint scanlines and glow. Loading lines end in a blinking cursor, which stops when the system asks for reduced motion.
- **No tabs:** the Info and Tables tabs are gone. Each server row has an `info ▸` button and each database card a `tables ▸` button. They open that view in the right-hand pane, with `← databases` (or Esc) to go back. `#info` and `#tables` links still work. A breadcrumb (`dashboard › server › database › view`) replaces the tab bar. `Alt+1..3` is removed.
- **PGaas banner** moved from the bottom of Info to the top left of the page. Toolbars show only the last update time and the refresh button.
- **Fix:** picking a server that is down no longer shows the previous server's databases under its name.

No API, database or configuration changes. Upgrading from 0.5.0 needs only the new build.

## 0.5.0 — 2026-11-29

- **Watch many servers:** list extra Postgres servers in `pgaas-servers.yml` (git-ignored; see `pgaas-servers.example.yml`). Each gets its own read-only pool (`PGAAS_POOL_MAX_PER_SERVER`, default 5).
- **Dashboard** starts from all servers: totals across servers, a card per server (address, version, uptime, connections, databases, size, cache hit, commits, rollbacks, deadlocks), then the selected server's databases. A server that is down is shown with its error.
- **Server selector** next to the database selector. Both are kept in the URL (`?server=&db=`), and the status bar shows the server.
- **API:** new `/api/servers`, and an optional `server` parameter on every other endpoint.

## 0.4.0 — 2026-11-29

- **Dashboard** is the new landing tab: server totals and a card per database with size, connections, cache hit rate, commits, rollbacks, deadlocks, row changes and temp space.
- **Choose a database:** click a card or use the selector in the tab bar. Info and Tables then show that database, and the choice is kept in the URL (`?db=`).
- **Per-database pools:** PGaas opens a small read-only pool for each other database the first time it is picked (`PGAAS_POOL_MAX_PER_DB`, default 3). It opens only databases the user may connect to.
- **Info** (renamed from Console) shows Server, Connection pool, Sessions and Settings. Its banner and toolbar moved to the bottom right. Sessions are limited to the selected database.
- **Tables** holds each table's details: click a table to see its **Schema** and **Recent ops** underneath. These replace the separate Schema and Recent ops tabs.
- The window title line at the top is gone.
- Every API endpoint except `/api/dashboard` and `/api/databases` takes an optional `db` parameter.
- The local Docker setup adds demo databases `inventory` and `archive` (no access).

## 0.3.0 — 2026-11-29

- The Console tab became an information page made of tables. The terminal prompt and its commands were removed.
- The product name is spelled PGaas everywhere.
- Sessions leave out PGaas's own connections.

## 0.2.0 — 2026-11-29

- Tables, Schema and Recent ops tabs.
- Fixed browsers keeping an old UI after a rebuild.

## 0.1.0 — 2026-11-29

- First release: a read-only Postgres console with a Spring Boot backend and a terminal-style React UI.
