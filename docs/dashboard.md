# Dashboard

What each part of the PGaas screen shows, and how to move around it.

![The selected server: header and databases table](screenshots/server-selected.png)

## Layout

| Part | Shows |
|---|---|
| **Top bar** | No sidebar: everything is in one bar. Left to right: the **PGaas** logo and *Postgres as a Service* (click to go back to the databases); the **server picker**, showing the selected server's health dot, name, `home` tag and database count (address and Postgres version in the tooltip), which opens a list of every server with its connection bar (`used/max`, or its error when it is down) to pick another; where you are (`← databases / <database>` on a database page, with a **Switch to** selector for another database, or `← databases / Users`); on the databases list, the server's numbers (connections with a bar, databases visible +without access, size, cache hit, commits with rollbacks / deadlocks when any); **ⓘ About** (see below); and the profile menu (your avatar: you, your role, the **Dark / Light** switch, **Change password**, **Sign out**) |
| **Status bar** | Where the server is (address, Postgres version, uptime; login in the tooltip), replication on the databases list (`▲ leader → ▽ standby (streaming)`), the pool of the database PGaas is connected to (active · idle · total/max; read-only in the tooltip), refreshed every 3 s; for admins on the home server also the registry (`registry · dev · <time> ⟳`: environments served and when it was read, ⟳ reads it again; file and errors in the tooltip) |

**Moving around:** pick a server in the top bar's server picker, then click a database's row to open it. Admins open **◉ Users** (logins and roles) next to **+ New database** above the table. On a database
page, **← databases** in the top bar or **Esc** goes back to the databases; **Esc** also closes an admin screen.

**About:** **ⓘ About** at the top right (`#about`) explains how an app connects to PGaas: a moving diagram of the six
messages between pgaas-agent, PGaas, PostgreSQL, the Secret and your app, the four steps (registry entry, app token,
pgaas-agent, `envFrom` the Secret) with copyable snippets, how to use the credentials from Spring Boot, Node.js or
`psql`, and a table of who talks to whom and how each call is secured. Every signed-in user can open it.

![The About screen](screenshots/about.png)

**Links:** the URL holds the server and database (`?server=rpaas&db=rpaas`), and the hash holds the tab
(`#server`, `#tables`, …, `#users`, `#account`, `#about`), so you can share a link to any view.

![Profile menu: user, role, theme, Change password, Sign out](screenshots/profile-menu.png)

**Theme:** the **Dark / Light** switch is in the profile menu (your avatar, top right) and on the login page. The light theme uses soft blue-grey
surfaces, not white. Your browser remembers the choice. Until you pick one, PGaas uses the light theme.

## Databases

Each fact is shown once: the server picker lists the servers, the top bar and status bar describe the selected one, and the table
holds one row per database.

- **Server numbers and details:** the top bar shows connections (with a usage bar), databases, total size, cache hit rate, and commits with rollbacks (`rb`) and deadlocks (`dl`) when there are any. The status bar shows the address, Postgres version and uptime, and on the databases list the replication summary: the leader (`▲`) and each standby (`▽`) with its state, for example `▲ pgaas-db-2 → ▽ pgaas-db-1 (streaming)`. A server that is down shows its error above the table.
- **Databases table:** one row per database with owner (`self` when the database's role has its name, as registry databases do), size, connections, cache hit rate, commits, rollbacks / deadlocks and rows inserted / updated / deleted. Click a column header to sort, and **click a row** to open its database page.

PGaas shows only the databases its login may connect to. The header counts the others ("+3 without access"), and
the server picker's count and total size still include them. To read another database, PGaas opens a small read-only pool for it the
first time you select it; see [configuration](configuration.md#monitored-server-and-pools) for its size.

## Database page

![Database page](screenshots/database-page.png)

Clicking a database's row opens that database: an overview on top with its replication beside the facts, then **tabs**, one shown at a time. The top bar
names it (`← server / database`); **← server** or **Esc** goes back, and **Switch to** opens another database on the same tab. Each tab refreshes
in the background (pool every 2 s; server and sessions every 5 s; tables every 10 s), and **↻ refresh** reloads it
now. Replication in the overview refreshes every 5 s.

| Part | Shows |
|---|---|
| **Overview** | An ASCII database icon, owner, size, connections, cache hit rate, encoding and temp space used, commits/rollbacks, rows inserted/updated/deleted and deadlocks |
| **Replication** (in the overview, right of the facts) | Where the database lives, as small cards: the **leader** (▲, `R/W`: serves reads and writes, apps connect here; host and uptime) `WAL →` each **standby** (▽, `R/O`: keeps a full copy, failover only; state such as `streaming`, mode `async`/`sync`, lag in bytes not yet replayed). Hover a card for the rest (what it serves, how long a standby has been following). After a failover the two swap within seconds. A server without standbys shows a single instance. Read from the instance PGaas is connected to (`pg_stat_replication`); names are CloudNativePG's pod names, or IP addresses on other servers. See [deployment](deployment.md#postgres-failover) |
| **Server & pool** tab (first) | Two compact property lists side by side, then the **sessions**: other clients' sessions on this database from `pg_stat_activity` (pid, user, application, client, state, for how long, query), with their count. Server: name, version, host, user, primary or replica, read-only, size, connections, uptime, encoding, time zone. Pool: name and type, active / idle / total out of the maximum, waiting threads, sizes, timeouts, JDBC URL |
| **Live flow** tab | The database drawn like Hawkeye's Live flow: **apps** (its sessions grouped by application name: sessions, active, in a transaction, waiting on a lock) → the **database** (transactions, rows read and written, rollbacks per second, cache hit) → its 12 **busiest tables** (rows read ↧ and written ↥ per second), and under the database the **standbys** it streams WAL to (state, lag, WAL bytes per second). Dots move along the links in proportion to the rates: green for rows written, blue for rows read, violet for WAL. Rates are the change between two `GET /api/flow` polls, one a second (paused while the browser tab is hidden). Postgres keeps no counters per application, so transactions are shared out between the apps by their sessions that started or finished something in the last 2 s; when none did, they came from connections that opened and closed between polls (*short-lived connections*). PGaas's own pool is left out of the apps, but its one query a second counts in the database's rates. Wheel to zoom, drag to pan, double-click to fit; click an app for its sessions (under Server & pool) or a table to open it under Tables. **❚❚ motion** stops the dots, the numbers keep updating |
| **Tables** tab | See below |
| **Settings** tab | Key settings from `pg_settings` |

Links: the URL holds the database and the tab, `?db=<name>#server` (or `#flow`, `#tables`, `#settings`), so
any tab can be shared. Older `#info`, `#replication` and `#sessions` links open Server & pool.

![Live flow: apps → database → busiest tables, with moving dots](screenshots/db-live-flow.png)

### Tables

Every user table in the database, with its rows, columns, size, index size, inserts/updates/deletes, dead rows, and
sequential and index scans. Click a column header to sort, and click a table to see its details. PGaas selects the
largest table when the tab opens.

| Detail | Shows |
|---|---|
| **Schema** | Columns (type, nullable, primary key, foreign key target, default) and indexes (size, scans, definition) |
| **Recent ops** | The 5 latest operations on the table or the whole database, refreshed every 5 s. Postgres keeps no statement history, so PGaas combines each client session's latest statement with each table's last vacuum, analyze and scans. Its own queries are left out |

| Schema | Recent ops |
|---|---|
| ![Tables with Schema](screenshots/tab-tables.png) | ![Tables with Recent ops](screenshots/tab-table-ops.png) |

*See also:* [servers.md](servers.md) to add servers · [api.md](api.md#monitoring) for the data behind these screens
