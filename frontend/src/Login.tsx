import { useState, type FormEvent } from 'react'
import { auth, type Me } from './api'
import { BANNER } from './Dashboard'

/** The only page shown until someone signs in. */
export function Login({ onLogin, notice }: { onLogin: (me: Me) => void; notice?: string }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setError('')
    try {
      onLogin(await auth.login(username.trim(), password))
    } catch (err) {
      setError((err as Error).message)
      setPassword('')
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
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password" required disabled={pending} />
        </label>
        <button type="submit" disabled={pending}>{pending ? 'signing in…' : 'sign in ▸'}</button>
        {error && <p role="alert" className="red login-note">{error}</p>}
        <p className="dim login-note">Ask a PGaas admin for an account. Five wrong passwords lock it for 15 minutes.</p>
      </form>
    </div>
  )
}
