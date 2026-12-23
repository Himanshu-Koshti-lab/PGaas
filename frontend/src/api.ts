export type Row = Record<string, unknown>

export interface Server {
  database: string
  version: string
  version_full: string
  host: string
  port: number
  user: string
  in_recovery: boolean
  started_at: string
  uptime: string
  size: string
  encoding: string
  timezone: string
  max_connections: number
  connections: number
  session_read_only: string
}

export interface Pool {
  name: string
  type: string
  jdbcUrl: string
  username: string
  readOnly: boolean
  maximumPoolSize: number
  minimumIdle: number
  connectionTimeoutMs: number
  idleTimeoutMs: number
  maxLifetimeMs: number
  active: number
  idle: number
  total: number
  waiting: number
}

export interface Status {
  server: Server
  pool: Pool
}

type Params = Record<string, string | number | undefined>

/** Fired when the API says the session is gone; the app then shows the login page. */
export const SIGNED_OUT = 'pgaas:signed-out'

/** The double-submit CSRF token: the server sets the XSRF-TOKEN cookie, every change echoes it back. */
async function csrfToken(): Promise<string> {
  const read = () => document.cookie.split('; ').find((c) => c.startsWith('XSRF-TOKEN='))?.slice('XSRF-TOKEN='.length)
  let token = read()
  if (!token) {
    await fetch('/api/auth/csrf', { cache: 'no-store' })
    token = read()
  }
  return decodeURIComponent(token ?? '')
}

/**
 * Fetches a fresh single-use nonce and PGaas's RSA public key from /api/auth/challenge and returns an encrypter
 * for `nonce + "\n" + password` (RSA-OAEP, SHA-256). Requests then carry only ciphertext, which only PGaas can
 * decrypt and which can't be replayed. Passwords never leave the browser in plain text.
 */
async function challenge(): Promise<(password: string) => Promise<string>> {
  if (!window.crypto?.subtle) {
    throw new Error('Secure sign-in needs HTTPS (or localhost): the browser disables Web Crypto on plain HTTP.')
  }
  const { publicKey, nonce } = await call<{ publicKey: string; nonce: string }>('GET', 'auth/challenge')
  const key = await crypto.subtle.importKey(
    'spki',
    Uint8Array.from(atob(publicKey), (c) => c.charCodeAt(0)),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt'],
  )
  return async (password: string) => {
    const cipher = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, key, new TextEncoder().encode(`${nonce}\n${password}`))
    // Base64 only makes the ciphertext fit in JSON; it hides nothing by itself.
    let bin = ''
    for (const b of new Uint8Array(cipher)) bin += String.fromCharCode(b)
    return btoa(bin)
  }
}

/** Calls the API. Changes (POST/PUT/DELETE) carry the CSRF header; a 401 signs the UI out. */
export async function call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const init: RequestInit = { method, cache: 'no-store', headers: { ...headers } }
  if (method !== 'GET') (init.headers as Record<string, string>)['X-XSRF-TOKEN'] = await csrfToken()
  if (body !== undefined) {
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const res = await fetch(`/api/${path}`, init)
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}))
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('auth/')) window.dispatchEvent(new Event(SIGNED_OUT))
    const detail = data?.detail ? `: ${data.detail}` : ''
    throw new Error(`${data?.error ?? `HTTP ${res.status}`}${detail}`)
  }
  return data as T
}

async function get<T>(path: string, params: Params = {}): Promise<T> {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v))
  return call<T>('GET', `${path}${q.size ? `?${q}` : ''}`)
}

export type Role = 'viewer' | 'admin'

export interface Me {
  username: string
  role: Role
  /** How this login signs in: a password, or "Sign in with Heimdall" (no password to change here). */
  provider: 'password' | 'heimdall'
}

export interface User {
  username: string
  role: Role
  createdAt: string
  locked: boolean
  /** Signs in with Heimdall: no password, and the role comes from the server's Heimdall lists. */
  heimdall: boolean
}

/** Starts "Sign in with Heimdall" (a full-page redirect, handled by the server). */
export const HEIMDALL_SIGN_IN_URL = '/oauth2/authorization/heimdall'

export const auth = {
  me: () => call<Me>('GET', 'auth/me'),
  /** What the login page offers besides passwords. */
  options: () => call<{ heimdall: boolean }>('GET', 'auth/options').catch(() => ({ heimdall: false })),
  login: async (username: string, password: string) => {
    const encrypt = await challenge()
    return call<Me>('POST', 'auth/login', { username, credential: await encrypt(password) })
  },
  logout: () => call<void>('POST', 'auth/logout'),
  /** Both passwords are encrypted under the same single-use nonce; the request holds only ciphertext. */
  changePassword: async (current: string, next: string) => {
    const encrypt = await challenge()
    return call<void>('POST', 'auth/password', { current: await encrypt(current), next: await encrypt(next) })
  },
}

export const users = {
  list: () => call<User[]>('GET', 'users'),
  create: async (username: string, password: string, role: Role) => {
    const encrypt = await challenge()
    return call<void>('POST', 'users', { username, credential: await encrypt(password), role })
  },
  setRole: (username: string, role: Role) => call<void>('PUT', `users/${encodeURIComponent(username)}/role`, { role }),
  setPassword: async (username: string, password: string) => {
    const encrypt = await challenge()
    return call<void>('PUT', `users/${encodeURIComponent(username)}/password`, { credential: await encrypt(password) })
  },
  remove: (username: string) => call<void>('DELETE', `users/${encodeURIComponent(username)}`),
}

