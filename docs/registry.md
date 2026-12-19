# Registry

How apps get their own database without anyone clicking anything. This needs
[provisioning](managed-databases.md#turning-it-on) to be on. For the whole flow with diagrams, see
[database-setup.md](database-setup.md). App teams should read [registry/README.md](../registry/README.md).

![A registry database's manage panel in the Databases table: token, delivery and connection](screenshots/registry.png)

## How it works

[`registry/databases.json`](../registry/databases.json) lists the apps that may ask for a database. It is also the
access list: PGaas only ever sends an app's credentials to the `url` in that app's entry.

1. **Add the app.** Its team adds `{"app": "orders", "env": "dev", "url": "http://orders.orders.svc.cluster.local:8080"}`
   in a pull request. PGaas reads the file every `PGAAS_REGISTRY_POLL_SECONDS`, or at once when you click **⟳** on the registry segment of the status bar.
2. **Issue a token.** An admin clicks **manage ›** on the app's row in the dashboard's **Databases** table, then **Issue token**. The token is shown only
   once, and PGaas stores only its SHA-256. You can replace or revoke a token there.
3. **The app asks.** It calls `POST /api/v1/databases/orders/dev` with `Authorization: Bearer <token>`. PGaas answers
   `202` without any credentials, creates `orders-dev-host-request-db` if it doesn't exist yet, and POSTs the
   credentials to `<url>/pgaas/credentials`. The request is signed:
   `X-PGaas-Signature: sha256=HMAC-SHA256(SHA-256(token), "<X-PGaas-Timestamp>.<body>")`.
4. **Retries.** If a delivery fails, PGaas tries again with a growing delay, up to a set number of attempts
   ([configuration](configuration.md#registry)). Asking again, or clicking **resend**, sends the credentials again.

**In Kubernetes, apps need no code for this.** [pgaas-agent](../agent/README.md) runs next to the app. It asks for
the database, checks the delivery, and writes the credentials to a Secret (`SPRING_DATASOURCE_*`, `DATABASE_URL`,
`PG*`) that the app reads as environment variables. TaskManager, RPaaS, Vault Manager and Red Skull all get their
databases this way.

## One PGaas per environment

kind runs one environment, dev (`infra-dev`), so the file lists only `dev` entries. Each environment would get its
own PGaas: `PGAAS_REGISTRY_ENVIRONMENTS` (set by the overlay, `dev`) makes a PGaas serve only its own entries.
Entries of other environments are left out without being reported as problems, and the **Databases** table shows
"entries for dev only". An app needs one entry and one token per environment.

## When PGaas refuses a request

| Answer | Why |
|---|---|
| `401` / `403` | The token is missing, or belongs to another entry |
| `403` | The entry isn't in the registry, or has been removed |
| `503` + `Retry-After: 10` | PGaas has just started and hasn't read the registry yet |

## When the registry can't be read

- If the file can't be read, PGaas keeps the last good copy.
- Bad entries are skipped and listed above the **Databases** table.
- Every good read is also saved in the metadata database. If PGaas starts while GitHub is down, it uses that copy at
  once, and the line above the **Databases** table says so.

*See also:* [database-setup.md](database-setup.md) · [api.md](api.md#registry)
