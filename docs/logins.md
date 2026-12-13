# Logins

Who can sign in to PGaas, what each role may do, and how users and passwords are managed. How passwords and
sessions are protected is covered in [security.md](security.md#logins-and-sessions).

![The PGaas login page](screenshots/login.png)

## Roles

| Role | Can |
|---|---|
| **viewer** | See every dashboard: servers, databases, Info and Tables |
| **admin** | Also manage logins (**Users**), databases and registry tokens (**Managed databases**), and read `/actuator/metrics` and the health details |

Everything except the login page needs a signed-in user.

## The first admin

When there are no logins yet, PGaas creates one from `PGAAS_ADMIN_USERNAME` (default `admin`) and
`PGAAS_ADMIN_PASSWORD`. It refuses to start if the password is missing. After that, both variables are ignored.
Change the password after you first sign in.

## Managing users (admins)

Open **Users** in the sidebar to add logins, change their role, reset their password, or delete them.

- PGaas always keeps at least one admin, and you can't delete your own login.
- A password change or reset signs that user out everywhere. A role change takes effect on their next request.

## Passwords and lockout

- At least 12 characters, stored as bcrypt hashes.
- Five wrong passwords in a row lock the login for 15 minutes. An admin's password reset unlocks it at once.
- To change your own password, use **Change password** at the bottom of the sidebar.

## Sessions

A session ends after `PGAAS_SESSION_IDLE_MINUTES` without requests, and in any case `PGAAS_SESSION_MAX_HOURS` after
sign-in (defaults in [configuration.md](configuration.md#logins-and-sessions)). Sessions are kept in the metadata
database, so they survive restarts and work across replicas.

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
