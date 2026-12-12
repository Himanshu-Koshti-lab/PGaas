# Dashboard

What each part of the PGaas screen shows, and how to move around it.

![A selected database with its cards](screenshots/server-selected.png)

## Layout

| Part | Shows |
|---|---|
| **Sidebar** | Each server with a health dot, its database count, a connection bar and its Postgres version (or its error, if it is down). Admins also get **Managed databases**, **Registry** and **Users**. At the bottom: you, your role, the **Dark / Light** switch, **Change password** and **Sign out**. **«** (or **Ctrl+B** / **⌘B**) collapses it to a narrow rail of icons: server initials with a health dot, the admin screens, your avatar (change password), a theme button and sign out, each named in its tooltip. **»** expands it again; the browser remembers which |
| **Top bar** | Where you are (`server / database`), a **Database** selector, and the **Databases / Info / Tables** tabs |
| **Status bar** | Whether PGaas is connected, the server and database, the Postgres version and pool usage, refreshed every 3 s |

**Moving around:** click a server in the sidebar to select it. Then click a database card, or use the **Database**
selector, to pick a database. **Info →** on the server card and **Tables →** on a database card open those tabs.
**Esc** goes back to Databases, or closes an admin screen.

**Links:** the URL holds the server and database (`?server=rpaas&db=rpaas`), and the hash holds the tab (`#info`,
`#tables`), so you can share a link to any view.

**Theme:** the **Dark / Light** switch is in the sidebar and on the login page. The light theme uses soft blue-grey
surfaces, not white. Your browser remembers the choice. Until you pick one, PGaas follows your system setting.

## Databases tab

- **Totals across all servers:** how many servers are up, the number of databases, connections (with a usage bar), total size, and the Postgres versions in use.
- **Server card:** the address, login, version, uptime, connections, cache hit rate, commits, rollbacks and deadlocks. A server that is down shows only its error.
- **Replication line** on the server card: the leader (`▲`) and each standby (`▽`) with its state, for example `▲ pgaas-db-2 → ▽ pgaas-db-1 (streaming)`. Open a database to see them in full.
- **A card for each database:** size, connections, cache hit rate, commits, rollbacks, deadlocks, rows inserted/updated/deleted, and temp space. **Click a card** (or **Open →**) to open its database page.

PGaas shows only the databases its login may connect to. The heading counts the others ("2 without access hidden"),
and the server totals still include them. To read another database, PGaas opens a small read-only pool for it the
first time you select it; see [configuration](configuration.md#monitored-server-and-pools) for its size.

## Database page

![Database page](screenshots/database-page.png)

Clicking a database card (or **Open →**) opens that database: an overview on top, then **tabs**, one shown at a
time. The top bar's second tab is named after the database; **← Databases** or **Esc** goes back. Each tab refreshes
in the background (pool every 2 s; server, sessions and replication every 5 s; tables every 10 s), and **↻ refresh**
reloads it now.

| Part | Shows |
|---|---|
| **Overview** | An ASCII database icon, the name, owner, size, connections, cache hit rate, encoding, commits/rollbacks, rows inserted/updated/deleted and deadlocks |
| **Replication** tab | Where the database lives: the **leader** (green ASCII cylinder, `R / W`, serves reads and writes, apps connect here) and each **standby** (blue, `R / O`, keeps a full copy, failover only), joined by the WAL stream. For a standby: state (`streaming`), mode (`async`/`sync`), lag (bytes not yet replayed) and how long it has been following. After a failover the two swap within seconds. A server without standbys shows a single instance. Read from the instance PGaas is connected to (`pg_stat_replication`); names are CloudNativePG's pod names, or IP addresses on other servers. See [deployment](deployment.md#postgres-failover) |
| **Tables** tab | See below |
| **Sessions** tab | Other clients' sessions on this database, from `pg_stat_activity` |
| **Server & pool** tab | Server: name, version, host, user, primary or replica, read-only, size, connections, uptime, encoding, time zone. Pool: name and type, active / idle / total out of the maximum, waiting threads, sizes, timeouts, JDBC URL |
| **Settings** tab | Key settings from `pg_settings` |

Links: the URL holds the database and the tab, `?db=<name>#replication` (or `#tables`, `#sessions`, `#server`,
`#settings`), so any tab can be shared. Older `#info` links open Replication.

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
