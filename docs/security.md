# Security

What PGaas guarantees, how it protects logins, and how to harden a deployment.

## Read-only monitoring

PGaas never changes the servers it watches:

- The monitoring API uses fixed `GET` endpoints and never runs SQL that a user supplies.
- Every pool, on every server and every database, is read-only (`hikari.read-only`, `readOnlyMode=always`), and each
  session runs `SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY`.
- Tests check that writes fail through every kind of pool.

PGaas writes only to its own metadata database and, when provisioning is on, to the managed cluster.

## Logins and sessions

**Passwords never travel in readable form.** Before it sends a password (signing in, changing a password, adding a
login, or resetting one), the UI asks for a challenge:

```
Browser                                            PGaas
   │ GET /api/auth/challenge ──────────────────────▶ │  RSA-2048 public key + nonce (single use, 60 s)
   │ credential = RSA-OAEP-SHA256(nonce + "\n" + password)
   │ POST /api/auth/login  username, credential ───▶ │  decrypt → use up the nonce → check bcrypt
   │ ◀────────────────────────────── session cookie  │
```

- DevTools, proxies and access logs see only the ciphertext. A captured request can't be replayed, because each nonce works once.
- Plain `password` fields are refused with `400 plaintext_password`.
- The key pair and the nonces are stored in the metadata database (`pgaas_login_key`, `pgaas_login_nonces`); the
  nonces only as SHA-256 hashes. So any replica can open a challenge that another replica issued.
- Password fields are read only when you submit, then cleared. They are never kept in React state.
- Passwords are stored as bcrypt hashes. Five wrong passwords lock the login for 15 minutes.

**Sessions.** The browser holds only a random token, in an `HttpOnly`, `SameSite=Strict` cookie. The database
stores only the token's SHA-256.

**CSRF.** Every request that changes something must send the `XSRF-TOKEN` cookie's value back in an `X-XSRF-TOKEN`
header. Requests with an `Authorization: Bearer` header are exempt, because browsers can't send that header cross-site.

**HTTPS.** Web Crypto works only over HTTPS or on `localhost`. On a network, HTTPS is also what protects the session
cookie; set `PGAAS_SECURE_COOKIE=true` when PGaas runs behind a TLS proxy.

**Dev quick login** shows a password on the login page. It is off by default; never turn it on where others can
reach PGaas ([logins.md](logins.md#dev-quick-login)).

## Provisioning

- Use a **separate PostgreSQL cluster** for managed databases. Its provisioning login needs only to create roles and
  databases, not superuser rights.
- Use **private endpoints**, and **TLS with certificate checks** in the JDBC URLs and in the apps' connections.
- Restrict each app login to its own database with database ACLs and `pg_hba.conf` rules.
- Keep `PGAAS_PROVISIONING_PASSWORD_KEY` in your secrets manager, and use the same key across restarts and replicas.
  Each database password is derived from this key and the instance ID, so if you change the key you must also
  rotate the real database passwords.
- Registry deliveries go only to the `url` in the registry, never in an API answer, and they are signed with the
  app's token ([registry.md](registry.md)).

## Hardening checklist

- [ ] HTTPS in front of PGaas, and `PGAAS_SECURE_COOKIE=true`
- [ ] Read-only monitoring roles, granted `pg_monitor` ([servers.md](servers.md))
- [ ] Every password, key and token comes from a Secret
- [ ] The first admin's password changed after the first sign-in
- [ ] `PGAAS_DEV_QUICK_LOGIN` is off
- [ ] Provisioning uses a separate cluster, private endpoints and TLS

*See also:* [logins.md](logins.md) · [deployment.md](deployment.md)
