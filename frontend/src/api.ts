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
}

export interface User {
  username: string
  role: Role
  createdAt: string
  locked: boolean
}

/** Development only (PGAAS_DEV_QUICK_LOGIN): logins offered on the login page. */
export interface DevAccount {
  username: string
  role: Role
  password: string
}

export const auth = {
  me: () => call<Me>('GET', 'auth/me'),
  /** [] when the server has quick-login off (it answers 404) or cannot be reached. */
  devAccounts: () => call<DevAccount[]>('GET', 'auth/dev-accounts').catch(() => [] as DevAccount[]),
  login: (username: string, password: string) => call<Me>('POST', 'auth/login', { username, password }),
  logout: () => call<void>('POST', 'auth/logout'),
  changePassword: (currentPassword: string, newPassword: string) =>
    call<void>('POST', 'auth/password', { currentPassword, newPassword }),
}

export const users = {
  list: () => call<User[]>('GET', 'users'),
  create: (username: string, password: string, role: Role) => call<void>('POST', 'users', { username, password, role }),
  setRole: (username: string, role: Role) => call<void>('PUT', `users/${encodeURIComponent(username)}/role`, { role }),
  setPassword: (username: string, password: string) =>
    call<void>('PUT', `users/${encodeURIComponent(username)}/password`, { password }),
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
}

const sc = (s: Scope) => ({ server: s.server, db: s.db })

export const api = {
  servers: () => get<ServerSummary[]>('servers'),
  dashboard: (server?: string) => get<DashboardData>('dashboard', { server }),
  status: (s: Scope) => get<Status>('status', sc(s)),
  server: (s: Scope) => get<Server>('server', sc(s)),
  pool: (s: Scope) => get<Pool>('pool', sc(s)),
  activity: (s: Scope) => get<Row[]>('activity', sc(s)),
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
