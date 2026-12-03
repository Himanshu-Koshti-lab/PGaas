import { useEffect, useState, type FormEvent } from 'react'

type Instance = { id: string; name: string; status: 'Provisioning' | 'Ready' | 'Failed' }
type Connection = { endpoint: string; database: string; username: string; password: string }

async function request<T>(token: string, path = '', options?: RequestInit): Promise<T> {
  const response = await fetch('/api/instances' + path, {
    ...options,
    cache: 'no-store',
    headers: { ...options?.headers, Authorization: 'Bearer ' + token },
  })
  if (!response.ok) {
    if (response.status === 401) throw new Error('Invalid provisioning token')
    if (response.status === 404) throw new Error('Provisioning is unavailable')
    throw new Error('Request failed (' + response.status + ')')
  }
  return response.json()
}

export function Instances({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState('')
  const [activeToken, setActiveToken] = useState('')
  const [name, setName] = useState('')
  const [key, setKey] = useState('')
  const [instances, setInstances] = useState<Instance[]>([])
  const [connection, setConnection] = useState<Connection>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (!activeToken) return
    let alive = true
    async function refresh() {
      try {
        const rows = await request<Instance[]>(activeToken)
        if (alive) setInstances(rows)
      } catch (err) {
        if (alive) setError((err as Error).message)
      }
    }
    void refresh()
    const timer = setInterval(refresh, 3000)
    return () => { alive = false; clearInterval(timer) }
  }, [activeToken])

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const requestKey = key || crypto.randomUUID()
    setKey(requestKey)
    setPending(true)
    setError('')
    try {
      const instance = await request<Instance>(activeToken, '', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestKey },
        body: JSON.stringify({ name }),
      })
      setInstances((current) => [instance, ...current.filter((row) => row.id !== instance.id)])
      setName('')
      setKey('')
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
      setConnection(await request<Connection>(activeToken, '/' + id + '/connection'))
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <section className="instances">
      <button onClick={onClose}>← dashboard</button>
      <h2>Managed databases</h2>
      <form onSubmit={(event) => {
        event.preventDefault()
        setError('')
        setInstances([])
        setConnection(undefined)
        setActiveToken(token)
      }}>
        <label>Provisioning token <input type="password" value={token} required onChange={(event) => setToken(event.target.value)} /></label>
        <button disabled={pending || token === activeToken}>Connect</button>
      </form>
      {activeToken && <>
        <form onSubmit={create}>
          <label>Instance name <input value={name} required maxLength={63} pattern="[a-z][a-z0-9\-]{0,62}"
            disabled={pending} onChange={(event) => { setName(event.target.value); setKey('') }} /></label>
          <button disabled={pending}>{pending ? 'Submitting…' : 'Create database'}</button>
        </form>
        <ul>
          {instances.map((instance) => <li key={instance.id}>
            <b>{instance.name}</b> · {instance.status}{' '}
            {instance.status === 'Ready' && <button onClick={() => void reveal(instance.id)}>Connection details</button>}
          </li>)}
        </ul>
      </>}
      {error && <p role="alert" className="red">{error}</p>}
      {connection && <div>
        <button onClick={() => setConnection(undefined)}>Hide credentials</button>
        <dl>
          <dt>Endpoint</dt><dd>{connection.endpoint}</dd>
          <dt>Database</dt><dd>{connection.database}</dd>
          <dt>Username</dt><dd>{connection.username}</dd>
          <dt>Password</dt><dd>{connection.password}</dd>
        </dl>
      </div>}
    </section>
  )
}