/** Which server and database a call reads; undefined parts mean the configured defaults. */
export interface Scope {
  server?: string
  db?: string
}

export interface ServerSummary {
  id: string
  address: string
  /** The server's configured database. */
  database: string
  /** The server behind PGaas's own datasource. */
  primary: boolean
  open: string[]
  status: 'up' | 'down'
  error?: string
  version?: string
  user?: string
  in_recovery?: boolean
  uptime?: string
  connections?: number
  max_connections?: number
  databases?: number
  total_bytes?: number
  total_size?: string
  cache_hit_pct?: number
  commits?: number
  rollbacks?: number
  deadlocks?: number
}

export interface DashboardData {
  server: {
    id: string
    address: string
    version: string
    host: string
    port: number
    in_recovery: boolean
    uptime: string
    connections: number
    max_connections: number
    databases: number
    total_size: string
  }
  /** The server's configured database. */
  primary: string
  /** Databases PGaas has a pool open for. */
  open: string[]
  databases: Row[]
  replication?: Replication
}

/** One Postgres instance of a replicated server: the leader (takes writes) or a standby (follows it). */
export interface ReplicaNode {
  name: string
  host: string | null
  role: 'leader' | 'standby'
  uptime?: string
  /** Standby: replication state, e.g. streaming. */
  state?: string
  /** Standby: async, sync, potential or quorum. */
  sync?: string
  /** Standby: WAL bytes not replayed yet. */
  lag_bytes?: number
  lag_ms?: number
  streaming_for?: string
  last_replayed_ago?: string | null
}

export interface Replication {
  /** The role of the instance PGaas is connected to; standalone = a leader with no standby. */
  role: 'leader' | 'standby' | 'standalone'
  leader: ReplicaNode | null
  standbys: ReplicaNode[]
}

/** GET /api/flow: one database's cumulative counters, for Live flow (rates = change between two snapshots). */
export interface FlowSnapshot {
  at: number
  database: {
    name: string
    commits: number
    rollbacks: number
    rows_read: number
    rows_inserted: number
    rows_updated: number
    rows_deleted: number
    blocks_hit: number
    blocks_read: number
  }
  /** Sessions grouped by application name; busy = running, or state changed in the last 2 s. */
  apps: { name: string; users: string; clients: string; sessions: number; active: number; in_transaction: number; waiting: number; busy: number }[]
  /** The busiest tables, by rows read + written so far. */
  tables: { schema: string; name: string; rows_read: number; rows_written: number; live_rows: number }[]
  /** WAL bytes written so far by the server (null on a standby). */
  wal_bytes: number | null
  replication: Replication
}

/** One (application, database) pair on GET /api/map: that app's sessions to that database right now. */
export interface MapLink {
  app: string
  database: string
  users: string
  /** The application_name(s) the sessions sent, e.g. PostgreSQL JDBC Driver when the app is named by its role. */
  drivers: string | null
  clients: string
  sessions: number
  active: number
  idle: number
  in_transaction: number
  waiting: number
  /** Longest open transaction or query among its sessions, in seconds. */
  longest_tx_s: number
  connected_for: string
}

export interface MapDatabase {
  name: string
  owner: string
  allow_connections: boolean
  accessible: boolean
  size: string
  connections: number
  connection_limit: number
  deadlocks: number
}

/** GET /api/map: one server's connection map. */
export interface ConnectionMapData {
  at: number
  server: { id: string; address: string; version: string; in_recovery: boolean; uptime: string; connections: number; max_connections: number }
  links: MapLink[]
  databases: MapDatabase[]
  replication: Replication
}

const sc = (s: Scope) => ({ server: s.server, db: s.db })

export const api = {
  servers: () => get<ServerSummary[]>('servers'),
  dashboard: (server?: string) => get<DashboardData>('dashboard', { server }),
  status: (s: Scope) => get<Status>('status', sc(s)),
  server: (s: Scope) => get<Server>('server', sc(s)),
  pool: (s: Scope) => get<Pool>('pool', sc(s)),
  activity: (s: Scope) => get<Row[]>('activity', sc(s)),
  flow: (s: Scope) => get<FlowSnapshot>('flow', sc(s)),
  map: (server?: string) => get<ConnectionMapData>('map', { server }),
  settings: (s: Scope) => get<Row[]>('settings', sc(s)),
}

export interface TableDetail {
  schema: string
  table: string
  columns: Row[]
  indexes: Row[]
}

const enc = encodeURIComponent

export const explorer = {
  tables: (s: Scope) => get<Row[]>('explorer/tables', sc(s)),
  table: (s: Scope, schema: string, table: string) =>
    get<TableDetail>(`explorer/tables/${enc(schema)}/${enc(table)}`, sc(s)),
  operations: (s: Scope, target?: { schema: string; table: string }) =>
    get<Row[]>('explorer/operations', { ...sc(s), limit: 5, schema: target?.schema, table: target?.table }),
}
