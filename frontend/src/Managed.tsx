import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { call, type Me } from './api'

// ---- API shapes -------------------------------------------------------------------------------------------------

export type Status = 'Provisioning' | 'Ready' | 'Failed'

export type Instance = {
  id: string
  name: string
  app: string | null
  env: string | null
  owner: string | null
  database: string
  status: Status
}

export type Entry = {
  app: string
  env: string
  url: string
  sendsTo: string
  database: string
  status: Status | null
  delivery: 'Pending' | 'Delivered' | 'Failed' | null
  deliveryAttempts: number
  deliveryError: string | null
  deliveredAt: string | null
  tokenIssuedAt: string | null
  tokenIssuedBy: string | null
}

export type RegistryView = {
  source: string
  loadedAt: string | null
  checkedAt: string | null
  error: string | null
  fromCopy: boolean
  problems: string[]
  /** The environments this PGaas serves; empty = all. */
  serves: string[]
  entries: Entry[]
}

type Connection = { endpoint: string; externalEndpoint: string | null; database: string; username: string; password: string }

/** One managed database: made by an admin here, or asked for by an app listed in the registry (or both known). */
export type Item = {
  database: string
  app: string | null
  env: string | null
  source: 'registry' | 'admin'
  /** Admin who created it; null for registry databases. */
  createdBy: string | null
  status: Status | null
  instance: Instance | null
  entry: Entry | null
}

// ---- helpers ----------------------------------------------------------------------------------------------------

/** Same rule as the server: "<app>-<env>-<user>-db", with '.' and '_' in the username turned into '-'. */
export const databaseName = (app: string, env: string, user: string) =>
  `${app}-${env}-${user.replace(/[._]/g, '-')}-db`

const APP_PATTERN = '[a-z][a-z0-9]*(-[a-z0-9]+)*'
/** Owner recorded for databases that apps asked for through the registry API. */
const REGISTRY_OWNER = 'host-request'

export const when = (t: string | null) => (t ? new Date(t).toLocaleString() : '—')
const tone = (s: string | null) => (s === 'Ready' || s === 'Delivered' ? 'ok' : s === 'Failed' ? 'bad' : s ? 'warn' : '')

/** Registry entries and instances joined on the database name; registry ones first, then by name. */
function merge(instances: Instance[], entries: Entry[]): Item[] {
  const byDb = new Map(instances.map((i) => [i.database, i]))
  const items: Item[] = entries.map((e) => {
    const instance = byDb.get(e.database) ?? null
    byDb.delete(e.database)
    return { database: e.database, app: e.app, env: e.env, source: 'registry', createdBy: null, status: instance?.status ?? e.status, instance, entry: e }
  })
  for (const i of byDb.values()) {
    const viaApi = !i.owner || i.owner === REGISTRY_OWNER
    items.push({ database: i.database, app: i.app ?? i.name, env: i.env, source: viaApi ? 'registry' : 'admin', createdBy: viaApi ? null : i.owner, status: i.status, instance: i, entry: null })
  }
  return items.sort((a, b) => a.source.localeCompare(b.source) * -1 || a.database.localeCompare(b.database))
}

export function Pill({ value, empty = '—' }: { value: string | null; empty?: string }) {
  if (!value) return <span className="faint">{empty}</span>
  return <span className={`pill ${tone(value)}`}><span className={`dot ${tone(value)}`} />{value}</span>
}

function CopyButton({ text, label = 'copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  return (
    <button className="mini" onClick={() => void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200) })}>
      {done ? 'copied ✓' : label}
    </button>
  )
}

// ---- state shared by the databases table --------------------------------------------------------------------

export type Filter = 'all' | 'registry' | 'admin' | 'attention'
export const FILTERS: [Filter, string][] = [['all', 'All'], ['registry', 'Registry'], ['admin', 'Created by admins'], ['attention', 'Needs attention']]

/** Failed, not delivered, or a registry app without a token: something an admin should look at. */
export const needsAttention = (i: Item) => i.status === 'Failed' || i.entry?.delivery === 'Failed' || (i.entry !== null && !i.entry.tokenIssuedAt)

