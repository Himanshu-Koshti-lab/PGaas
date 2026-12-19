import type { ReactNode } from 'react'
import { api, type Pool, type Scope, type Server } from './api'
import { DataGrid, type Column } from './DataGrid'
import { useData } from './Explorer'
import { ms } from './format'
import { Meter } from './Meter'

type Pairs = [string, ReactNode][]
const kvRows = (pairs: Pairs): Pairs => pairs

/** Compact property/value list: one short line per fact. */
function KvList({ pairs }: { pairs: Pairs }) {
  return (
    <dl className="kv-compact">
      {pairs.map(([k, v]) => (
        <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
      ))}
    </dl>
  )
}

function serverRows(s: Server): Pairs {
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

function poolRows(p: Pool): Pairs {
  const max = p.maximumPoolSize
  const pct = max ? Math.round((p.active / max) * 100) : 0
  const tone = pct >= 90 ? 'red' : pct >= 60 ? 'yellow' : 'green'
  const meter = (v: number, cls: string, extra = '') => (
    <span className="meter-cell"><Meter used={v} max={max} tone={cls} wide /> {v}{extra}</span>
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

/** The live facts of one database: the server and pool side by side, then sessions and settings. */
export function useInfo(scope: Scope) {
  const server = useData(() => api.server(scope), [], 5_000)
  const pool = useData(() => api.pool(scope), [], 2_000)
  const sessions = useData(() => api.activity(scope), [], 5_000)
  const settings = useData(() => api.settings(scope), [])
  const reload = () => [server, pool, sessions, settings].forEach((d) => d.reload())
  return { server, pool, sessions, settings, reload }
}

type Info = ReturnType<typeof useInfo>

export function ServerAndPool({ info, name }: { info: Info; name?: string }) {
  const { server, pool, sessions } = info
  const count = sessions.data?.length
  return (
    <>
    <div className="two-col sp-compact">
      <Section title="Server" error={server.error}>
        {server.data && <KvList pairs={serverRows(server.data)} />}
      </Section>
      <Section title="Connection pool" error={pool.error}>
        {pool.data && <KvList pairs={poolRows(pool.data)} />}
      </Section>
    </div>
    <section id="db-sessions" className="sp-sessions">
      <h3>
        Sessions{count != null ? ` (${count})` : ''} <span className="muted small">other clients connected{name ? ` to ${name}` : ''}</span>
      </h3>
      <Sessions info={info} />
    </section>
    </>
  )
}

export function Sessions({ info }: { info: Info }) {
  const { sessions } = info
  return sessions.error ? <pre className="red">error: {sessions.error}</pre>
    : sessions.data ? <DataGrid columns={SESSION_COLS} rows={sessions.data} rowKey={(r) => String(r.pid)} empty="(no client sessions)" footer={false} />
    : <div className="dim">loading…</div>
}

export function Settings({ info }: { info: Info }) {
  const { settings } = info
  return settings.error ? <pre className="red">error: {settings.error}</pre>
    : settings.data ? <DataGrid columns={SETTING_COLS} rows={settings.data} rowKey={(r) => String(r.name)} />
    : <div className="dim">loading…</div>
}

