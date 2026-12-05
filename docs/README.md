# PGaas documentation

Start with the [README](../README.md) to run PGaas. Each page below covers **one topic**. Pick the group that fits what you're doing.

## Using PGaas

| Page | Read it to… |
|---|---|
| [Getting started](getting-started.md) | install and run PGaas, locally or in kind |
| [Dashboard](dashboard.md) | find your way around servers, databases, Info and Tables |
| [Logins](logins.md) | sign in, manage users, change passwords |

## Running PGaas

| Page | Read it to… |
|---|---|
| [Watching servers](servers.md) | point PGaas at your own PostgreSQL servers |
| [Configuration](configuration.md) | look up any environment variable (the only list of them) |
| [Deployment](deployment.md) | build the image and run it in Kubernetes |
| [Security](security.md) | understand what PGaas protects and how to harden it |

## Giving apps databases

| Page | Read it to… |
|---|---|
| [Managed databases](managed-databases.md) | create, wipe and delete databases as an admin or through the API |
| [Registry](registry.md) | let apps ask for their own database |
| [How an app gets its database](database-setup.md) | follow the whole flow with diagrams (app teams) |
| [registry/README.md](../registry/README.md) | add your app to the registry and check deliveries (app teams) |
| [agent/README.md](../agent/README.md) | use pgaas-agent, which writes the credentials to a Secret |

## Working on PGaas

| Page | Read it to… |
|---|---|
| [API](api.md) | call any endpoint |
| [Development](development.md) | find your way around the code, run the tests, cut a release |

## How these pages are organised

The pages follow the SOLID principles, applied to writing:

- **Single responsibility.** Each page covers one topic. Facts don't repeat: an environment variable is described only
  in [configuration.md](configuration.md), and an endpoint only in [api.md](api.md). Other pages link to them.
- **Open for extension.** A new feature gets a new page and a new row above, so existing pages don't need rewriting.
- **Same shape everywhere.** Every page opens with what it covers, then gives steps or tables, then a *See also* line.
- **Separate audiences.** Users, operators, app teams and developers each have their own group, so nobody has to
  read past what they don't need.
- **Depend on the source of truth.** Pages describe behaviour and link to the reference pages; they don't copy
  defaults that could drift.

Screenshots are in [screenshots/](screenshots/).