/**
 * Admins with provisioning on: every database PGaas manages (made by an admin here, or asked for by an app through the
 * registry), the registry it was read from, and one shared runner for the actions. Polls every 3 s while enabled.
 * Shown inside the Databases table, joined on the database name.
 */
export function useManaged(enabled: boolean) {
  const [instances, setInstances] = useState<Instance[] | null>(null)
  const [registry, setRegistry] = useState<RegistryView | null>(null)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)

  const load = useCallback(async () => {
    try {
      const [i, r] = await Promise.all([call<Instance[]>('GET', 'instances'), call<RegistryView>('GET', 'registry')])
      setInstances(i)
      setRegistry(r)
      setLoadError('')
    } catch (e) {
      setLoadError((e as Error).message)
    }
  }, [])
  useEffect(() => {
    if (!enabled) return
    void load()
    const timer = setInterval(load, 3000)
    return () => clearInterval(timer)
  }, [load, enabled])

  /** Runs an action with one shared pending flag and message line, then reloads. */
  const run = useCallback(async (action: () => Promise<unknown>, done?: string) => {
    setPending(true)
    setError('')
    setNotice('')
    try {
      await action()
      if (done) setNotice(done)
      await load()
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setPending(false)
    }
  }, [load])

  const items = useMemo(() => (enabled && instances && registry ? merge(instances, registry.entries) : null), [enabled, instances, registry])
  const byDb = useMemo(() => new Map((items ?? []).map((i) => [i.database, i])), [items])
  return { items, byDb, registry, loadError, error, notice, pending, run, sync: () => void run(() => call('POST', 'registry/sync'), 'Registry read again.') }
}

export type Managed = ReturnType<typeof useManaged>

/** How apps get a database, said once under the table. */
export function RegistryNote() {
  return (
    <p className="note dim">
      Apps get a database by listing themselves in <code>registry/databases.json</code> (by pull request) and calling
      <code> POST /api/v1/databases/&lt;app&gt;/&lt;env&gt;</code> with their token. PGaas creates
      <code> &lt;app&gt;-&lt;env&gt;-host-request-db</code> if needed and POSTs the credentials to the entry's url +
      <code> /pgaas/credentials</code>, never to an address from the request. Failed deliveries are retried with backoff.
    </p>
  )
}

