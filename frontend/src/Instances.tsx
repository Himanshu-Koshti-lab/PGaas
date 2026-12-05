import { useEffect, useState, type FormEvent } from 'react'
import { call, type Me } from './api'

type Instance = {
  id: string
  name: string
  app: string | null
  env: string | null
  owner: string | null
  database: string
  status: 'Provisioning' | 'Ready' | 'Failed'
}
type Connection = { endpoint: string; externalEndpoint: string | null; database: string; username: string; password: string }

// The signed-in admin's session authorizes these calls; API clients use the operator bearer token instead.
const request = <T,>(path = '', method = 'GET', body?: unknown, headers?: Record<string, string>) =>
  call<T>(method, 'instances' + path, body, headers)

/** Same rule as the server: "<app>-<env>-<user>-db", with '.' and '_' in the username turned into '-'. */
export const databaseName = (app: string, env: string, user: string) =>
  `${app}-${env}-${user.replace(/[._]/g, '-')}-db`

const APP_PATTERN = '[a-z][a-z0-9]*(-[a-z0-9]+)*'

export function Instances({ me, environments, onClose }: { me: Me; environments: string[]; onClose: () => void }) {
  const [app, setApp] = useState('')
  const [env, setEnv] = useState(environments[0] ?? 'dev')
  const [key, setKey] = useState('')
  const [instances, setInstances] = useState<Instance[] | null>(null)
  const [connection, setConnection] = useState<Connection>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)
  const preview = databaseName(app || '<app>', env, me.username)
  const tooLong = app !== '' && new TextEncoder().encode(databaseName(app, env, me.username)).length > 63

  useEffect(() => {
    let alive = true
    async function refresh() {
      try {
        const rows = await request<Instance[]>()
        if (alive) setInstances(rows)
      } catch (err) {
        if (alive) setError((err as Error).message)
      }
    }
    void refresh()
    const timer = setInterval(refresh, 3000)
    return () => { alive = false; clearInterval(timer) }
  }, [])

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // One key per attempt: a retry after a network error reuses it and gets the same database back.
    const requestKey = key || crypto.randomUUID()
    setKey(requestKey)
    setPending(true)
    setError('')
    setNotice('')
    try {
      const instance = await request<Instance>('', 'POST', { app, env }, { 'Idempotency-Key': requestKey })
      setInstances((current) => [instance, ...(current ?? []).filter((row) => row.id !== instance.id)])
      setNotice(instance.status === 'Ready'
        ? `${instance.database} already exists; it is yours.`
        : `Creating ${instance.database}…`)
      setApp('')
      setKey('')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setPending(false)
    }
  }

  /** Wipe or delete, after the admin types the database name. */
  async function destroy(i: Instance, action: 'wipe' | 'delete') {
    const what = action === 'wipe'
      ? `WIPE ${i.database}: every table and all data in it are dropped. The database, login and password stay. Anyone connected is disconnected.`
      : `DELETE ${i.database}: the database, its data and its login are dropped for good. Anyone connected is disconnected.`
    const typed = window.prompt(`${what}\n\nType the database name to confirm:`)
    if (typed === null) return
    if (typed.trim() !== i.database) { setError('The name did not match; nothing was changed.'); return }
    setPending(true)
    setError('')
    setNotice('')
    try {
      const q = `?confirm=${encodeURIComponent(i.database)}`
      if (action === 'wipe') await request<void>(`/${i.id}/wipe${q}`, 'POST')
      else await request<void>(`/${i.id}${q}`, 'DELETE')
      if (action === 'delete') {
        setInstances((current) => (current ?? []).filter((row) => row.id !== i.id))
        if (connection?.database === i.database) setConnection(undefined)
      }
      setNotice(action === 'wipe' ? `${i.database} wiped: it is empty now.` : `${i.database} deleted.`)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setPending(false)
    }
  }

  async function reveal(id: string) {
    setConnection(undefined)
    setError('')
    try {
      setConnection(await request<Connection>('/' + id + '/connection'))
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const jdbc = (endpoint: string) => connection && `jdbc:postgresql://${endpoint}/${connection.database}`

  return (
    <section className="tab-body users instances">
      <div className="toolbar">
        <button onClick={onClose}>← dashboard</button>
        <span className="toolbar-title">Managed databases</span>
        <span className="dim">admins create databases here; apps will get theirs from the registry</span>
      </div>

      <h3>Create a database</h3>
      <form className="form-row" onSubmit={create}>
        <label><span className="dim">app name</span>
          <input value={app} required maxLength={30} pattern={APP_PATTERN} autoComplete="off" spellCheck={false}
            title="Lowercase letters and digits, words joined by '-', for example orders or billing-api"
            placeholder="orders" disabled={pending}
            onChange={(e) => { setApp(e.target.value.toLowerCase()); setKey('') }} /></label>
        <label><span className="dim">environment</span>
          <select value={env} disabled={pending} onChange={(e) => { setEnv(e.target.value); setKey('') }}>
            {environments.map((e) => <option key={e} value={e}>{e}</option>)}
          </select></label>
        <button type="submit" disabled={pending || tooLong}>{pending ? 'creating…' : 'create database'}</button>
      </form>
      <p className="note">
        <span className="dim">database name </span>
        <b className={app ? 'cyan' : 'dim'}>{preview}</b>
        <span className="dim"> = &lt;app&gt;-&lt;env&gt;-&lt;your login&gt;-db. The owner login has the same name. Asking again for the same app and environment returns the existing database.</span>
        {tooLong && <span className="red"> Too long: Postgres allows 63 characters, so use a shorter app name.</span>}
      </p>

      <h3>All databases</h3>
      {!instances ? <p className="dim">loading<span className="cursor" /></p> : instances.length === 0 ? (
        <p className="dim">None yet.</p>
      ) : (
        <div className="grid-wrap">
          <table className="grid">
            <thead><tr><th>database</th><th>app</th><th>env</th><th>created by</th><th>status</th><th></th></tr></thead>
            <tbody>
              {instances.map((i) => (
                <tr key={i.id}>
                  <td className="cyan">{i.database}</td>
                  <td>{i.app ?? <span className="dim">{i.name}</span>}</td>
                  <td>{i.env ?? <span className="dim">—</span>}</td>
                  <td>{i.owner ?? <span className="dim">api</span>}</td>
                  <td className={i.status === 'Ready' ? 'green' : i.status === 'Failed' ? 'red' : 'yellow'}>{i.status}</td>
                  <td className="row-actions">
                    {i.status === 'Ready' && <button disabled={pending} onClick={() => void reveal(i.id)}>connection details</button>}
                    {i.status === 'Ready' && <button disabled={pending} className="danger" onClick={() => void destroy(i, 'wipe')}>wipe</button>}
                    {i.status !== 'Provisioning' && <button disabled={pending} className="danger" onClick={() => void destroy(i, 'delete')}>delete</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {error && <p role="alert" className="red">{error}</p>}
      {notice && <p role="status" className="green">{notice}</p>}

      {connection && <>
        <h3>Connection: {connection.database}</h3>
        <div className="grid-wrap">
          <table className="grid">
            <tbody>
              <tr><th>endpoint</th><td>{connection.endpoint} <span className="dim">(apps in the cluster)</span></td></tr>
              {connection.externalEndpoint &&
                <tr><th>from your laptop</th><td>{connection.externalEndpoint} <span className="dim">(needs <code>make db-port-forward</code> running)</span></td></tr>}
              <tr><th>database</th><td>{connection.database}</td></tr>
              <tr><th>username</th><td>{connection.username}</td></tr>
              <tr><th>password</th><td>{connection.password}</td></tr>
              <tr><th>JDBC URL</th><td>{jdbc(connection.endpoint)}</td></tr>
              {connection.externalEndpoint &&
                <tr><th>JDBC URL (laptop)</th><td>{jdbc(connection.externalEndpoint)}</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="toolbar" style={{ marginTop: 8 }}>
          <button onClick={() => setConnection(undefined)}>hide credentials</button>
        </div>
      </>}
    </section>
  )
}
