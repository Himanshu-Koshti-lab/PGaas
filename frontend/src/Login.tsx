import { useEffect, useRef, useState, type FormEvent } from 'react'
import { auth, type DevAccount, type Me } from './api'
import { ThemeSwitch } from './theme'

/** The only page shown until someone signs in. */
export function Login({ onLogin, notice }: { onLogin: (me: Me) => void; notice?: string }) {
  const [username, setUsername] = useState('')
  // The password is read from the field only at submit, never kept in React state, and cleared right away.
  const passwordRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [devAccounts, setDevAccounts] = useState<DevAccount[]>([])

  useEffect(() => {
    auth.devAccounts().then(setDevAccounts)
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const field = passwordRef.current
    const secret = field?.value ?? ''
    if (field) field.value = ''
    await signIn(username.trim(), secret)
  }

  async function signIn(name: string, secret: string) {
    setPending(true)
    setError('')
    try {
      onLogin(await auth.login(name, secret))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="login-screen">
      <ThemeSwitch className="login-theme" />
      <form className="login-card card" onSubmit={submit} aria-labelledby="login-title">
        <div className="login-brand">
          <img src="/favicon.svg" alt="" width={40} height={40} />
          <div>
            <h1 id="login-title" className="login-title">PGaas</h1>
            <div className="muted small">Postgres as a Service: servers, databases and apps</div>
          </div>
        </div>
        {notice && !error && <div className="banner warn">{notice}</div>}
        {error && <div role="alert" className="banner bad">{error}</div>}
        <label className="field">
          <span>Username</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username"
            autoCapitalize="none" spellCheck={false} required autoFocus disabled={pending} />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" ref={passwordRef} autoComplete="current-password" required disabled={pending} />
        </label>
        <button className="primary" type="submit" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}</button>
        <p className="muted small login-note">Ask a PGaas admin for an account. Five wrong passwords lock it for 15 minutes.</p>
        {devAccounts.length > 0 && (
          <div className="dev-login">
            <div className="dev-login-head">
              <span className="tag dev">dev</span>
              <span className="muted small">Quick login · PGAAS_DEV_QUICK_LOGIN is on</span>
            </div>
            {devAccounts.map((a) => (
              <button type="button" className="dev-account" key={a.username} disabled={pending} onClick={() => {
                setUsername(a.username)
                void signIn(a.username, a.password)
              }}>
                <span className="avatar small">{a.username.slice(0, 1).toUpperCase()}</span>
                <span className="dev-cred">
                  <span><b>{a.username}</b><span className={`tag${a.role === 'admin' ? ' admin' : ''}`}>{a.role}</span></span>
                  <code className="dev-login-pass">{a.password}</code>
                </span>
                <span className="dev-go">→</span>
              </button>
            ))}
            <p className="muted small login-note">Development only: never turn this on where others can reach PGaas.</p>
          </div>
        )}
      </form>
    </div>
  )
}
