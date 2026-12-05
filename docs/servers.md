# Watching servers

How to point PGaas at your own PostgreSQL servers, and how to watch more than one.

## 1. Create a read-only role

On each server, create a login that can only read. Granting it `pg_monitor` lets PGaas see every session.

```sql
CREATE ROLE pgaas_reader LOGIN PASSWORD '...';
ALTER ROLE pgaas_reader SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE mydb TO pgaas_reader;
GRANT pg_monitor TO pgaas_reader;
```

PGaas never writes to the servers it watches, whatever the role allows (see [security.md](security.md#read-only-monitoring)).
A read-only role is still the safest choice.

## 2. The main server

PGaas always watches one server: the one behind `PGAAS_DB_URL`, with the login `PGAAS_DB_USER` / `PGAAS_DB_PASSWORD`.
Its id is `PGAAS_SERVER_NAME`. All the variables are in [configuration.md](configuration.md#monitored-server-and-pools).

## 3. More servers

Copy `pgaas-servers.example.yml` to `pgaas-servers.yml` in the repository root, and list the servers:

```yaml
pgaas:
  servers:
    - id: rpaas                 # used in URLs: ?server=rpaas
      url: jdbc:postgresql://localhost:5432/rpaas
      username: pgaas_reader
      password: change-me
```

- `pgaas-servers.yml` holds passwords, so git ignores it. If you keep it somewhere else, for example when running
  the jar from another folder, set `PGAAS_SERVERS_FILE` to its path. In Kubernetes, mount it from a Secret
  ([deployment.md](deployment.md#kubernetes-requirements)).
- Each server gets its own read-only pool, which is closed when idle.
- A server that is down doesn't stop PGaas. The dashboard marks it **down** with its error, and the other servers keep working.

*See also:* [dashboard.md](dashboard.md) · [configuration.md](configuration.md)
