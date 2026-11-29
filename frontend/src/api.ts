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

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`/api/${path}`)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const detail = body?.detail ? `: ${body.detail}` : ''
    throw new Error(`${body?.error ?? `HTTP ${res.status}`}${detail}`)
  }
  return body as T
}

export const api = {
  status: () => get<Status>('status'),
  server: () => get<Server>('server'),
  pool: () => get<Pool>('pool'),
  databases: () => get<Row[]>('databases'),
  activity: () => get<Row[]>('activity'),
  tables: () => get<Row[]>('tables'),
  settings: () => get<Row[]>('settings'),
}

export interface TableDetail {
  schema: string
  table: string
  columns: Row[]
  indexes: Row[]
}

const enc = encodeURIComponent

export const explorer = {
  tables: () => get<Row[]>('explorer/tables'),
  schemas: () => get<Row[]>('explorer/schemas'),
  table: (schema: string, table: string) => get<TableDetail>(`explorer/tables/${enc(schema)}/${enc(table)}`),
  operations: (target?: { schema: string; table: string }) =>
    get<Row[]>(`explorer/operations?limit=5${target ? `&schema=${enc(target.schema)}&table=${enc(target.table)}` : ''}`),
}
