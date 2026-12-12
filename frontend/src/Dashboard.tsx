import type React from 'react'
import type { ReactNode } from 'react'
import { api, type DashboardData, type ReplicaNode, type Replication, type Row, type ServerSummary } from './api'
import { Toolbar, useData } from './Explorer'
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

export type View = 'dashboard' | 'info' | 'tables'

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

function DbCard({ d, info, selected, onSelect, onTables }: { d: Row; info: DashboardData; selected: boolean; onSelect: () => void; onTables: () => void }) {
  const name = String(d.name)
  const accessible = Boolean(d.accessible)
  const isPrimary = name === info.primary
  const open = info.open.includes(name)
  const conns = Number(d.connections ?? 0)
  return (
    <div
      className={`db-card${selected ? ' selected' : ''}${accessible ? '' : ' locked'}`}
      {...clickable(onSelect, accessible)}
      title={accessible ? `Select ${name}` : 'PGaas may not connect to this database'}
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
          <button className="act" onClick={(e) => { e.stopPropagation(); onTables() }} title={`Tables in ${name}`}>Tables →</button>
        </div>
      )}
    </div>
  )
}

function bytes(n: number): string {
  const units = ['bytes', 'kB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  return `${i === 0 ? n : n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`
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

// Plain-ASCII database cylinders: the leader takes reads and writes, a standby only replays the leader's changes.
const LEADER_ART = String.raw`   .-------.
  (    *    )
  |'-------'|
  |  R / W  |
  |  LEADER |
   '-------'`
const STANDBY_ART = String.raw`   .-------.
  (    ~    )
  |'-------'|
  |  R / O  |
  | STANDBY |
   '-------'`

function NodeCard({ node }: { node: ReplicaNode }) {
  const leader = node.role === 'leader'
  const lag = Number(node.lag_bytes ?? 0)
  return (
    <div className={`node-card ${leader ? 'leader' : 'standby'}`}>
      <pre className="db-art" aria-hidden="true">{leader ? LEADER_ART : STANDBY_ART}</pre>
      <div className="node-info">
        <div className="node-name">{node.name}</div>
        <span className={`tag ${leader ? 'ok' : 'admin'}`}>{leader ? 'leader' : 'standby'}</span>
        <dl className="node-stats">
          {node.host && node.host !== node.name && <><dt>host</dt><dd>{node.host}</dd></>}
          {node.uptime && <><dt>uptime</dt><dd>{node.uptime}</dd></>}
          {node.state && <><dt>state</dt><dd className={node.state === 'streaming' ? 'green' : 'yellow'}>{node.state}</dd></>}
          {node.sync && <><dt>mode</dt><dd>{node.sync}</dd></>}
          {!leader && node.lag_bytes != null && <><dt>lag</dt><dd className={lag > 16 * 1024 * 1024 ? 'red' : lag > 0 ? 'yellow' : 'green'}>{lag === 0 ? 'none' : `${bytes(lag)}${node.lag_ms ? ` · ${node.lag_ms} ms` : ''}`}</dd></>}
          {node.streaming_for && <><dt>following for</dt><dd>{node.streaming_for}</dd></>}
        </dl>
      </div>
    </div>
  )
}

/** Leader → standbys, as PGaas sees them from the instance it is connected to. */
function ReplicationCard({ r }: { r: Replication }) {
  const standbys = r.standbys
  return (
    <section className="card replication-card">
      <div className="card-head">
        <span className={`dot ${r.role === 'standalone' ? 'warn' : 'ok'}`} />
        <span className="card-title">Replication</span>
        <span className="muted small">
          {r.role === 'standalone'
            ? 'single instance: no standby takes over if it fails'
            : `${standbys.length} standby${standbys.length === 1 ? '' : 's'}: if the leader fails, a standby becomes the leader`}
        </span>
      </div>
      <div className="card-body replication-row">
        {r.leader ? <NodeCard node={r.leader} /> : <div className="muted">leader unknown</div>}
        {standbys.length > 0 && (
          <pre className="wal-arrow" aria-label="streams changes to">{'  WAL stream  \n ----------->'}</pre>
        )}
        {standbys.length > 0 && (
          <div className="standby-stack">
            {standbys.map((s) => <NodeCard key={s.name} node={s} />)}
          </div>
        )}
      </div>
    </section>
  )
}

interface Props {
  server: string | undefined
  db: string | undefined
  view: View
  onDb: (name: string) => void
  onView: (view: View) => void
  /** Info or Tables for the selected database, shown instead of the database cards. */
  detail: ReactNode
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
      {servers.data && (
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
        <section className="card view-card">{viewBody}</section>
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
                {!isDown && <button className="act" onClick={() => onView('info')}>Info →</button>}
              </div>
              <div className="card-body"><ServerFacts s={current} /></div>
            </section>
          )}
          {dbs?.replication && <ReplicationCard r={dbs.replication} />}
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
                  onSelect={() => onDb(String(d.name))}
                  onTables={() => { onDb(String(d.name)); onView('tables') }} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
