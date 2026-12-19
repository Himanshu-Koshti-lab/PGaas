# How an app gets its database: the registry and pgaas-agent

This page shows, step by step, how an app in Kubernetes gets a PostgreSQL database from PGaas with
[pgaas-agent](../agent/README.md), and why it works this way. TaskManager is the example; any app works the same.

- [1. One-time setup](#1-one-time-setup)
- [2. What happens when the agent starts](#2-what-happens-when-the-agent-starts)
- [3. Who talks to whom](#3-who-talks-to-whom)
- [4. When something goes wrong](#4-when-something-goes-wrong)
- [5. Benefits](#5-benefits)

## 1. One-time setup

Three people-steps, each done once per app and environment. After that, everything is automatic.

```mermaid
flowchart TD
    A["App team opens a PR in PGaas:<br/>add {app, env, url} to registry/databases.json"] --> B{"PR reviewed<br/>and merged?"}
    B -- no --> A
    B -- yes --> C["PGaas reads the registry<br/>(every 2 min, or 'sync now')"]
    C --> D["PGaas admin: Databases table →<br/>manage on the app's row → Issue token"]
    D --> E["App team stores the token once<br/>in a Secret: make pgaas-token"]
    E --> F["App team deploys:<br/>make deploy<br/>(app + pgaas-agent)"]
    F --> G(["Runs by itself from here:<br/>see section 2"])

    classDef people fill:#fff4d6,stroke:#c79a00,color:#000
    classDef auto fill:#e3f2fd,stroke:#1e88e5,color:#000
    class A,D,E,F people
    class C,G auto
```

| Step | Who | What it decides |
|---|---|---|
| Registry PR | app team, reviewed by PGaas owners | **which** app may have a database, and **where** its credentials may be sent (`url`) |
| Token | PGaas admin | **proof** that a request really comes from that app |
| Deploy | app team | runs the agent that receives the credentials and stores them in the app's namespace |

## 2. What happens when the agent starts

```mermaid
sequenceDiagram
    autonumber
    participant Agent as pgaas-agent<br/>(app namespace)
    participant PGaas
    participant PG as PostgreSQL<br/>(managed server)
    participant K8s as Kubernetes API
    participant App as App pods

    Note over App: Pods wait: Secret taskmanager-db<br/>does not exist yet
    Agent->>PGaas: POST /api/v1/databases/taskmanager/dev<br/>Authorization: Bearer #lt;token#gt;
    PGaas->>PGaas: token valid for this entry?<br/>entry in registry/databases.json?
    PGaas-->>Agent: 202 Accepted (no credentials in the answer)
    PGaas->>PG: CREATE ROLE + CREATE DATABASE<br/>taskmanager-dev-host-request-db (if missing)
    PGaas->>Agent: POST {registry url}/pgaas/credentials<br/>signed: X-PGaas-Timestamp, X-PGaas-Signature
    Agent->>Agent: check signature (key = SHA-256 of token)<br/>and timestamp (≤ 5 min old)
    Agent->>K8s: create/patch Secret taskmanager-db<br/>(SPRING_DATASOURCE_*, DATABASE_URL, PG*)
    Agent-->>PGaas: 204 delivered
    K8s-->>App: Secret exists → containers start<br/>(envFrom: taskmanager-db)
    App->>PG: connect as taskmanager-dev-host-request-db
```

Steps 5 to 9 take about a second in kind. The app pods start on their own as soon as the Secret appears: no
restart or redeploy is needed.

**Asking again is safe.** When the agent restarts, it asks again, PGaas finds the existing database and sends
the **same** credentials, and the Secret is rewritten unchanged.

## 3. Who talks to whom

```mermaid
flowchart LR
    subgraph repo["PGaas repo (GitHub)"]
        REG[("registry/<br/>databases.json")]
    end
    subgraph pgaasns["namespace infra-dev"]
        P["PGaas"]
        PG[("PostgreSQL")]
    end
    subgraph appns["namespace product-dev"]
        AG["pgaas-agent"]
        TOK[/"Secret<br/>taskmanager-pgaas-token"/]
        SEC[/"Secret<br/>taskmanager-db"/]
        APP["TaskManager pods"]
    end

    REG -- "polled: who may ask,<br/>where to deliver" --> P
    TOK -- "token" --> AG
    AG -- "1 · ask (token)" --> P
    P -- "2 · create db + login" --> PG
    P -- "3 · signed credentials<br/>(only to the registry url)" --> AG
    AG -- "4 · write" --> SEC
    SEC -- "5 · envFrom" --> APP
    APP -- "6 · SQL" --> PG
```

What each part may do:

| Part | Can | Cannot |
|---|---|---|
| PGaas | create databases and logins (as `pgaas_provisioner`, not a superuser) | send credentials anywhere but the registry `url` |
| pgaas-agent | ask for **its own** app's database; create Secrets and read/patch only `<app>-db` | read the token Secret, delete Secrets, touch other namespaces |
| App | use **its own** database with its own login | see other apps' databases (`CONNECT` is revoked from everyone else) |

## 4. When something goes wrong

```mermaid
flowchart TD
    S["Agent asks PGaas"] --> R{"PGaas answers"}
    R -- "202" --> D["PGaas delivers credentials"]
    R -- "401 / 403<br/>wrong token, or entry<br/>not merged yet" --> W1["wait 60 s"] --> S
    R -- "unreachable / 5xx" --> W2["wait 5 s, doubling<br/>up to 5 min"] --> S
    D --> V{"Agent checks<br/>signature + time"}
    V -- "bad" --> X["401: delivery refused<br/>(nothing written)"]
    V -- "good" --> K{"Secret written?"}
    K -- "yes" --> OK(["204: Delivered ✓<br/>app pods start"])
    K -- "no (RBAC, API down)" --> E["500"] --> RT["PGaas retries:<br/>10 s, doubling up to 10 min,<br/>10 attempts"] --> D
```

Where to look:

| Symptom | Check |
|---|---|
| App pods in `CreateContainerConfigError` | the Secret is not there yet: `kubectl -n <ns> logs deploy/<app>-pgaas-agent` |
| Agent log: `PGaas answered 403 … not in registry` | the registry PR is not merged, or PGaas has not read it yet (**sync now**) |
| Agent log: `PGaas answered 401` | wrong or revoked token: issue a new one, `make pgaas-token` |
| Databases table: delivery `Failed` | the agent was not reachable or answered an error; click **manage ›** on the row and **Resend credentials** after fixing it |

## 5. Benefits

**For app teams**

- **No database code.** The app reads ordinary environment variables. TaskManager (Spring Boot) only added
  the PostgreSQL driver; RPaaS (Node.js) needed no code change at all, because it already read `DATABASE_URL`.
- **Self-service by pull request.** One JSON line, reviewed like any change. No tickets, no waiting for a DBA.
- **Works for every replica and restart.** The credentials live in a Secret, not in one pod's memory, so new
  pods, rollouts and node failures all just work. TaskManager went from 1 replica (H2) to 2.
- **Any language.** Spring Boot (`SPRING_DATASOURCE_*`), Node.js and others (`DATABASE_URL`), `psql` (`PG*`).

**For security**

- **No passwords in Git, CI or chat.** Generated by PGaas, sent once, stored only in the app's Secret.
- **Credentials only go where the registry says.** PGaas never sends them to an address taken from the
  request, and never in an API answer. A stolen token alone does not reveal the password.
- **Every delivery is signed and fresh.** The agent refuses anything not signed with its token or older than
  5 minutes.
- **Least privilege everywhere.** One database and one login per app and environment; the provisioner is not a
  superuser; the agent can write only its own Secret.
- **Easy to revoke.** Revoke the token or remove the registry line, and PGaas refuses that app at once.

**For the platform**

- **One place to see every database:** who asked for it, when, its status and delivery (Registry and Managed
  databases screens), plus monitoring.
- **Consistent names:** `<app>-<env>-host-request-db`, so it is obvious who owns what.
- **Clean up from one screen:** wipe or delete a database without hunting for its owner's tooling.
- **Small and dependable:** the agent is one Python file (standard library only), about 30 MB of memory, and
  safe to restart at any time.

**Trade-offs to know**

- New registry entries take up to 2 minutes to be picked up (or press **sync now**).
- The agent needs Kubernetes; outside a cluster, receive the credentials yourself
  ([registry/README.md](../registry/README.md), section 3).
- If a database is deleted in PGaas, the next request creates a new, empty one with new credentials: restart the
  app after the agent has rewritten the Secret.
