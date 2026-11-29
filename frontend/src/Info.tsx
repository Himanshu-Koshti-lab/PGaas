import type { ReactNode } from 'react'
import { api, explorer, type Pool, type Row, type Server } from './api'
import { DataGrid, type Column } from './DataGrid'
import { SCHEMA_COLS, Toolbar, useData } from './Explorer'
import { bar, ms } from './format'

const n = (v: unknown) => (typeof v === 'number' ? v.toLocaleString() : String(v ?? ''))

/** Two-column property/value grid. */
const KV_COLS: Column[] = [
  { key: 'property', render: (r) => <span className="dim">{String(r.property)}</span> },
  { key: 'value', render: (r) => r.value as ReactNode },
]
const kvRows = (pairs: [string, ReactNode][]): Row[] => pairs.map(([property, value]) => ({ property, value }))

function serverRows(s: Server): Row[] {
  return kvRows([
    ['PG name', <b className="cyan">{s.database}</b>],
    ['version', `PostgreSQL ${s.version}`],
    ['host', `${s.host}:${s.port}`],
    ['user', s.user],
    ['role', s.in_recovery ? 'replica (in recovery)' : 'primary'],
    ['read-only', <span className={s.session_read_only === 'on' ? 'green' : 'red'}>{s.session_read_only}</span>],
    ['size', s.size],
    ['connections', `${s.connections} / ${s.max_connections}`],
    ['uptime', s.uptime],
    ['encoding', s.encoding],
    ['timezone', s.timezone],
  ])
}

function poolRows(p: Pool): Row[] {
  const max = p.maximumPoolSize
  const pct = max ? Math.round((p.active / max) * 100) : 0
  const tone = pct >= 90 ? 'red' : pct >= 60 ? 'yellow' : 'green'
  const meter = (v: number, cls: string, extra = '') => (
    <><span className={cls}>{bar(v, max, 20)}</span> {v}{extra}</>
  )
  return kvRows([
    ['pool name', <b className="cyan">{p.name}</b>],
    ['type', `${p.type}${p.readOnly ? ' · read-only' : ''}`],
    ['active', meter(p.active, tone, ` / ${max} (${pct}%)`)],
    ['idle', meter(p.idle, 'blue')],
    ['total', meter(p.total, 'magenta')],
    ['waiting', <span className={p.waiting ? 'red' : ''}>{p.waiting} threads</span>],
    ['max pool size', max],
    ['min idle', p.minimumIdle],
    ['connection timeout', ms(p.connectionTimeoutMs)],
    ['idle timeout', ms(p.idleTimeoutMs)],
    ['max lifetime', ms(p.maxLifetimeMs)],
    ['jdbc url', <span className="dim">{p.jdbcUrl}</span>],
  ])
}

const TABLE_COLS: Column[] = [
  { key: 'schema' },
  { key: 'table', render: (r) => <span className="cyan">{String(r.table)}</span> },
  { key: 'rows', align: 'right', render: (r) => n(r.rows) },
  { key: 'columns', label: 'cols', align: 'right' },
  { key: 'total_size', label: 'size', align: 'right', sortKey: 'total_bytes' },
  { key: 'index_size', label: 'indexes', align: 'right' },
  { key: 'dead_rows', label: 'dead', align: 'right', render: (r) => n(r.dead_rows) },
  { key: 'seq_scans', label: 'seq scans', align: 'right', render: (r) => n(r.seq_scans) },
  { key: 'idx_scans', label: 'idx scans', align: 'right', render: (r) => n(r.idx_scans) },
]

const DB_COLS: Column[] = [
  { key: 'name', render: (r) => <span className="cyan">{String(r.name)}</span> },
  { key: 'owner' },
  { key: 'encoding' },
  { key: 'size', align: 'right' },
  { key: 'connections', align: 'right' },
]

const SESSION_COLS: Column[] = [
  { key: 'pid', align: 'right' },
  { key: 'user' },
  { key: 'database' },
  { key: 'application' },
  { key: 'client' },
  { key: 'state', render: (r) => <span className={r.state === 'active' ? 'green' : 'dim'}>{String(r.state)}</span> },
  { key: 'running_for', label: 'for' },
  { key: 'query', render: (r) => <span className="op-detail dim" title={String(r.query)}>{String(r.query)}</span> },
]

const SETTING_COLS: Column[] = [
  { key: 'name', render: (r) => <span className="cyan">{String(r.name)}</span> },
  { key: 'setting', align: 'right' },
  { key: 'unit' },
  { key: 'category', render: (r) => <span className="dim">{String(r.category)}</span> },
]

function Section({ title, error, children }: { title: string; error: string | null; children: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      {error ? <pre className="red">error: {error}</pre> : children}
    </section>
  )
}

// figlet "PGaas"
const BANNER = [
  ' ____   ____',
  '|  _ \\ / ___| __ _  __ _ ___',
  '| |_) | |  _ / _` |/ _` / __|',
  '|  __/| |_| | (_| | (_| \\__ \\',
  '|_|    \\____|\\__,_|\\__,_|___/',
].join('\n')

/** Information page: every section is a table, refreshed in the background. */
export function InfoTab() {
  const server = useData(api.server, [], 5_000)
  const pool = useData(api.pool, [], 2_000)
  const tables = useData(explorer.tables, [], 10_000)
  const dbs = useData(api.databases, [], 10_000)
  const sessions = useData(api.activity, [], 5_000)
  const schemas = useData(explorer.schemas, [], 10_000)
  const settings = useData(api.settings, [])
  const reload = () => [server, pool, tables, dbs, schemas, sessions, settings].forEach((d) => d.reload())

  return (
    <div className="tab-body">
      <div className="banner">
        <pre className="green">{BANNER}</pre>
        <span className="dim">Postgres as a Service · read-only</span>
      </div>
      <Toolbar title={<>Info{server.data && <> · <span className="cyan">{server.data.database}</span></>}</>} at={pool.at} onReload={reload}>
        <span className="dim">pool refreshes every 2 s · server and sessions every 5 s</span>
      </Toolbar>

      <div className="two-col">
        <Section title="Server" error={server.error}>
          {server.data && <DataGrid columns={KV_COLS} rows={serverRows(server.data)} rowKey={(r) => String(r.property)} footer={false} />}
        </Section>
        <Section title="Connection pool" error={pool.error}>
          {pool.data && <DataGrid columns={KV_COLS} rows={poolRows(pool.data)} rowKey={(r) => String(r.property)} footer={false} />}
        </Section>
      </div>

      <Section title="Tables" error={tables.error}>
        {tables.data && <DataGrid columns={TABLE_COLS} rows={tables.data} rowKey={(r) => `${r.schema}.${r.table}`} empty="(no user tables)" />}
      </Section>
      <Section title="Databases" error={dbs.error}>
        {dbs.data && <DataGrid columns={DB_COLS} rows={dbs.data} rowKey={(r) => String(r.name)} />}
      </Section>
      <Section title="Schemas" error={schemas.error}>
        {schemas.data && <DataGrid columns={SCHEMA_COLS} rows={schemas.data} rowKey={(r) => String(r.schema)} />}
      </Section>
      <Section title="Sessions" error={sessions.error}>
        {sessions.data && <DataGrid columns={SESSION_COLS} rows={sessions.data} rowKey={(r) => String(r.pid)} empty="(no client sessions)" />}
      </Section>
      <Section title="Settings" error={settings.error}>
        {settings.data && <DataGrid columns={SETTING_COLS} rows={settings.data} rowKey={(r) => String(r.name)} />}
      </Section>
    </div>
  )
}
