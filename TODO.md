# TODO

Ideas still to discuss. Nothing here is decided or built yet.

## On-demand pgaas-agent and password rotation

### Why

pgaas-agent runs all the time (one pod per app, about 26 MiB of memory, 10m CPU requested), but it is needed only
for a few seconds: when the app first asks for its database, or when the credentials must be sent again. PGaas
sends credentials only when the agent asks or an admin clicks **resend**; it never rotates passwords today.

| Event | Agent needed? |
|---|---|
| First deploy | yes |
| Secret `<app>-db` deleted, or the namespace recreated | yes |
| The app's database deleted and recreated in PGaas (new password) | yes |
| An admin clicks **resend** | yes |
| Database wiped, PGaas restarted, token revoked | no: same credentials, the Secret keeps working |

Stopping the agent would save memory and CPU (about 80 MiB and 30m for the 3 apps today) and leave no
always-running pod that may write Secrets. Disk does not change: the 74 MB image stays on the nodes.

### Options for an on-demand agent

**A. One-time Job, PGaas still sends to the agent (closest to today).** The agent asks, waits for the signed
delivery, writes the Secret and exits. A suspended CronJob holds the definition;
`kubectl create job --from=cronjob/<app>-pgaas-agent` starts a run, from `make deploy` and a new
`make db-credentials`. A Service points at the Job's pod while it runs.
- ✅ Credentials still go only to the address in the registry, so a leaked token alone cannot fetch them.
- ⚠️ **resend** works only while a run is going; otherwise the delivery ends as Failed.

**B. Job, the agent fetches the credentials.** PGaas returns them in its reply. No Service, no open port, no
retries; needs a PGaas API change.
- ❌ Anyone with the token could fetch the password, not just the registered app.

**C. Init container in the app's pods.** No separate agent, but the app's pods get Secret write access, both
replicas ask, and an app restart depends on PGaas being up.

**D. A schedule on A** (for example hourly): the agent runs for a few seconds and fixes a lost Secret on its own.
Rotation, below, needs this.

To handle in any option: a failed run (registry entry not merged → 403) must fail visibly, so `make deploy`
waits for the Job and prints its logs. Jobs cannot be re-applied, so each run is a new Job made from the CronJob.

### Password rotation

Two problems, whichever option is chosen:

1. **PGaas cannot start a stopped agent** (it has no access to app namespaces). So the old password must keep
   working for a grace period. Usual Postgres pattern: **two logins per app**. A no-login owner role owns the
   tables; logins `<db>_a` and `<db>_b` are members of it and take turns. A rotation gives the idle login a new
   password and sends it; PGaas disables the old login once `pg_stat_activity` shows nothing uses it and the
   grace period has passed. (Today each app has a single login.)
2. **Running pods do not see a changed Secret.** The apps read the password from environment variables, set only
   when a container starts. After writing the Secret the agent must restart the app's Deployment (rolling, no
   downtime with 2 replicas). RBAC: `patch` on that one Deployment, limited by name.

Flow with an hourly agent (A + D):

```
CronJob, hourly ──► agent: "I have version 3"
      PGaas: current is 3 ──► "up to date" ──► agent exits
      PGaas: current is 4 ──► sends version 4 (signed, to the registry address)
                                 │
          agent writes <app>-db (version noted on the Secret), restarts the Deployment, confirms, exits
                                 │
      PGaas: no connection uses the old login + grace period passed ──► disables it
```

| | Always-running agent (today) | Hourly agent |
|---|---|---|
| Idle cost | ~26 MiB per app, all the time | a few seconds per hour |
| Routine rotation | arrives instantly | within the hour; harmless thanks to the grace period |
| Leaked password | fixed in seconds | short break, or a manual `make db-credentials` |
| Restart pods after rotation | needed | needed |
| Two logins + grace period in PGaas | needed | needed |

**Suggestion:** option A with an hourly schedule (A + D). Most of the rotation work (two logins, grace period,
restarting pods) is needed either way.

### To decide

1. How credentials arrive: PGaas sends to the agent (A), or the agent fetches them (B)?
2. What starts the agent: `make deploy` and a manual command only, or also a schedule?
3. PGaas's **resend** button: keep, reword ("ask the app to run `make db-credentials`"), or remove?
4. Rotation interval (for example 30 or 90 days), plus a **rotate now** button?
5. Grace period before the old login is disabled: a fixed time (for example 24 hours) or as soon as nothing uses it?
6. May the agent restart the app's Deployment?
7. Leaked password: revoke at once and accept a short break, or keep an always-running agent for some apps?

### Possible order

- **0.12.0:** two logins per app, versioned credentials.
- **0.13.0:** scheduled rotation with the grace period; the on-demand agent and its manifests in TaskManager,
  RPaaS and Vault Manager.