/** Where the registry was read from, when, and anything wrong with it. */
export function RegistrySource({ view, pending, onSync }: { view: RegistryView | null; pending: boolean; onSync: () => void }) {
  if (!view) return null
  return (
    <>
      <div className="registry-line">
        <span className={`dot ${view.error ? 'bad' : 'ok'}`} />
        <span>Registry <code>registry/databases.json</code></span>
        {view.serves.length > 0 && <span className="muted">· entries for <b>{view.serves.join(', ')}</b> only</span>}
        <span className="muted">· {view.fromCopy ? 'saved copy, read' : 'read'} {when(view.loadedAt)}</span>
        <span className="spacer" />
        <button className="mini" disabled={pending} onClick={onSync}>⟳ sync now</button>
      </div>
      {view.error && (
        <div role="alert" className="banner bad">
          Could not read {view.source}: {view.error}
          {view.fromCopy
            ? `. Using the copy saved in PGaas's database, read ${when(view.loadedAt)}; the file is read again at the next poll.`
            : view.loadedAt ? ' (showing the last good copy)' : ''}
        </div>
      )}
      {view.problems.length > 0 && (
        <div className="banner warn">
          Skipped entries (fix them in the file):
          <ul>{view.problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}
    </>
  )
}

export type Run = (action: () => Promise<unknown>, done?: string) => Promise<boolean>

/** "+ New database": app and environment, with the name it will get shown as you type. */
export function CreatePanel({ me, environments, pending, run, onCreated }: {
  me: Me; environments: string[]; pending: boolean; run: Run; onCreated: (database: string) => void
}) {
  const [app, setApp] = useState('')
  const [env, setEnv] = useState(environments[0] ?? 'dev')
  const [key, setKey] = useState('')
  const name = databaseName(app || '<app>', env, me.username)
  const tooLong = app !== '' && new TextEncoder().encode(databaseName(app, env, me.username)).length > 63

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // One key per attempt: a retry after a network error reuses it and gets the same database back.
    const requestKey = key || crypto.randomUUID()
    setKey(requestKey)
    const made: { db?: string } = {}
    const ok = await run(async () => {
      made.db = (await call<Instance>('POST', 'instances', { app, env }, { 'Idempotency-Key': requestKey })).database
    }, `Creating ${databaseName(app, env, me.username)}… it shows Ready in a few seconds.`)
    if (ok && made.db) {
      setApp('')
      setKey('')
      onCreated(made.db)
    }
  }

  return (
    <form className="card create-panel" onSubmit={create}>
      <div className="create-fields">
        <label className="field"><span>App name</span>
          <input value={app} required maxLength={30} pattern={APP_PATTERN} autoComplete="off" spellCheck={false} autoFocus
            title="Lowercase letters and digits, words joined by '-', for example orders or billing-api"
            placeholder="orders" disabled={pending}
            onChange={(e) => { setApp(e.target.value.toLowerCase()); setKey('') }} /></label>
        <label className="field"><span>Environment</span>
          <select value={env} disabled={pending} onChange={(e) => { setEnv(e.target.value); setKey('') }}>
            {environments.map((e) => <option key={e} value={e}>{e}</option>)}
          </select></label>
        <button type="submit" className="primary" disabled={pending || tooLong || !app}>{pending ? 'creating…' : 'Create'}</button>
      </div>
      <p className="muted small create-hint">
        Will be named <b className={app ? 'cyan' : 'faint'}>{name}</b>, owned by a login of the same name. Asking again
        for the same app and environment returns the existing database.
        {tooLong && <span className="bad-text"> Too long: Postgres allows 63 characters, so use a shorter app name.</span>}
      </p>
    </form>
  )
}

/** The open row: connection, registry token and delivery, and the dangerous actions. */
export function ItemDetail({ item, pending, run, onGone }: { item: Item; pending: boolean; run: Run; onGone: () => void }) {
  const { instance, entry } = item
  const [connection, setConnection] = useState<Connection | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'wipe' | 'delete' | null>(null)
  const [typed, setTyped] = useState('')
  const path = entry ? `${encodeURIComponent(entry.app)}/${encodeURIComponent(entry.env)}` : ''
  const ready = instance?.status === 'Ready'

  const reveal = () => run(async () => { if (instance) setConnection(await call<Connection>('GET', `instances/${instance.id}/connection`)) })
  const issue = () => {
    if (!entry) return
    if (entry.tokenIssuedAt && !window.confirm(`Replace the token of ${entry.app}/${entry.env}? The old one stops working at once.`)) return
    void run(async () => { setToken((await call<{ token: string }>('POST', `registry/${path}/token`)).token) })
  }
  const revoke = () => {
    if (!entry || !window.confirm(`Revoke the token of ${entry.app}/${entry.env}? The app can no longer ask for its database.`)) return
    void run(() => call('DELETE', `registry/${path}/token`), `Token of ${entry.app}/${entry.env} revoked.`)
  }
  async function destroy() {
    if (!instance || !confirm || typed.trim() !== instance.database) return
    const q = `?confirm=${encodeURIComponent(instance.database)}`
    const ok = await run(
      () => (confirm === 'wipe' ? call('POST', `instances/${instance.id}/wipe${q}`) : call('DELETE', `instances/${instance.id}${q}`)),
      confirm === 'wipe' ? `${instance.database} wiped: it is empty now.` : `${instance.database} deleted.`)
    if (ok) { setConfirm(null); setTyped(''); setConnection(null); if (confirm === 'delete') onGone() }
  }
  const jdbc = (endpoint: string) => `jdbc:postgresql://${endpoint}/${connection?.database}`

  return (
    <div className="item-detail">
      <div className="detail-cols">
        <section>
          <h4>Connection</h4>
          {!instance ? <p className="muted small">No database yet: the app has not asked for it.</p>
            : !ready ? <p className="muted small">Available once the database is Ready.</p>
            : !connection ? <button disabled={pending} onClick={() => void reveal()}>Show connection details</button>
            : (
              <dl className="kv">
                <dt>endpoint</dt><dd>{connection.endpoint} <span className="faint">in the cluster</span> <CopyButton text={connection.endpoint} /></dd>
                {connection.externalEndpoint && <><dt>from laptop</dt><dd>{connection.externalEndpoint} <span className="faint">needs make db-port-forward</span> <CopyButton text={connection.externalEndpoint} /></dd></>}
                <dt>username</dt><dd>{connection.username} <CopyButton text={connection.username} /></dd>
                <dt>password</dt><dd>
                  <span className="secret">{showPassword ? connection.password : '•'.repeat(16)}</span>
                  <button className="mini" onClick={() => setShowPassword((s) => !s)}>{showPassword ? 'hide' : 'show'}</button>
                  <CopyButton text={connection.password} />
                </dd>
                <dt>JDBC URL</dt><dd className="ellipsis-cell">{jdbc(connection.endpoint)} <CopyButton text={jdbc(connection.endpoint)} /></dd>
                <dt />
                <dd><button className="mini" onClick={() => { setConnection(null); setShowPassword(false) }}>hide credentials</button></dd>
              </dl>
            )}
        </section>

        {entry && (
          <section>
            <h4>Registry</h4>
            <dl className="kv">
              <dt>credentials go to</dt><dd className="wrap">{entry.sendsTo}</dd>
              <dt>token</dt><dd>{entry.tokenIssuedAt
                ? <>issued {when(entry.tokenIssuedAt)} <span className="faint">by {entry.tokenIssuedBy}</span></>
                : <span className="warn-text">none: the app can't ask for its database yet</span>}</dd>
              <dt>delivery</dt><dd>
                <Pill value={entry.delivery} />
                {entry.delivery === 'Delivered' && <span className="faint"> {when(entry.deliveredAt)}</span>}
                {entry.deliveryError && entry.delivery !== 'Delivered' && <div className="bad-text wrap small">{entry.deliveryAttempts}× · {entry.deliveryError}</div>}
              </dd>
            </dl>
            <div className="detail-actions">
              <button disabled={pending} onClick={issue}>{entry.tokenIssuedAt ? 'New token' : 'Issue token'}</button>
              {entry.tokenIssuedAt && <button disabled={pending} className="danger" onClick={revoke}>Revoke token</button>}
              {entry.status && <button disabled={pending} onClick={() => void run(() => call('POST', `registry/${path}/resend`), `Sending the credentials to ${entry.sendsTo} again.`)}>Resend credentials</button>}
            </div>
            {token && (
              <div className="token-box">
                <div className="warn-text small">Shown only once. Give it to the app's team, for example as a Kubernetes Secret; the app sends it as <code>Authorization: Bearer &lt;token&gt;</code>.</div>
                <pre className="cyan token">{token}</pre>
                <div className="detail-actions"><CopyButton text={token} label="copy token" /><button className="mini" onClick={() => setToken(null)}>done, hide it</button></div>
              </div>
            )}
          </section>
        )}
      </div>

      {instance && instance.status !== 'Provisioning' && (
        <section className="danger-zone">
          <h4>Danger zone</h4>
          {!confirm ? (
            <div className="detail-actions">
              {ready && <button disabled={pending} className="danger" onClick={() => setConfirm('wipe')}>Wipe data…</button>}
              <button disabled={pending} className="danger" onClick={() => setConfirm('delete')}>Delete database…</button>
              <span className="muted small">Wipe drops every table but keeps the database and login; delete drops all of it. Anyone connected is disconnected.</span>
            </div>
          ) : (
            <form className="confirm-row" onSubmit={(e) => { e.preventDefault(); void destroy() }}>
              <span>Type <b>{instance.database}</b> to {confirm}:</span>
              <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} autoComplete="off" />
              <button type="submit" className="danger solid" disabled={pending || typed.trim() !== instance.database}>{confirm === 'wipe' ? 'Wipe it' : 'Delete it'}</button>
              <button type="button" onClick={() => { setConfirm(null); setTyped('') }}>Cancel</button>
            </form>
          )}
        </section>
      )}
    </div>
  )
}
