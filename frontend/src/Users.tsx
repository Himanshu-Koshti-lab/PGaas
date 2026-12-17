import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { auth, users, type Me, type Role, type User } from './api'

/** Admins: add logins, change roles, reset passwords, remove logins. */
export function Users({ me }: { me: Me }) {
  const [rows, setRows] = useState<User[] | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [username, setUsername] = useState('')
  const passwordRef = useRef<HTMLInputElement>(null)
  const [role, setRole] = useState<Role>('viewer')
  const [pending, setPending] = useState(false)

  const load = useCallback(() => users.list().then(setRows).catch((e: Error) => setError(e.message)), [])
  useEffect(() => { void load() }, [load])

  async function run(action: () => Promise<void>, done: string) {
    setPending(true)
    setError('')
    setNotice('')
    try {
      await action()
      setNotice(done)
      await load()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setPending(false)
    }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = username.trim()
    const field = passwordRef.current
    const password = field?.value ?? ''
    if (field) field.value = ''
    void run(async () => {
      await users.create(name, password, role)
      setUsername('')
    }, `Added ${name}.`)
  }

  function reset(name: string) {
    const next = window.prompt(`New password for ${name} (at least 12 characters). They will be signed out everywhere.`)
    if (next) void run(() => users.setPassword(name, next), `Password of ${name} changed; ${name} was signed out.`)
  }

  function remove(name: string) {
    if (window.confirm(`Delete the login ${name}?`)) void run(() => users.remove(name), `Deleted ${name}.`)
  }

  return (
    <section className="tab-body users">
      <h3>Logins</h3>
      {!rows ? <p className="dim">loading…</p> : (
        <div className="grid-wrap">
          <table className="grid">
            <thead><tr><th>username</th><th>role</th><th>status</th><th>created</th><th></th></tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.username}>
                  <td className="cyan">{u.username}{u.username === me.username && <span className="dim"> (you)</span>}
                    {u.heimdall && <span className="tag" title="Signs in with Heimdall: no password here, role from the Heimdall lists">Heimdall</span>}</td>
                  <td>
                    <select value={u.role} disabled={pending || u.heimdall}
                      title={u.heimdall ? "Set by the server's Heimdall admin and viewer lists" : undefined} aria-label={`Role of ${u.username}`}
                      onChange={(e) => void run(() => users.setRole(u.username, e.target.value as Role),
                        `${u.username} is now ${e.target.value}.`)}>
                      <option value="viewer">viewer</option>
                      <option value="admin">admin</option>
                    </select>
                  </td>
                  <td>{u.locked ? <span className="red">locked</span> : <span className="green">active</span>}</td>
                  <td className="dim">{new Date(u.createdAt).toLocaleString()}</td>
                  <td className="row-actions">
                    {!u.heimdall && <button disabled={pending} onClick={() => reset(u.username)}>reset password</button>}
                    {u.username !== me.username &&
                      <button disabled={pending} className="danger" onClick={() => remove(u.username)}>delete</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3>Add a login</h3>
      <form className="form-row" onSubmit={add}>
        <label><span className="dim">username</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} required pattern="[a-z][a-z0-9._\-]{2,31}"
            title="3-32 characters: lowercase letters, digits, '.', '_' or '-', starting with a letter"
            autoComplete="off" spellCheck={false} disabled={pending} /></label>
        <label><span className="dim">password</span>
          <input type="password" ref={passwordRef} required minLength={12}
            autoComplete="new-password" disabled={pending} /></label>
        <label><span className="dim">role</span>
          <select value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={pending}>
            <option value="viewer">viewer: dashboards only</option>
            <option value="admin">admin: also users and managed databases</option>
          </select></label>
        <button type="submit" disabled={pending}>add</button>
      </form>

      {error && <p role="alert" className="red">{error}</p>}
      {notice && <p role="status" className="green">{notice}</p>}
    </section>
  )
}

/** Change your own password. Other devices are signed out. */
export function Account({ me }: { me: Me }) {
  // Read from the fields only at submit and cleared right away; never kept in React state.
  const currentRef = useRef<HTMLInputElement>(null)
  const nextRef = useRef<HTMLInputElement>(null)
  const repeatRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    const fields = [currentRef.current, nextRef.current, repeatRef.current]
    const [current, next, repeat] = fields.map((f) => f?.value ?? '')
    fields.forEach((f) => { if (f) f.value = '' })
    if (next !== repeat) { setError('The new passwords do not match'); return }
    setPending(true)
    try {
      await auth.changePassword(current, next)
      setNotice('Password changed. Your other devices were signed out.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setPending(false)
    }
  }

  if (me.provider === 'heimdall')
    return (
      <section className="tab-body users">
        <p className="note dim">Signed in as <b className="cyan">{me.username}</b> ({me.role}) with Heimdall.</p>
        <p className="dim">There is no PGaas password for this login: change your password at Heimdall. Your role comes from
          the Heimdall lists on the PGaas server.</p>
      </section>
    )

  return (
    <section className="tab-body users">
      <p className="note dim">Signed in as <b className="cyan">{me.username}</b> ({me.role}). Changing your password signs out your other devices.</p>
      <h3>Change password</h3>
      <form className="form-col" onSubmit={submit}>
        <label><span className="dim">current password</span>
          <input type="password" ref={currentRef} required
            autoComplete="current-password" disabled={pending} /></label>
        <label><span className="dim">new password</span>
          <input type="password" ref={nextRef} required minLength={12}
            autoComplete="new-password" disabled={pending} /></label>
        <label><span className="dim">new password again</span>
          <input type="password" ref={repeatRef} required minLength={12}
            autoComplete="new-password" disabled={pending} /></label>
        <button type="submit" disabled={pending}>change password</button>
      </form>
      {error && <p role="alert" className="red">{error}</p>}
      {notice && <p role="status" className="green">{notice}</p>}
    </section>
  )
}
