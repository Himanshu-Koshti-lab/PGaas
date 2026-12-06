# Development

How the code is laid out, how to run the tests, and how to cut a release. To run PGaas, see [getting-started.md](getting-started.md).

## Stack

| Part | Tech |
|---|---|
| Backend | Spring Boot 4.2 (Java 25), JDBC, HikariCP, Actuator |
| Frontend | React 19 + TypeScript, Vite, oxlint |
| Local database | PostgreSQL 17 in Docker |
| Tests | JUnit 5 + Testcontainers; Python `unittest` for the agent |

## Project layout

| Path | What it holds |
|---|---|
| `backend/` | The Spring Boot app. `pg/`: read-only queries, the server registry and each server's pools · `web/`: REST controllers · `auth/`: logins, sessions and access rules · `metadata/`: the pool for PGaas's own database · `provisioning/`: managed databases, the app API and credential delivery · `registry/`: reading the registry file, and app tokens · `config/`: caching for the UI |
| `frontend/` | The React app. `npm run build` writes into `backend/src/main/resources/static` |
| `agent/` | pgaas-agent: receives an app's credentials and writes them to a Kubernetes Secret ([README](../agent/README.md)) |
| `registry/` | `databases.json` and the guide for app teams ([README](../registry/README.md)) |
| `db/` | Init scripts for the local Postgres: the read-only role, sample data, demo databases, metadata and provisioner |
| `deploy/` | Kubernetes manifests for kind ([deployment.md](deployment.md#kind)) |
| `docs/` | These pages and their screenshots |

## Dev loop

```bash
docker compose up -d                                              # Postgres
cd backend && PGAAS_ADMIN_PASSWORD='…' ./mvnw spring-boot:run     # API on :8090
cd frontend && npm run dev                                        # UI on :5174 with hot reload
```

Before you push: `cd frontend && npm run lint && npm run build`.

## Tests

```bash
cd backend && ./mvnw test                 # 29 tests; starts postgres:17 with Testcontainers (needs Docker)
python3 -m unittest discover -s agent     # pgaas-agent: 6 tests, no Docker or cluster needed
```

The backend tests run real Postgres servers in Docker, plus one unreachable address. They cover:

- **Monitoring:** every endpoint, other servers and databases, a server that is down, and bad server or database names being refused.
- **Read-only:** writes refused through every kind of pool.
- **Logins:** encrypted passwords only (plain text, garbage and replays refused), CSRF, roles, the last admin kept,
  lockout, sessions ended by a password change or logout, dev quick login.
- **Provisioning:** names, get-or-create, token or admin access, wipe and delete.
- **Registry:** bad entries, per-entry tokens, signed deliveries with retries, removed entries, and the saved copy
  used when the source is down.
- **UI:** `/` serves the build with cache headers that stop browsers keeping an old copy.

## Releasing

1. **Feature PR** with a `CHANGELOG.md` entry. If the UI changed, retake the screenshots in `docs/screenshots/`.
2. **Version-bump PR** (`release/x.y.z`). Replace the old version in `backend/pom.xml`, `frontend/package.json` and
   its lock file, `Makefile`, `Dockerfile`, `agent/Dockerfile`, `deploy/base/app.yaml`, `docs/getting-started.md` and
   `docs/deployment.md`. Then date the CHANGELOG entry.
3. After the merge: `git tag -a vX.Y.Z -m "vX.Y.Z: <summary>"`, push the tag, `gh release create vX.Y.Z`, and `make deploy`.
