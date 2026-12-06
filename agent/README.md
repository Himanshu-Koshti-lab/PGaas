# pgaas-agent: your app's database, delivered to a Kubernetes Secret

The easiest way for an app in Kubernetes to use the [registry](../registry/README.md). Run the agent next
to your app. It asks PGaas for the database, receives the signed credentials, checks them, and writes
them to a Secret your app reads as ordinary environment variables. Your app's code does not change.

```
pgaas-agent ──POST /api/v1/databases/<app>/<env> (token)──▶ PGaas
pgaas-agent ◀── signed credentials (to the registry url) ── PGaas
pgaas-agent ──writes──▶ Secret <app>-db
your app pods ◀── envFrom: Secret <app>-db   (they wait until it exists, then start)
```

**[docs/database-setup.md](../docs/database-setup.md)** walks through the whole flow with diagrams: setup,
what happens on start, who may do what, failures and retries, and the benefits.

[TaskManager](https://github.com/Himanshu-Koshti-lab/TaskManager) (Spring Boot, `SPRING_DATASOURCE_*`) and
[RPaaS](https://github.com/Himanshu-Koshti-lab/RPaaS) (Node.js, `DATABASE_URL`) run this way: see their
`deploy/30-pgaas-agent.yaml`. [Vault Manager](https://github.com/Himanshu-Koshti-lab/vault-manager) shows how to map
the keys to an app's own variable names (`VAULT_DB_URL` from `SPRING_DATASOURCE_URL`, …) with `secretKeyRef`.

## Set it up

1. **Registry entry**, by pull request to this repo. The `url` is the agent's Service:
   ```json
   {"app": "taskmanager", "env": "dev", "url": "http://taskmanager-pgaas-agent.taskmanager.svc.cluster.local:8080"}
   ```
2. **Token**: after the merge, a PGaas admin opens **Registry** and clicks **issue token**. Store it in a
   Secret in your namespace (here `taskmanager-pgaas-token`, key `PGAAS_TOKEN`) without echoing it.
3. **Deploy** a ServiceAccount, a Role that may write only your Secret, a Service and the agent
   Deployment. Copy TaskManager's `deploy/30-pgaas-agent.yaml` and change the names, `PGAAS_APP` and
   `PGAAS_ENV`.
4. **Point your app at the Secret**: `envFrom: [{secretRef: {name: <app>-db}}]`.

In kind, `make agent-image` (in this repo) builds `pgaas-agent:<version>` and loads it into the cluster.

## The Secret

| Key | For |
|---|---|
| `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, `SPRING_DATASOURCE_PASSWORD` | Spring Boot (add the PostgreSQL driver) |
| `DATABASE_URL` | Node.js and most other stacks (`postgresql://user:password@host:port/database`, URL-escaped) |
| `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` | `psql` and other libpq clients |

The Secret is labelled `app.kubernetes.io/managed-by: pgaas-agent`. The credentials stay the same when the
agent restarts or asks again. If the database is deleted in PGaas, the next request makes a new, empty one
with new credentials; restart your app afterwards.

## Settings

| Variable | Default |
|---|---|
| `PGAAS_APP`, `PGAAS_ENV` | required: the registry entry |
| `PGAAS_TOKEN` | required: the app token, from a Secret |
| `PGAAS_URL` | `http://pgaas.infra-dev.svc.cluster.local:8090` |
| `SECRET_NAME` | `<app>-db` |
| `PORT` | `8080` |

## What it checks

- Deliveries need a valid `X-PGaas-Signature` made with this app's token, and a timestamp no more than
  5 minutes old. Others get `401`, and deliveries for another app or environment get `400`.
- If the Secret cannot be written, it answers `500` and PGaas retries with backoff.
- If PGaas refuses the request (`401`/`403`: wrong token, or the entry is not merged yet), it asks again
  every minute; if PGaas cannot be reached, after 5 s, doubling up to 5 minutes.
- `GET /status` shows what it has done, without credentials. `GET /healthz` is for probes.

It is one file, [agent.py](agent.py), using only the Python standard library. Tests:
`python3 -m unittest discover -s agent`.
