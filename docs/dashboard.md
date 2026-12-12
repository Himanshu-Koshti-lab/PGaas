# Dashboard

What each part of the PGaas screen shows, and how to move around it.

![A selected database with its cards](screenshots/server-selected.png)

## Layout

| Part | Shows |
|---|---|
| **Sidebar** | Each server with a health dot, its database count, a connection bar and its Postgres version (or its error, if it is down). Admins also get **Managed databases**, **Registry** and **Users**. At the bottom: you, your role, the **Dark / Light** switch, **Change password** and **Sign out** |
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
- **Replication card:** which Postgres instance is the **leader** (green database icon, `R / W`: takes reads and writes) and which are **standbys** (blue icon, `R / O`: replay the leader's changes, streamed as WAL). For each standby: its state (`streaming`), mode (`async`/`sync`), how far it is behind (bytes not yet replayed) and how long it has been following. After a failover the names swap within a few seconds. A server without standbys shows as a single instance. PGaas reads this from the instance it is connected to (`pg_stat_replication`); the names are CloudNativePG's pod names, or IP addresses on other servers. See [deployment](deployment.md#postgres-failover).

  ![Leader and standby](screenshots/replication.png)
- **A card for each database:** size, connections, cache hit rate, commits, rollbacks, deadlocks, rows inserted/updated/deleted, and temp space.

PGaas shows only the databases its login may connect to. The heading counts the others ("2 without access hidden"),
and the server totals still include them. To read another database, PGaas opens a small read-only pool for it the
first time you select it; see [configuration](configuration.md#monitored-server-and-pools) for its size.

## Info tab

![Info](screenshots/info.png)

Everything about the selected database, in four tables. The pool refreshes every 2 s; the server and sessions every 5 s.

| Section | Shows |
|---|---|
| **Server** | Name, version, host, user, primary or replica, read-only, size, connections, uptime, encoding, time zone |
| **Connection pool** | Pool name and type, active / idle / total out of the maximum, waiting threads, and the configuration (sizes, timeouts, JDBC URL) |
| **Sessions** | Other clients' sessions on this database, from `pg_stat_activity` |
| **Settings** | Key settings from `pg_settings` |

## Tables tab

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
