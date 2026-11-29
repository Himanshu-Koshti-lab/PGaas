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

async function get<T>(path: string, params: Params = {}): Promise<T> {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v))
  const res = await fetch(`/api/${path}${q.size ? `?${q}` : ''}`)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const detail = body?.detail ? `: ${body.detail}` : ''
    throw new Error(`${body?.error ?? `HTTP ${res.status}`}${detail}`)
  }
  return body as T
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
