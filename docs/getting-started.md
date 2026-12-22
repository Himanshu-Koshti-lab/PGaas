# Getting started

How to run PGaas on your machine or in a local kind cluster, and how to sign in for the first time.

## Prerequisites

| To run | You need |
|---|---|
| On your machine | Java 25+, Node 20+, Docker |
| In kind | Docker, [kind](https://kind.sigs.k8s.io/), kubectl, and a cluster: `kind create cluster --name learn` |

## On your machine

```bash
# 1. PostgreSQL on port 5433: a read-only role, sample data, two demo databases and PGaas's metadata database
docker compose up -d

# 2. Build the UI into backend/src/main/resources/static
cd frontend && npm install && npm run build && cd ..

# 3. Start the backend; it serves the API and the UI on :8090
cd backend && PGAAS_ADMIN_PASSWORD='choose-a-long-one' ./mvnw spring-boot:run
```

Open **http://localhost:8090** and sign in as `admin`. That password is used only on the first start, to create the
first admin. Change it with **Change password** in the profile menu (your avatar, top right).

**A jar instead:** after building the UI, run `./mvnw clean package` in `backend/`, then `java -jar target/pgaas-1.10.0.jar`.
Always build the UI first, because the jar includes whatever is in `static/` at that moment.

**Demo data:** the `inventory` database has a few tables. `archive` is one that `pgaas_reader` may not open, so you
can see how PGaas hides databases it has no access to. These scripts run only when the volume is first created.
To recreate it, run `docker compose down -v && docker compose up -d`; this deletes the local data.

**A volume from before 0.9.0** has no metadata database. To add it without losing data, run
`docker exec -i pgaas-postgres psql -U pgaas_admin -d pgaas < db/metadata.sql`.

## In kind

```bash
make deploy           # build the image → load it into kind → secrets → apply deploy/overlays/dev → wait for the rollout
make port-forward     # → http://localhost:8102
make admin-password   # the password for the login "admin"
```

The other targets and the manifests are covered in [deployment.md](deployment.md#kind).

## UI development with hot reload

Keep a backend running, then:

```bash
cd frontend && npm run dev                                  # http://localhost:5174, proxies /api to :8090
API_TARGET=http://localhost:8102 npm run dev                # against PGaas in kind (after make port-forward)
```

To show the first admin's password on the login page while developing, see
[dev quick login](logins.md#dev-quick-login).

## Next steps

- Watch your own servers: [servers.md](servers.md)
- Find your way around the UI: [dashboard.md](dashboard.md)
