import type React from 'react'
import type { ReactNode } from 'react'
import { api, type DashboardData, type Row, type ServerSummary } from './api'
import { Toolbar, useData } from './Explorer'
import { bytes } from './format'
import { ReplicationSummary } from './Replication'
import type { Section } from './DatabasePage'
import { Meter } from './Meter'

const n = (v: unknown) => (typeof v === 'number' ? v.toLocaleString() : String(v ?? '—'))

function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'ok' | 'warn' | 'bad' }) {
  return (
    <div className={`stat${tone ? ` ${tone}` : ''}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  )
}

/** The Databases list, or one database's tab (#replication, #tables, …); 'info' is the older link for Replication. */
export type View = 'dashboard' | 'info' | Section

/** Props that make a div act like a button (click, Enter, Space) so it can hold real buttons inside. */
function clickable(onActivate: () => void, enabled = true) {
  if (!enabled) return { 'aria-disabled': true }
  return {
    role: 'button',
    tabIndex: 0,
    onClick: onActivate,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget) return
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onActivate() }
    },
  }
}

function cacheTone(pct: unknown) {
  if (typeof pct !== 'number') return 'dim'
  return pct >= 99 ? 'green' : pct >= 90 ? 'yellow' : 'red'
}

function DbCard({ d, info, selected, onOpen }: { d: Row; info: DashboardData; selected: boolean; onOpen: () => void }) {
  const name = String(d.name)
  const accessible = Boolean(d.accessible)
  const isPrimary = name === info.primary
  const open = info.open.includes(name)
  const conns = Number(d.connections ?? 0)
  return (
    <div
      className={`db-card${selected ? ' selected' : ''}${accessible ? '' : ' locked'}`}
      {...clickable(onOpen, accessible)}
      title={accessible ? `Open ${name}: replication, tables, sessions and settings` : 'PGaas may not connect to this database'}
    >
      <div className="db-card-head">
        <span className="db-name">{name}</span>
        <span className="badges">
          {isPrimary && <span className="tag">configured</span>}
          {open && !isPrimary && <span className="tag">pool open</span>}
          {selected && <span className="tag admin">selected</span>}
          {!accessible && <span className="tag bad">no access</span>}
        </span>
      </div>
      <div className="db-meta dim">{String(d.owner)} · {String(d.encoding)}</div>
      <dl className="db-stats">
        <dt>size</dt><dd>{String(d.size) || '—'}</dd>
        <dt>connections</dt>
        <dd className="meter-cell"><Meter used={conns} max={info.server.max_connections} /> {conns}{Number(d.connection_limit) >= 0 ? ` / ${d.connection_limit}` : ''}</dd>
        <dt>cache hit</dt><dd className={cacheTone(d.cache_hit_pct)}>{d.cache_hit_pct == null ? '—' : `${d.cache_hit_pct}%`}</dd>
        <dt>commits</dt><dd>{n(d.commits)}</dd>
        <dt>rollbacks</dt><dd className={Number(d.rollbacks) > 0 ? 'yellow' : ''}>{n(d.rollbacks)}</dd>
        <dt>deadlocks</dt><dd className={Number(d.deadlocks) > 0 ? 'red' : ''}>{n(d.deadlocks)}</dd>
        <dt>rows ins/upd/del</dt><dd>{n(d.rows_inserted)} / {n(d.rows_updated)} / {n(d.rows_deleted)}</dd>
        <dt>temp used</dt><dd>{String(d.temp_used)}</dd>
      </dl>
      {accessible && (
        <div className="card-actions">
          <button className="act" onClick={(e) => { e.stopPropagation(); onOpen() }} title={`Open ${name}`}>Open →</button>
        </div>
      )}
    </div>
  )
}

/** Facts about the selected server, shown above its databases. */
function ServerFacts({ s }: { s: ServerSummary }) {
  if (s.status !== 'up') {
    return <div className="banner bad">{s.address}: {s.error}</div>
  }
  return (
    <dl className="facts">
      <div><dt>address</dt><dd>{s.address}</dd></div>
      <div><dt>login</dt><dd>{s.user}</dd></div>
      <div><dt>version</dt><dd>PostgreSQL {s.version}{s.in_recovery ? ' · replica' : ''}</dd></div>
      <div><dt>uptime</dt><dd>{s.uptime}</dd></div>
      <div><dt>connections</dt><dd className="meter-cell"><Meter used={s.connections ?? 0} max={s.max_connections ?? 0} /> {s.connections} / {s.max_connections}</dd></div>
      <div><dt>cache hit</dt><dd className={cacheTone(s.cache_hit_pct)}>{s.cache_hit_pct == null ? '—' : `${s.cache_hit_pct}%`}</dd></div>
      <div><dt>commits / rollbacks</dt><dd>{n(s.commits)} / <span className={Number(s.rollbacks) > 0 ? 'yellow' : ''}>{n(s.rollbacks)}</span></dd></div>
      <div><dt>deadlocks</dt><dd className={Number(s.deadlocks) > 0 ? 'red' : ''}>{n(s.deadlocks)}</dd></div>
    </dl>
  )
}

interface Props {
  server: string | undefined
  db: string | undefined
  view: View
  onDb: (name: string) => void
  onView: (view: View) => void
  /** Info or Tables for the selected database, shown instead of the database cards. */
  detail: (info: DashboardData | null) => ReactNode
}

/** Totals across every server, then the selected server's facts and databases, or Info / Tables. */
export function DashboardTab({ server, db, view, onDb, onView, detail: viewBody }: Props) {
  const servers = useData(api.servers, [], 5_000)
  const detail = useData(() => api.dashboard(server), [server], 5_000)
  const list = servers.data ?? []
  const home = list.find((s) => s.primary)
  const currentServer = server ?? home?.id
  const up = list.filter((s) => s.status === 'up')
  const data = detail.data
  const currentDb = db ?? data?.primary
  const current = list.find((s) => s.id === currentServer)
  const isDown = current?.status === 'down'
  // useData keeps the last good result when a request fails or the server changes, so only show
  // databases that belong to the selected server.
  const dbs = data && data.server.id === currentServer && !isDown ? data : null
  // Databases PGaas's login may not connect to are left out; the heading says how many.
  const visible = dbs?.databases.filter((d) => d.accessible) ?? []
  const hidden = (dbs?.databases.length ?? 0) - visible.length
  const conns = up.reduce((a, s) => a + (s.connections ?? 0), 0)
  const maxConns = up.reduce((a, s) => a + (s.max_connections ?? 0), 0)
  return (
    <div className="dash">
      {servers.error && <div className="banner bad">{servers.error}</div>}
      {servers.data && view === 'dashboard' && (
        <div className="stats">
          <Stat label="Servers up" value={<>{up.length}<span className="stat-of"> / {list.length}</span></>}
            tone={list.length > up.length ? 'bad' : 'ok'}
            sub={list.length > up.length ? `${list.length - up.length} down` : 'all responding'} />
          <Stat label="Databases" value={up.reduce((a, s) => a + (s.databases ?? 0), 0)} sub="across all servers" />
          <Stat label="Connections" value={conns} tone={maxConns && conns / maxConns >= 0.9 ? 'warn' : undefined}
            sub={<><Meter used={conns} max={maxConns} /> of {maxConns} allowed</>} />
          <Stat label="Total size" value={bytes(up.reduce((a, s) => a + (s.total_bytes ?? 0), 0))} sub="databases PGaas may open" />
          <Stat label="Versions" value={[...new Set(up.map((s) => s.version))].join(', ') || '—'} sub="PostgreSQL" />
        </div>
      )}

      {view !== 'dashboard' && !isDown ? (
        <section className="db-page">{viewBody(dbs)}</section>
      ) : (
        <>
          {current && (
            <section className="card server-card">
              <div className="card-head">
                <span className={`dot ${isDown ? 'bad' : 'ok'}`} />
                <span className="card-title">{current.id}</span>
                {current.primary && <span className="tag">home</span>}
                <span className="muted small">{current.address}</span>
                <span className="spacer" />
                {!isDown && <button className="act" onClick={() => onView('replication')} title="Replication, tables, sessions and settings of the selected database">Open database →</button>}
              </div>
              <div className="card-body">
                <ServerFacts s={current} />
                {dbs?.replication && (
                  <div className="repl-line"><span className="repl-label">replication</span> <ReplicationSummary r={dbs.replication} />
                    <span className="muted small"> · open a database to see its leader and standby</span></div>
                )}
              </div>
            </section>
          )}
          {!servers.data && !servers.error && <p className="muted loading">connecting to servers<span className="cursor" /></p>}

          <div className="section-head">
            <h2>Databases{dbs && <span className="count">{visible.length}</span>}</h2>
            {hidden > 0 && <span className="muted small" title="PGaas's login may not connect to these">{hidden} without access hidden</span>}
            <span className="spacer" />
            <Toolbar at={servers.at} onReload={() => { servers.reload(); detail.reload() }} />
          </div>
          {isDown && <p className="muted">PGaas can't reach this server, so its databases can't be listed. Pick another server on the left.</p>}
          {!isDown && detail.error && <div className="banner bad">{detail.error}</div>}
          {!isDown && !dbs && !detail.error && <p className="muted loading">reading databases<span className="cursor" /></p>}
          {dbs && (
            <div className="db-grid">
              {visible.map((d) => (
                <DbCard key={String(d.name)} d={d} info={dbs} selected={String(d.name) === currentDb}
                  onOpen={() => { onDb(String(d.name)); onView('replication') }} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
