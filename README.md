# PGaas

**PostgreSQL monitoring and provisioning in one console.** PGaas watches any number of PostgreSQL servers and shows
their databases, connection pools, sessions, settings and tables. Admins can also create databases for apps, by hand
or automatically from a registry.

- **Read-only monitoring.** Fixed `GET` endpoints, no user-supplied SQL, and every connection pool is read-only.
- **Logins with roles.** Viewers see the dashboards. Admins also manage logins and databases.
- **Databases on request.** Apps listed in the registry get their own database, with the credentials delivered to a Kubernetes Secret.

**Watch the video** (79 seconds, with sound):

https://github.com/user-attachments/assets/902e6d19-a8c2-4d01-b5b8-69d977022bc8

![PGaas: the server picker in the top bar, the selected server's databases below](docs/screenshots/servers.png)

| Tables of a database | Dashboard |
|---|---|
| ![Tables with their schema](docs/screenshots/tab-tables.png) | ![The dashboard](docs/screenshots/light-theme.png) |

**About** (top right) explains how an app gets and uses its own database, with a moving diagram of who talks to whom:

| The About screen | How your app talks to PGaas |
|---|---|
| ![About: what PGaas is, the moving flow diagram and the four steps to connect an app](docs/screenshots/about.png) | ![The six messages between pgaas-agent, PGaas, PostgreSQL, the Secret and your app, in order](docs/screenshots/about-flow.gif) |

See all 13 screenshots on one page: [docs/screenshots.md](docs/screenshots.md).

## Run it

### On your machine

Needs Java 25+, Node 20+ and Docker.

```bash
docker compose up -d                                   # Postgres on :5433, with demo data
cd frontend && npm install && npm run build && cd ..   # build the UI into the backend
cd backend && PGAAS_ADMIN_PASSWORD='choose-a-long-one' ./mvnw spring-boot:run
```

Open **http://localhost:8090** and sign in as `admin` with that password. The password must be at least 12
characters, and it is used only on the first start.

### In Kubernetes (kind)

Needs Docker, kind and kubectl, and a kind cluster named `learn` (`kind create cluster --name learn`).

```bash
make deploy           # build the image, load it into kind, apply deploy/ (namespace infra-dev)
make port-forward     # → http://localhost:8102
make admin-password   # the password for the login "admin"
```

[Getting started](docs/getting-started.md) has more: UI development with hot reload, building a jar, and watching your own servers.

## Documentation

| | |
|---|---|
| [Getting started](docs/getting-started.md) | Install, run, first sign-in, development mode |
| [Dashboard](docs/dashboard.md) | Servers, databases, and the database page (replication, tables, sessions, settings) |
| [Watching servers](docs/servers.md) | Your own Postgres, a read-only role, more servers |
| [Logins](docs/logins.md) | Roles, users, passwords, sessions |
| [Managed databases](docs/managed-databases.md) | Creating, wiping and deleting databases |
| [Registry](docs/registry.md) | Apps asking for their own database |
| [Configuration](docs/configuration.md) | Every environment variable |
| [Deployment](docs/deployment.md) | Container image, Kubernetes, kind |
| [Security](docs/security.md) | Read-only guarantee, encrypted passwords, hardening |
| [API](docs/api.md) | Every endpoint |
| [Development](docs/development.md) | Project layout, tests, releasing |

All pages: **[docs/](docs/README.md)** · Changes: [CHANGELOG.md](CHANGELOG.md) ·
Running PGaas with RPaaS and monitoring: [platform-docs](https://github.com/Himanshu-Koshti-lab/platform-docs) ([how apps use the platforms, with charts](https://github.com/Himanshu-Koshti-lab/platform-docs/blob/main/docs/app-integration-flow.md))
