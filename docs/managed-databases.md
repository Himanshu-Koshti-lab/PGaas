# Managed databases

How admins create, wipe and delete PostgreSQL databases with PGaas, in the UI or through the API. To let apps ask
for their own database instead, see [registry.md](registry.md).

![The Databases table with a registry database's manage panel open](screenshots/managed-databases.png)

## In the Databases table

There is no separate screen: for admins (with provisioning on), the home server's **Databases** table on the dashboard
also shows every database PGaas manages, joined on the database name: the ones admins create here and the ones apps
ask for through the [registry](registry.md). Under the name, a managed row says its **source** (`app/env` for registry apps, or
`by <login>`); the **status** column shows its status and, under it, the token and the credential delivery for registry
apps; **manage ›** is at the right end of the row. A managed database the server does not list yet still gets a
row (`not created yet`, `being created`, or `not listed here` when it lives on another cluster or the monitor role
cannot connect). Clicking any other row still opens the database page.

- **Filter** with **All / Registry / Created by admins / Needs attention** (failed, delivery failed, or no token yet),
  and **search** by database, app, env, owner or login.
- **manage ›** opens the row's panel under it: three cards side by side, each a title bar, label / value rows with
  **copy** at the right, and its buttons at the bottom.
  - **Connection**: database, endpoint (in the cluster), from laptop, username, password, JDBC URL. All but the name
    say *hidden* until **reveal** in the card's title bar; the password stays dots until **show**; **hide** puts it away.
  - **Registry** (registry apps): app / env, where credentials are sent, token, delivery and its last error, with
    **New token** / **Issue token**, **Revoke token** and **Resend credentials**. A new token is shown once in the card.
    For a database an admin made it is **Created by an admin** instead (who, app / env, status: no token or delivery).
  - **Danger zone**: **Wipe…** (drops every table, keeps the database and login) and **Delete…** (drops the database
    and its login); either asks you to type the database name, in the card, before **Wipe it** / **Delete it** works.
- The status bar at the bottom shows `registry · <env> · <time>` (file and errors in its tooltip) with **⟳** to read it again now;
  read errors and entries it had to skip show as banners above the table.

## Turning it on

Provisioning is opt-in (`PGAAS_PROVISIONING_ENABLED=true`). It needs a separate PostgreSQL cluster for the managed
databases, and a provisioning login there that can create roles and databases. That login should not be a superuser.
All the settings are in [configuration.md](configuration.md#provisioning). How to harden it is in
[security.md](security.md#provisioning).

In kind, `make deploy` sets all of this up on the cluster's own Postgres, with the login `pgaas_provisioner`.

## Creating a database

Click **+ New database**, enter an app name and pick an environment. Its row's manage panel opens once it is created. The database and
its owner login get the same name:

```
<app>-<env>-<your login>-db        e.g. orders-dev-alice-db
```

- The name is shown as you type. A `.` or `_` in your login becomes `-`. The whole name must fit in 63 characters.
- Asking again for the same app and environment returns the existing database, and retries it if it failed.
- Each database starts with `CONNECT` revoked from everyone else.
- The environments come from `PGAAS_PROVISIONING_ENVIRONMENTS` (default `dev,qa,stage,prod`).
- With `PGAAS_PROVISIONING_MONITOR_ROLE` set (for example `pgaas_reader`), each new database grants that login
  `CONNECT`, so the dashboard can watch it.

## Wiping and deleting

Both are admin-only, in the open row's **Danger zone**. You type the database name to confirm (the button stays off
until it matches), and anyone still connected is disconnected.
**There is no undo**, so take a backup first if the data matters. PGaas logs who did it.

| Action | What happens |
|---|---|
| **wipe** | Drops every table, view, sequence, function and schema the owner login created. The database, login and password stay, so the app reconnects to an empty database |
| **delete** | Drops the database and its login (`DROP DATABASE … WITH (FORCE)`, `DROP ROLE`), and PGaas forgets it. If a registry app asks again, it gets a new, empty database with the same name |

## Through the API

Send the operator token (`PGAAS_PROVISIONING_TOKEN`) as `Authorization: Bearer <token>`. When that header is
present, only the token counts, not a session.

1. `POST /api/instances` with `{"app":"orders","env":"dev"}` and an `Idempotency-Key` header. With the token, the
   database is named `orders-dev-operator-db`. Reuse the same key when you retry a request.
2. `GET /api/instances` shows each database's status.
3. `GET /api/instances/{id}/connection` returns the credentials once the database is ready.

The full list is in [api.md](api.md#managed-databases).

## When something fails

If a worker stops before saving a job's status, it picks up the same database and role after a restart. A job
marked **Failed** may leave a role or database behind. Before you try again, check the managed cluster for that
instance ID.

Project access, credential rotation, backups and restores are not covered by this workflow.

*See also:* [registry.md](registry.md) · [configuration.md](configuration.md#provisioning)
