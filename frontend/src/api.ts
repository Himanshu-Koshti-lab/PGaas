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

export interface DashboardData {
  server: {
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
  /** The configured database. */
  primary: string
  /** Databases PGaas has a pool open for. */
  open: string[]
  databases: Row[]
}

/** Every call takes the database to read; undefined means the configured one. */
export const api = {
  dashboard: () => get<DashboardData>('dashboard'),
  status: (db?: string) => get<Status>('status', { db }),
  server: (db?: string) => get<Server>('server', { db }),
  pool: (db?: string) => get<Pool>('pool', { db }),
  databases: () => get<Row[]>('databases'),
  activity: (db?: string) => get<Row[]>('activity', { db }),
  tables: (db?: string) => get<Row[]>('tables', { db }),
  settings: (db?: string) => get<Row[]>('settings', { db }),
}

export interface TableDetail {
  schema: string
  table: string
  columns: Row[]
  indexes: Row[]
}

const enc = encodeURIComponent

export const explorer = {
  tables: (db?: string) => get<Row[]>('explorer/tables', { db }),
  schemas: (db?: string) => get<Row[]>('explorer/schemas', { db }),
  table: (db: string | undefined, schema: string, table: string) =>
    get<TableDetail>(`explorer/tables/${enc(schema)}/${enc(table)}`, { db }),
  operations: (db: string | undefined, target?: { schema: string; table: string }) =>
    get<Row[]>('explorer/operations', { db, limit: 5, schema: target?.schema, table: target?.table }),
}
