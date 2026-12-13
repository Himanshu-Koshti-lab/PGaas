import type { ReactNode } from 'react'
import { api, type DashboardData, type Row, type ServerSummary } from './api'
import { DataGrid, type Column } from './DataGrid'
import { Toolbar, useData } from './Explorer'
import { ReplicationSummary } from './Replication'
import type { Section } from './DatabasePage'
import { Meter } from './Meter'

const n = (v: unknown) => (typeof v === 'number' ? v.toLocaleString() : String(v ?? '—'))

/** The Databases list, or one database's tab (#server, #tables, …); older #info and #replication links open Server & pool. */
export type View = 'dashboard' | 'info' | 'replication' | Section

function cacheTone(pct: unknown) {
  if (typeof pct !== 'number') return 'dim'
  return pct >= 99 ? 'green' : pct >= 90 ? 'yellow' : 'red'
}

/** One number in the server header. */
function Kpi({ label, children, sub }: { label: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{children}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  )
}

/**
 * The selected server, said once: where it is (address, login, version, uptime, replication) and how it is doing.
 * Its name is in the top bar and the sidebar lists the servers; this is the only place that describes one.
 */
function ServerHeader({ s, info, shown, hidden }: { s: ServerSummary; info: DashboardData | null; shown: number; hidden: number }) {
  if (s.status !== 'up') {
    return (
      <section className="card srv-head down">
        <div className="srv-head-top">
          <span className="dot bad" />
          <span className="srv-meta"><span className="bad-text">down</span><span>{s.address}</span></span>
        </div>
        <div className="banner bad">PGaas can't reach this server: {s.error}</div>
      </section>
    )
  }
  const conns = s.connections ?? 0
  const max = s.max_connections ?? 0
  return (
    <section className="card srv-head">
      <div className="srv-head-top">
        <span className="dot ok" />
        <span className="srv-meta">
          <span>{s.address}</span>
          <span>as {s.user}</span>
          <span title={`PostgreSQL ${s.version}`}>PostgreSQL {String(s.version ?? '').split(' ')[0]}{s.in_recovery ? ' (replica)' : ''}</span>
          <span>up {s.uptime}</span>
        </span>
        {info?.replication && <span className="srv-repl"><ReplicationSummary r={info.replication} /></span>}
      </div>
      <div className="kpis">
        <Kpi label="Connections" sub={<Meter used={conns} max={max} wide />}>
          {conns}<span className="kpi-of"> / {max}</span>
        </Kpi>
        <Kpi label="Databases" sub={hidden > 0 ? <span title="PGaas's login may not connect to these">+{hidden} without access</span> : 'all visible'}>
          {shown}
        </Kpi>
        <Kpi label="Size">{s.total_size ?? '—'}</Kpi>
        <Kpi label="Cache hit"><span className={cacheTone(s.cache_hit_pct)}>{s.cache_hit_pct == null ? '—' : `${s.cache_hit_pct}%`}</span></Kpi>
        <Kpi label="Commits" sub={<span>
          <span className={Number(s.rollbacks) > 0 ? 'yellow' : ''}>{n(s.rollbacks)} rollbacks</span>
          {' · '}
          <span className={Number(s.deadlocks) > 0 ? 'red' : ''}>{n(s.deadlocks)} deadlocks</span>
        </span>}>{n(s.commits)}</Kpi>
      </div>
    </section>
  )
}

