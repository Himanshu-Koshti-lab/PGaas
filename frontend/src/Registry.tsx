import { useCallback, useEffect, useState } from 'react'
import { call } from './api'

type Entry = {
  app: string
  env: string
  url: string
  sendsTo: string
  database: string
  status: 'Provisioning' | 'Ready' | 'Failed' | null
  delivery: 'Pending' | 'Delivered' | 'Failed' | null
  deliveryAttempts: number
  deliveryError: string | null
  deliveredAt: string | null
  tokenIssuedAt: string | null
  tokenIssuedBy: string | null
}

type View = {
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

const when = (t: string | null) => (t ? new Date(t).toLocaleString() : '—')
const tone = (s: string | null) => (s === 'Ready' || s === 'Delivered' ? 'green' : s === 'Failed' ? 'red' : s ? 'yellow' : 'dim')

/** Admins: the apps in registry/databases.json, their tokens, databases and credential deliveries. */
export function Registry() {
  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [issued, setIssued] = useState<{ key: string; token: string } | null>(null)
  const [pending, setPending] = useState(false)

  const load = useCallback(() => call<View>('GET', 'registry').then(setView).catch((e: Error) => setError(e.message)), [])
  useEffect(() => {
    void load()
    const timer = setInterval(load, 3000)
    return () => clearInterval(timer)
  }, [load])

  async function run(action: () => Promise<void>, done?: string) {
    setPending(true)
    setError('')
    setNotice('')
    try {
      await action()
      if (done) setNotice(done)
      await load()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setPending(false)
    }
  }

  const path = (e: Entry) => `${encodeURIComponent(e.app)}/${encodeURIComponent(e.env)}`

  function issue(e: Entry) {
    if (e.tokenIssuedAt && !window.confirm(`Replace the token of ${e.app}/${e.env}? The old one stops working at once.`)) return
    void run(async () => {
      const { token } = await call<{ token: string }>('POST', `registry/${path(e)}/token`)
      setIssued({ key: `${e.app}/${e.env}`, token })
    })
  }

  function revoke(e: Entry) {
    if (!window.confirm(`Revoke the token of ${e.app}/${e.env}? The app can no longer ask for its database.`)) return
    void run(() => call('DELETE', `registry/${path(e)}/token`), `Token of ${e.app}/${e.env} revoked.`)
  }

  return (
    <section className="tab-body users registry">
      <div className="toolbar">
        <span className="dim">
          Read from <code>registry/databases.json</code>
          {view && view.serves.length > 0 && <> · entries for <b>{view.serves.join(', ')}</b> only</>}
        </span>
        <span className="right dim">{view?.fromCopy ? 'saved copy, read' : 'read'} {when(view?.loadedAt ?? null)}</span>
        <button disabled={pending} onClick={() => void run(() => call('POST', 'registry/sync'), 'Registry read again.')}>⟳ sync now</button>
      </div>

      {view?.error && (
        <p role="alert" className="red">
          Could not read {view.source}: {view.error}
          {view.fromCopy
            ? `. Using the copy saved in PGaas's database, read ${when(view.loadedAt)}; the file is read again at the next poll.`
            : view.loadedAt ? ' (showing the last good copy)' : ''}
        </p>
      )}
      {view && view.problems.length > 0 && (
        <div className="note yellow">
          Skipped entries (fix them in the file):
          <ul>{view.problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}

      {issued && (
        <div className="detail token-box">
          <h3>Token for {issued.key}: shown only once</h3>
          <p className="note">Give it to the app's team, for example as a Kubernetes Secret. The app sends it as
            <code> Authorization: Bearer &lt;token&gt;</code>, and checks the signature on the credentials it receives with the
            SHA-256 of this token.</p>
          <pre className="cyan token">{issued.token}</pre>
          <div className="toolbar">
            <button onClick={() => void navigator.clipboard.writeText(issued.token).then(() => setNotice('Token copied.'))}>copy</button>
            <button onClick={() => setIssued(null)}>done, hide it</button>
          </div>
        </div>
      )}

      <h3>Entries</h3>
      {!view ? <p className="dim">loading<span className="cursor" /></p> : view.entries.length === 0 ? (
        <p className="dim">No apps yet. Teams add an entry to registry/databases.json by pull request.</p>
      ) : (
        <div className="grid-wrap">
          <table className="grid">
            <thead><tr><th>app</th><th>env</th><th>name</th><th>credentials go to</th><th>token</th><th>database</th><th>delivery</th><th></th></tr></thead>
            <tbody>
              {view.entries.map((e) => (
                <tr key={`${e.app}/${e.env}`}>
                  <td className="cyan">{e.app}</td>
                  <td>{e.env}</td>
                  <td>{e.database}</td>
                  <td className="dim wrap">{e.sendsTo}</td>
                  <td>{e.tokenIssuedAt
                    ? <span className="green" title={`issued ${when(e.tokenIssuedAt)} by ${e.tokenIssuedBy}`}>issued</span>
                    : <span className="yellow">none</span>}</td>
                  <td className={tone(e.status)}>{e.status ?? 'not asked yet'}</td>
                  <td className={tone(e.delivery)} title={e.deliveryError ?? ''}>
                    {e.delivery ?? '—'}
                    {e.delivery === 'Delivered' && <span className="dim" title={when(e.deliveredAt)}> ✓</span>}
                    {e.deliveryError && e.delivery !== 'Delivered' && <div className="dim wrap">{e.deliveryAttempts}× · {e.deliveryError}</div>}
                  </td>
                  <td className="row-actions">
                    <button disabled={pending} onClick={() => issue(e)}>{e.tokenIssuedAt ? 'new token' : 'issue token'}</button>
                    {e.tokenIssuedAt && <button disabled={pending} className="danger" onClick={() => revoke(e)}>revoke</button>}
                    {e.status && <button disabled={pending} onClick={() => void run(() => call('POST', `registry/${path(e)}/resend`), `Sending the credentials to ${e.sendsTo} again.`)}>resend</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {error && <p role="alert" className="red">{error}</p>}
      {notice && <p role="status" className="green">{notice}</p>}

      <p className="note dim">
        The app calls <code>POST /api/v1/databases/&lt;app&gt;/&lt;env&gt;</code> with its token. PGaas creates
        <code> &lt;app&gt;-&lt;env&gt;-host-request-db</code> if needed and POSTs the credentials to the entry's url +
        <code> /pgaas/credentials</code>, never to an address from the request. Failed deliveries are retried with backoff.
      </p>
    </section>
  )
}
