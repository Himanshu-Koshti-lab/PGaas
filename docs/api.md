# API

Every PGaas endpoint. Everything needs a signed-in session, except the endpoints marked **public** or **token**.
Requests that change something also need CSRF ([security.md](security.md#logins-and-sessions)).

## Monitoring

All `GET`, for any signed-in user.

| Path | Returns |
|---|---|
| `/api/servers` | Every server with its summary, or `"status": "down"` and the error |
| `/api/dashboard` | The selected server's totals and databases, and `replication`: its leader and standbys (`role` leader, standby or standalone) |
| `/api/status` | Status-bar data: connection, version, pool usage |
| `/api/server` | Server details (the database page) |
| `/api/pool` | The connection pool's state and configuration |
| `/api/databases` | Every database on the server |
| `/api/activity` | Sessions from `pg_stat_activity` |
| `/api/flow` | Live flow snapshot: `at` (ms), `database` (cumulative commits, rollbacks, rows read / inserted / updated / deleted, blocks hit / read), `apps` (sessions by application: sessions, active, in_transaction, waiting, busy), `tables` (12 busiest: cumulative rows_read, rows_written, live_rows), `wal_bytes` (server WAL position, null on a standby), `replication`. Rates = change between two calls |
| `/api/map` | One server's connection map: `server` (address, version, connections), `links` (one per app + database: sessions, active, idle, in_transaction, waiting, longest_tx_s, users, clients, drivers), `databases` (connections, limit, size, accessible), `replication`. Takes `server` only |
| `/api/tables` | Table statistics |
| `/api/settings` | Key settings from `pg_settings` |

**Parameters:**
- `server` is a server id. It defaults to the server behind `PGAAS_DB_URL`.
- Endpoints that read one database also take `db`, which defaults to that server's configured database. Example:
  `/api/status?server=rpaas&db=postgres`. `/api/dashboard` and `/api/databases` read the whole server.

**Explorer** (Tables on the database page):

| Path | Returns |
|---|---|
| `/api/explorer/tables` | Every user table |
| `/api/explorer/schemas` | The schemas |
| `/api/explorer/tables/{schema}/{table}` | Columns and indexes |
| `/api/explorer/operations?limit=5[&schema=…&table=…]` | Recent operations |

## Logins and users

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/auth/csrf` | public | Sets the CSRF cookie |
| GET | `/api/auth/challenge` | public | `{publicKey, nonce, algorithm, expiresInSeconds}` |
| POST | `/api/auth/login` | public | `{"username", "credential"}` (encrypted) |
| GET | `/api/auth/options` | public | `{heimdall}`: whether "Sign in with Heimdall" is on |
| GET | `/oauth2/authorization/heimdall` | public | Starts Sign in with Heimdall (redirect); back on `/`, or `/?signin=not-allowed&sub=…`, `name-taken`, `cancelled`, `failed` |
| POST | `/api/auth/logout` | user | |
| GET | `/api/auth/me` | user | The signed-in user, their role and `provider` (`password` or `heimdall`) |
| POST | `/api/auth/password` | user | `{"current", "next"}`, both encrypted with one nonce |
| GET | `/api/users` | admin | |
| POST | `/api/users` | admin | `{"username", "credential", "role"}` |
| PUT | `/api/users/{name}/role` | admin | `{"role"}` |
| PUT | `/api/users/{name}/password` | admin | `{"credential"}` |
| DELETE | `/api/users/{name}` | admin | |

## Managed databases

Admin session, or the operator token as `Authorization: Bearer <token>` ([managed-databases.md](managed-databases.md#through-the-api)).

| Method | Path | Notes |
|---|---|---|
| GET | `/api/instances/available` | The environments you can choose |
| POST | `/api/instances` | `{"app","env"}` plus an `Idempotency-Key` header. With the token only, the 0.7.0 form `{"name"}` also works |
| GET | `/api/instances` | Every managed database and its status |
| GET | `/api/instances/{id}/connection` | Credentials, once the database is ready |
| POST | `/api/instances/{id}/wipe?confirm=<database>` | Wipe |
| DELETE | `/api/instances/{id}?confirm=<database>` | Delete |

## Registry

**Admin** endpoints, for the registry part of the managed databases in the Databases table. They exist only while provisioning is on.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/registry` | The entries, their databases and deliveries |
| POST | `/api/registry/sync` | Read the registry now (this replica only) |
| POST | `/api/registry/{app}/{env}/token` | Issue or replace the token. The answer is the only time it is shown |
| DELETE | `/api/registry/{app}/{env}/token` | Revoke the token |
| POST | `/api/registry/{app}/{env}/resend` | Send the credentials again; `409` if the app hasn't asked yet |

**Token** endpoints, called by apps with `Authorization: Bearer <app token>` ([registry.md](registry.md)):

| Method | Path | Notes |
|---|---|---|
| POST | `/api/v1/databases/{app}/{env}` | Ask for the database. `202`; the credentials are delivered to the registry `url` |
| GET | `/api/v1/databases/{app}/{env}` | Status of the database and its delivery; `404` if not asked yet |

## Health

`/actuator/health`, `/actuator/health/liveness` and `/actuator/health/readiness` are **public**. The details and
`/actuator/metrics` are for admins only.
