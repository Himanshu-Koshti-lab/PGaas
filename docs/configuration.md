# Configuration

Every environment variable PGaas reads. This is the **only** list of them; the other pages link here.

## Monitored server and pools

| Variable | Default | What it sets |
|---|---|---|
| `PGAAS_DB_URL` | `jdbc:postgresql://localhost:5433/pgaas` | The main server to watch |
| `PGAAS_DB_USER` | `pgaas_reader` | Its login ([read-only role](servers.md#1-create-a-read-only-role)) |
| `PGAAS_DB_PASSWORD` | `reader` | Its password |
| `PGAAS_SERVER_NAME` | `pgaas` | The main server's id, used in URLs (`?server=`) |
| `PGAAS_POOL_NAME` | `pgaas-pool` | Name of the main pool |
| `PGAAS_POOL_MAX` | `10` | Size of the main pool |
| `PGAAS_POOL_MIN_IDLE` | `2` | Idle connections the main pool keeps |
| `PGAAS_POOL_MAX_PER_DB` | `3` | Pool size for each other database opened from the dashboard |
| `PGAAS_SERVERS_FILE` | `../pgaas-servers.yml` | More servers to watch ([servers.md](servers.md#3-more-servers)) |
| `PGAAS_POOL_MAX_PER_SERVER` | `5` | Pool size for each server in that file |

## Server

| Variable | Default | What it sets |
|---|---|---|
| `PGAAS_PORT` | `8090` | HTTP port for the API and the UI |
| `PGAAS_SECURE_COOKIE` | `false` | Set `true` when PGaas is served over HTTPS behind a proxy |

## Metadata database

PGaas's own small, writable database. It holds logins, sessions, provisioning jobs, tokens and the registry copy.

| Variable | Default |
|---|---|
| `PGAAS_METADATA_URL` | `jdbc:postgresql://localhost:5433/pgaas_meta` |
| `PGAAS_METADATA_USER` | `pgaas_app` |
| `PGAAS_METADATA_PASSWORD` | `app` |

`PGAAS_PROVISIONING_METADATA_URL`, `_USER` and `_PASSWORD` from 0.7.0 still work as fallbacks.

## Logins and sessions

| Variable | Default | What it sets |
|---|---|---|
| `PGAAS_ADMIN_USERNAME` | `admin` | The first admin, created only when there are no logins yet |
| `PGAAS_ADMIN_PASSWORD` | none | **Required on the first start** (at least 12 characters) |
| `PGAAS_SESSION_IDLE_MINUTES` | `60` | A session ends after this long without requests |
| `PGAAS_SESSION_MAX_HOURS` | `12` | … and at the latest this long after sign-in |
| `PGAAS_DEV_QUICK_LOGIN` | `false` | **Development only**: show the first admin on the login page ([logins.md](logins.md#dev-quick-login)) |
| `PGAAS_HEIMDALL_CLIENT_SECRET` | none (off) | PGaas's client secret at Heimdall. Set = **Sign in with Heimdall** next to passwords ([logins.md](logins.md#sign-in-with-heimdall)). In kind from the optional Secret `pgaas-heimdall` (`make heimdall-secret`) |
| `PGAAS_HEIMDALL_CLIENT_ID` | `pgaas` | PGaas's client id at Heimdall |
| `HEIMDALL_ISSUER` | `http://localhost:8196` | Heimdall's address as browsers see it, and the `iss` of its tokens |
| `HEIMDALL_URL` | the issuer | Where PGaas itself reaches Heimdall for tokens and keys (kind: `http://heimdall.infra-dev.svc.cluster.local:8096`) |
| `PGAAS_HEIMDALL_ADMINS` / `PGAAS_HEIMDALL_VIEWERS` | none | Heimdall account ids (`sub`), comma-separated, that sign in as admin / viewer. Other accounts are refused |

## Provisioning

Off by default. What it does is described in [managed-databases.md](managed-databases.md).

| Variable | Value |
|---|---|
| `PGAAS_PROVISIONING_ENABLED` | `true` to turn it on |
| `PGAAS_PROVISIONING_ADMIN_URL` | JDBC URL of the managed cluster's maintenance database |
| `PGAAS_PROVISIONING_ADMIN_USER`, `PGAAS_PROVISIONING_ADMIN_PASSWORD` | The provisioning login |
| `PGAAS_PROVISIONING_ENDPOINT` | The private PostgreSQL host and port that apps connect to |
| `PGAAS_PROVISIONING_EXTERNAL_ENDPOINT` | Shown as "from your laptop" when `ENDPOINT` only resolves inside the cluster, e.g. `localhost:15432` with `make db-port-forward` |
| `PGAAS_PROVISIONING_TOKEN` | The operator bearer token, e.g. from `openssl rand -hex 32` |
| `PGAAS_PROVISIONING_PASSWORD_KEY` | A stable Base64 key, e.g. from `openssl rand -base64 32`. Database passwords are derived from it, so it [must not change](security.md#provisioning) |
| `PGAAS_PROVISIONING_ENVIRONMENTS` | The `<env>` choices. Default `dev,qa,stage,prod` |
| `PGAAS_PROVISIONING_MONITOR_ROLE` | A login granted `CONNECT` on each new database, e.g. `pgaas_reader`. Empty for none |

## Registry

| Variable | Default | What it sets |
|---|---|---|
| `PGAAS_REGISTRY_ENVIRONMENTS` | empty: all (in kind: the overlay's env, `dev`) | One PGaas per environment: serve only the registry entries of these environments, comma-separated. Others are left out silently, for the PGaas of their environment |
| `PGAAS_REGISTRY_SOURCE` | `file:../registry/databases.json` (in kind: the raw file on GitHub's `main`) | Where the registry is read from |
| `PGAAS_REGISTRY_POLL_SECONDS` | `120` | How often it is read |
| `PGAAS_REGISTRY_RETRY_SECONDS` | `10` | First delay after a failed delivery. It doubles, up to 10 minutes |
| `PGAAS_REGISTRY_DELIVERY_ATTEMPTS` | `10` | Delivery attempts before giving up |
