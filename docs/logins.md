# Logins

Who can sign in to PGaas, what each role may do, and how users and passwords are managed. How passwords and
sessions are protected is covered in [security.md](security.md#logins-and-sessions).

![The PGaas login page](screenshots/login.png)

## Roles

| Role | Can |
|---|---|
| **viewer** | See every dashboard: servers, databases, Info and Tables |
| **admin** | Also manage logins (**Users**), databases and registry tokens (in the dashboard's **Databases** table: **+ New database** and each row's **manage**), and read `/actuator/metrics` and the health details |

Everything except the login page needs a signed-in user.

## The first admin

When there are no logins yet, PGaas creates one from `PGAAS_ADMIN_USERNAME` (default `admin`) and
`PGAAS_ADMIN_PASSWORD`. It refuses to start if the password is missing. After that, both variables are ignored.
Change the password after you first sign in.

## Managing users (admins)

Open **◉ Users** (next to **+ New database**, above the Databases table) to add logins, change their role, reset their password, or delete them.

- PGaas always keeps at least one admin, and you can't delete your own login.
- A password change or reset signs that user out everywhere. A role change takes effect on their next request.

## Passwords and lockout

- At least 12 characters, stored as bcrypt hashes.
- Five wrong passwords in a row lock the login for 15 minutes. An admin's password reset unlocks it at once.
- To change your own password, use **Change password** in the profile menu (your avatar, top right).

## Sessions

A session ends after `PGAAS_SESSION_IDLE_MINUTES` without requests, and in any case `PGAAS_SESSION_MAX_HOURS` after
sign-in (defaults in [configuration.md](configuration.md#logins-and-sessions)). Sessions are kept in the metadata
database, so they survive restarts and work across replicas.

## Sign in with Heimdall

With `PGAAS_HEIMDALL_CLIENT_SECRET` set, the login page also offers **Sign in with Heimdall** (OpenID Connect,
authorization code with PKCE, via Spring Security `oauth2Login`, which checks the ID token's signature, issuer,
audience, nonce and expiry). Passwords keep working.

- The role comes from the Heimdall account id (`sub`): `PGAAS_HEIMDALL_ADMINS` → admin, `PGAAS_HEIMDALL_VIEWERS` →
  viewer. Any other account is refused, and the login page shows its id for an admin to add. Taking an id off the
  lists removes its login at its next attempt.
- The first sign-in creates a login named after the account's email, marked as a Heimdall login
  (`pgaas_users.heimdall_sub`), with no password (`password_hash` is `!`, which no bcrypt check matches). Its role is
  set again from the lists at every sign-in. Users shows it with a *Heimdall* tag, without role or password controls.
  If a password login already has that name, the Heimdall sign-in is refused.
- After the sign-in the user gets an ordinary `PGAAS_SESSION` (SameSite=Lax for this one, as it is set at the end of a
  navigation that started at Heimdall). The sign-in in progress waits in the metadata database
  (`pgaas_oidc_requests`, 10 minutes), so it works with more than one replica.
- Sign out ends only the PGaas session; Heimdall asks "Continue as …?" next time.

Setup: register a confidential app `pgaas` at Heimdall (My apps) with the redirect URIs
`http://localhost:8102/login/oauth2/code/heimdall` (kind) and `http://localhost:8090/...`,
`http://localhost:5173/...` (local), then `make heimdall-secret`.

## Dev quick login

**For development only.** With `PGAAS_DEV_QUICK_LOGIN=true`, the login page lists the first admin with its password,
and one tap signs in.

![Dev quick login on the login page](screenshots/dev-quick-login.png)

- The admin is listed only while `PGAAS_ADMIN_PASSWORD` is still its password. It disappears once the password is changed.
- It is off by default. The dev overlay (`deploy/overlays/dev/`) turns it on, so `make deploy` in kind has it.
  PGaas logs a warning at startup when it is on.
- To turn it off in kind: `kubectl -n infra-dev set env deploy/pgaas PGAAS_DEV_QUICK_LOGIN=false`.
- **Never turn it on where other people can reach PGaas.**

*See also:* [security.md](security.md) · [api.md](api.md#logins-and-users)
