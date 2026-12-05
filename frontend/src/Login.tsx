import { useEffect, useRef, useState, type FormEvent } from 'react'
import { auth, type DevAccount, type Me } from './api'
import { BANNER } from './Dashboard'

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
    <div className="login">
      <form className="login-box" onSubmit={submit} aria-labelledby="login-title">
        <pre className="green" aria-hidden="true">{BANNER}</pre>
        <h1 id="login-title" className="login-title"><span className="dim">$</span> login</h1>
        {notice && !error && <p className="yellow login-note">{notice}</p>}
        <label>
          <span className="dim">username</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username"
            autoCapitalize="none" spellCheck={false} required autoFocus disabled={pending} />
        </label>
        <label>
          <span className="dim">password</span>
          <input type="password" ref={passwordRef}
            autoComplete="current-password" required disabled={pending} />
        </label>
        <button type="submit" disabled={pending}>{pending ? 'signing in…' : 'sign in ▸'}</button>
        {error && <p role="alert" className="red login-note">{error}</p>}
        <p className="dim login-note">Ask a PGaas admin for an account. Five wrong passwords lock it for 15 minutes.</p>
        {devAccounts.length > 0 && (
          <div className="dev-login">
            <div className="yellow dev-login-head">DEV quick login · PGAAS_DEV_QUICK_LOGIN is on</div>
            {devAccounts.map((a) => (
              <button type="button" key={a.username} disabled={pending} onClick={() => {
                setUsername(a.username)
                void signIn(a.username, a.password)
              }}>
                <span className="dev-login-user">{a.username}</span>
                <span className="dim">{a.role}</span>
                <code className="dev-login-pass">{a.password}</code>
              </button>
            ))}
            <p className="dim login-note">Tap to sign in. Development only: never turn this on where others can reach PGaas.</p>
          </div>
        )}
      </form>
    </div>
  )
}