/** Columns of the databases table; every database is one row, so labels are said once in the header. */
function columns(info: DashboardData): Column[] {
  return [
    {
      key: 'name', label: 'database', render: (d) => {
        const name = String(d.name)
        return (
          <span className="db-cell">
            <span className="db-name">{name}</span>
            {name === info.primary && <span className="tag">configured</span>}
            {name !== info.primary && info.open.includes(name) && <span className="tag">pool open</span>}
          </span>
        )
      },
    },
    // Registry databases are owned by a role of the same name: say "self" rather than the name again.
    { key: 'owner', render: (d) => d.owner === d.name ? <span className="faint">self</span> : <span className="muted">{String(d.owner)}</span> },
    { key: 'size', align: 'right', sortKey: 'size_bytes', render: (d) => String(d.size) || '—' },
    {
      key: 'connections', align: 'right', render: (d) => {
        const c = Number(d.connections ?? 0)
        const limit = Number(d.connection_limit)
        return <span className="meter-cell"><Meter used={c} max={limit >= 0 ? limit : info.server.max_connections} />{c}{limit >= 0 ? ` / ${limit}` : ''}</span>
      },
    },
    { key: 'cache_hit_pct', label: 'cache hit', align: 'right', render: (d) => <span className={cacheTone(d.cache_hit_pct)}>{d.cache_hit_pct == null ? '—' : `${d.cache_hit_pct}%`}</span> },
    { key: 'commits', align: 'right', render: (d) => n(d.commits) },
    {
      key: 'rollbacks', label: 'rollbacks / deadlocks', align: 'right', render: (d) => <>
        <span className={Number(d.rollbacks) > 0 ? 'yellow' : 'faint'}>{n(d.rollbacks)}</span>
        <span className="faint"> / </span>
        <span className={Number(d.deadlocks) > 0 ? 'red' : 'faint'}>{n(d.deadlocks)}</span>
      </>,
    },
    { key: 'rows_inserted', label: 'ins / upd / del', align: 'right', render: (d) => <span className="muted">{n(d.rows_inserted)} / {n(d.rows_updated)} / {n(d.rows_deleted)}</span> },
    { key: 'open', label: '', render: () => <span className="row-go" aria-hidden="true">→</span> },
  ]
}

interface Props {
  server: string | undefined
  db: string | undefined
  view: View
  onDb: (name: string) => void
  onView: (view: View) => void
  /** The open database's page, shown instead of the databases list. */
  detail: (info: DashboardData | null) => ReactNode
}

/** The selected server (header + its databases as one sortable table), or one database's page. */
export function DashboardTab({ server, db, view, onDb, onView, detail: viewBody }: Props) {
  const servers = useData(api.servers, [], 5_000)
  const detail = useData(() => api.dashboard(server), [server], 5_000)
  const list = servers.data ?? []
  const currentServer = server ?? list.find((s) => s.primary)?.id
  const current = list.find((s) => s.id === currentServer)
  const isDown = current?.status === 'down'
  const data = detail.data
  const currentDb = db ?? data?.primary
  // useData keeps the last good result when a request fails or the server changes, so only show
  // databases that belong to the selected server.
  const dbs = data && data.server.id === currentServer && !isDown ? data : null
  // Databases PGaas's login may not connect to are left out; the header says how many.
  const visible = dbs?.databases.filter((d) => d.accessible) ?? []
  const hidden = (dbs?.databases.length ?? 0) - visible.length

  if (view !== 'dashboard' && !isDown) return <section className="db-page">{viewBody(dbs)}</section>

  return (
    <div className="dash">
      {servers.error && <div className="banner bad">{servers.error}</div>}
      {!servers.data && !servers.error && <p className="muted loading">connecting to servers<span className="cursor" /></p>}
      {current && <ServerHeader s={current} info={dbs} shown={visible.length} hidden={hidden} />}

      {!isDown && current && (
        <>
          <div className="section-head">
            <h2>Databases</h2>
            <span className="muted small">click a row for replication, server & pool, tables, sessions and settings</span>
            <span className="spacer" />
            <Toolbar at={detail.at} onReload={() => { servers.reload(); detail.reload() }} />
          </div>
          {detail.error && <div className="banner bad">{detail.error}</div>}
          {!dbs && !detail.error && <p className="muted loading">reading databases<span className="cursor" /></p>}
          {dbs && (
            <DataGrid columns={columns(dbs)} rows={visible} rowKey={(d: Row) => String(d.name)}
              selected={currentDb ?? null} footer={false} empty="(no databases PGaas may open)"
              onSelect={(d) => { onDb(String(d.name)); onView('server') }} />
          )}
        </>
      )}
    </div>
  )
}
