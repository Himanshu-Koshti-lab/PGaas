# Deployment

How to build the PGaas container image, what Kubernetes needs to run it, and how the local kind setup works.
For the settings, see [configuration.md](configuration.md).

## Container image

The root `Dockerfile` builds the UI and the backend into one image, which serves both on port 8090. The image
contains no passwords.

```bash
docker build -t pgaas:0.15.0 .
docker compose --profile app up -d --build   # local Postgres + PGaas → http://localhost:8090
```

The `app` compose profile is opt-in, so `docker compose up -d` still starts only Postgres. The image build doesn't
run the tests, because Testcontainers needs Docker. Run them in CI instead ([development.md](development.md#tests)).

## Kubernetes requirements

| | |
|---|---|
| **Port** | `8090` (`PGAAS_PORT`) |
| **Probes** | Liveness: `GET /actuator/health/liveness`. Readiness: `GET /actuator/health/readiness`. Don't use `/actuator/health` for liveness: it includes the database, so a database outage would restart the pod |
| **User** | UID/GID `10001`, so `runAsNonRoot: true` works. With `readOnlyRootFilesystem: true`, mount an `emptyDir` at `/tmp` |
| **Secrets** | `PGAAS_DB_PASSWORD`, the metadata and admin passwords, and the `PGAAS_PROVISIONING_*` secrets, all from a Secret |
| **More servers** | Mount `pgaas-servers.yml` from a Secret at `/config/pgaas-servers.yml`. The file is optional |
| **Memory** | The JVM sizes its heap to 60 % of the memory limit, so set one (512 Mi here). The image also uses the serial GC, the C1 compiler only and 512 KiB thread stacks (`JAVA_TOOL_OPTIONS` in the `Dockerfile`): about 250–350 MiB in use |
| **Replicas** | Two or more work: sessions, login keys and nonces are in the metadata database |
| **Service links** | Set `enableServiceLinks: false`. Otherwise Kubernetes injects `PGAAS_PORT=tcp://…` for a Service named `pgaas`, and PGaas fails to start |
| **TLS** | Terminate it at the Ingress |

## kind

`deploy/` runs PGaas, and a Postgres for it to watch, in a local [kind](https://kind.sigs.k8s.io/) cluster
(`KIND_CLUSTER`, default `learn`). It goes into the namespace `infra-<env>`, which PGaas shares with the other
infra apps (vault-manager, RPaaS, Red Skull). `ENV` picks the environment, default `dev`: `make deploy ENV=dev`.

| Command | Does |
|---|---|
| `make deploy` | Build the image → load it into kind → create secrets and init scripts → apply → wait for the rollout |
| `make port-forward` | Serve PGaas at http://localhost:8102 (qa 8202, prod 8302) |
| `make admin-password` | Print the first admin's password |
| `make db-port-forward` | Serve the environment's Postgres at `localhost:15432` (qa 25432, prod 35432), to reach managed databases from your laptop |
| `make status` | Show pods, services and volumes |
| `make undeploy` | Delete PGaas, its Postgres, Secret and volume, **data included**. The shared namespace stays |

| File | Creates |
|---|---|
| `deploy/base/` | What runs in every environment, without a namespace ([Kustomize](https://kubectl.docs.kubernetes.io/references/kustomize/), built into `kubectl`) |
| `deploy/overlays/<env>/` | `dev`, `qa`, `prod`: the namespace `infra-<env>` (labels `group: infra`, `env: <env>`), the Postgres address apps get, `PGAAS_REGISTRY_ENVIRONMENTS=<env>` (this PGaas serves only that environment's registry entries), one replica in qa, and dev quick login in dev only. Each overlay's `namespace.yaml` also holds the namespace's shared objects, identical in every repo of the group: the NetworkPolicy `allow-same-environment` (only pods of namespaces with the same `env` label may connect, so dev never reaches qa or prod), a ResourceQuota and container defaults (LimitRange). `kubectl kustomize deploy/overlays/qa` shows the result |
| `deploy/base/postgres.yaml` | PostgreSQL 17: a StatefulSet with a 1 Gi volume, behind the headless Service `postgres`. On first start it runs the scripts in the `pgaas-db-init` ConfigMap |
| `deploy/base/app.yaml` | PGaas: ConfigMap `pgaas-config`, Service `pgaas`, and a Deployment with 2 replicas (1 in dev and qa, by the overlay) spread over nodes. An init container waits for Postgres |
| `deploy/postgres-init/03-reader-password.sh` | Sets `pgaas_reader`'s password to the random one from the Secret, on first start |
| `db/provisioner.sql` | The login `pgaas_provisioner` (`CREATEDB CREATEROLE`, not a superuser), run by `make provisioner-db` on every deploy |
| `db/metadata.sql` | The metadata database `pgaas_meta` and its login `pgaas_app`, run by `make metadata-db` on every deploy. It creates only what is missing |

**Passwords are not in git.** `make secrets` creates the Secret `pgaas-secrets` with random values. When a newer
version needs new keys, it adds them without touching the existing ones.

`make deploy` builds the `pgaas-db-init` ConfigMap from `db/init.sql`, `db/demo-databases.sql` and the script above,
the same files docker-compose uses.

*See also:* [security.md](security.md#hardening-checklist) · [configuration.md](configuration.md)

## Monitoring

The monitoring stack (monitoring-infrastructure, one instance in `infra-dev`) reads `/actuator/prometheus` on port 8090 in every
environment: the pod template's `prometheus.io/*` annotations opt in, and each namespace's NetworkPolicy
`allow-monitoring` lets only that Prometheus in. The endpoint needs no login and holds counters and timings only.
Every other actuator endpoint still needs an admin. Logs (stdout) and container CPU/memory are collected without any setting. In Grafana: dashboard *Kubernetes
apps*, app `pgaas`.
