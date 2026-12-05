import type React from 'react'
import type { ReactNode } from 'react'
import { api, type DashboardData, type Row, type ServerSummary } from './api'
import { Toolbar, useData } from './Explorer'
import { bar } from './format'

const n = (v: unknown) => (typeof v === 'number' ? v.toLocaleString() : String(v ?? '—'))

function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  )
}

// figlet "PGaas"
export const BANNER = [
  ' ____   ____',
  '|  _ \\ / ___| __ _  __ _ ___',
  '| |_) | |  _ / _` |/ _` / __|',
  '|  __/| |_| | (_| | (_| \\__ \\',
  '|_|    \\____|\\__,_|\\__,_|___/',
].join('\n')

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
          {isPrimary && <span className="badge">configured</span>}
          {open && !isPrimary && <span className="badge">pool open</span>}
          {selected && <span className="badge on">selected</span>}
          {!accessible && <span className="badge red">no access</span>}
        </span>
      </div>
      <div className="db-meta dim">{String(d.owner)} · {String(d.encoding)}</div>
      <dl className="db-stats">
        <dt>size</dt><dd>{String(d.size) || '—'}</dd>
        <dt>connections</dt>
        <dd><span className="cyan">{bar(conns, info.server.max_connections, 10)}</span> {conns}{Number(d.connection_limit) >= 0 ? ` / ${d.connection_limit}` : ''}</dd>
        <dt>cache hit</dt><dd className={cacheTone(d.cache_hit_pct)}>{d.cache_hit_pct == null ? '—' : `${d.cache_hit_pct}%`}</dd>
        <dt>commits</dt><dd>{n(d.commits)}</dd>
        <dt>rollbacks</dt><dd className={Number(d.rollbacks) > 0 ? 'yellow' : ''}>{n(d.rollbacks)}</dd>
        <dt>deadlocks</dt><dd className={Number(d.deadlocks) > 0 ? 'red' : ''}>{n(d.deadlocks)}</dd>
        <dt>rows ins/upd/del</dt><dd>{n(d.rows_inserted)} / {n(d.rows_updated)} / {n(d.rows_deleted)}</dd>
        <dt>temp used</dt><dd>{String(d.temp_used)}</dd>
      </dl>
      {accessible && (
        <div className="card-actions">
          <button className="act" onClick={(e) => { e.stopPropagation(); onTables() }} title={`Tables in ${name}`}>tables ▸</button>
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

/** One line-pair per server in the left pane: status, name, version, then connections and size. */
function ServerRow({ s, selected, onSelect, onInfo }: { s: ServerSummary; selected: boolean; onSelect: () => void; onInfo: () => void }) {
  const up = s.status === 'up'
  return (
    <div
      className={`server-row${selected ? ' selected' : ''}${up ? '' : ' down'}`}
      {...clickable(onSelect)}
      aria-current={selected ? 'true' : undefined}
      title={up ? `${s.address} · ${s.database}` : s.error}
    >
      <span className="server-row-line">
        <span className="caret">{selected ? '▶' : ' '}</span>
        <span className={up ? 'green' : 'red'}>●</span>
        <span className="server-id">{s.id}</span>
        {s.primary && <span className="badge">home</span>}
        <span className="right-text">{up ? <span className="dim">PG {s.version}</span> : <span className="red">down</span>}</span>
      </span>
      {up ? (
        <span className="server-row-sub">
          <span className="cyan">{bar(s.connections ?? 0, s.max_connections ?? 0, 8)}</span>
          <span>{s.connections}/{s.max_connections}</span>
          <span className="dim">·</span>
          <span>{s.databases} db</span>
          <span className="dim">·</span>
          <span>{s.total_size}</span>
        </span>
      ) : (
        <span className="server-row-sub red ellipsis">{s.error}</span>
      )}
      {up && (
        <span className="server-row-actions">
          <button className="act" onClick={(e) => { e.stopPropagation(); onInfo() }} title={`Info for ${s.id}`}>info ▸</button>
        </span>
      )}
    </div>
  )
}

/** A terminal pane: box border with the title set into the top edge, like tmux or htop. */
function Pane({ title, extra, className = '', children }: { title: ReactNode; extra?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={`pane ${className}`}>
      <header className="pane-title"><span>{title}</span>{extra && <span className="pane-extra">{extra}</span>}</header>
      {children}
    </section>
  )
}

/** Facts about the selected server, shown above its databases. */
function ServerFacts({ s }: { s: ServerSummary }) {
  if (s.status !== 'up') {
    return <pre className="red server-error">✗ {s.address} · {s.error}</pre>
  }
  return (
    <dl className="facts">
      <div><dt>address</dt><dd>{s.address}</dd></div>
      <div><dt>login</dt><dd>{s.user}</dd></div>
      <div><dt>version</dt><dd>PostgreSQL {s.version}{s.in_recovery ? ' · replica' : ''}</dd></div>
      <div><dt>uptime</dt><dd>{s.uptime}</dd></div>
      <div><dt>connections</dt><dd><span className="cyan">{bar(s.connections ?? 0, s.max_connections ?? 0, 10)}</span> {s.connections} / {s.max_connections}</dd></div>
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
  onServer: (id: string) => void
  onDb: (name: string) => void
  onView: (view: View) => void
  /** Info or Tables for the selected database, shown in the right pane instead of the database cards. */
  detail: ReactNode
}

/**
 * Banner and totals, then a split: the servers on the left; on the right the selected server's
 * databases, or Info (from a server's "info") or Tables (from a database's "tables").
 */
export function DashboardTab({ server, db, view, onServer, onDb, onView, detail: viewBody }: Props) {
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
  return (
    <div className="tab-body">
      <div className="dash-head">
        <div className="banner">
          <pre className="green">{BANNER}</pre>
          <span className="dim">Postgres as a Service · read-only</span>
        </div>
        <Toolbar at={servers.at} onReload={() => { servers.reload(); detail.reload() }} />
      </div>
      {servers.error && <pre className="red">error: {servers.error}</pre>}
      {servers.data && (
        <div className="stats">
          <Stat label="servers" value={<>{up.length} <span className="dim">/ {list.length} up</span></>}
            sub={list.length > up.length ? <span className="red">{list.length - up.length} down</span> : 'all responding'} />
          <Stat label="databases" value={up.reduce((a, s) => a + (s.databases ?? 0), 0)} sub="across all servers" />
          <Stat label="connections" value={up.reduce((a, s) => a + (s.connections ?? 0), 0)}
            sub={`of ${up.reduce((a, s) => a + (s.max_connections ?? 0), 0)} allowed`} />
          <Stat label="total size" value={bytes(up.reduce((a, s) => a + (s.total_bytes ?? 0), 0))} sub="databases PGaas may open" />
          <Stat label="versions" value={[...new Set(up.map((s) => s.version))].join(', ') || '—'} />
        </div>
      )}

      <div className="dash-split">
        <Pane title="servers" extra={servers.data ? `${up.length}/${list.length} up` : 'loading…'} className="servers-pane">
          {!servers.data && !servers.error && <p className="dim loading">connecting to servers<span className="cursor" /></p>}
          <div className="server-list">
            {list.map((s) => (
              <ServerRow key={s.id} s={s} selected={s.id === currentServer}
                onSelect={() => { onServer(s.id); onView('dashboard') }}
                onInfo={() => { onServer(s.id); onView('info') }} />
            ))}
          </div>
        </Pane>

        {view !== 'dashboard' && !isDown ? (
          <Pane title={<>{view} · <span className="cyan">{currentServer ?? '…'}</span> / <span className="cyan">{currentDb ?? '…'}</span></>}
            className="dbs-pane detail-pane">
            <div className="detail-bar">
              <button className="act" onClick={() => onView('dashboard')} title="Back to the databases (Esc)">← databases</button>
              {view === 'tables' && <button className="act" onClick={() => onView('info')}>info ▸</button>}
              {view === 'info' && <button className="act" onClick={() => onView('tables')}>tables ▸</button>}
            </div>
            {viewBody}
          </Pane>
        ) : (
        <Pane title={<>databases on <span className="cyan">{currentServer ?? '…'}</span></>}
          extra={dbs ? `${dbs.databases.length} databases` : isDown ? 'server down' : undefined} className="dbs-pane">
          {current && <ServerFacts s={current} />}
          {isDown && <p className="dim">PGaas can't reach this server, so its databases can't be listed. Pick another server on the left.</p>}
          {!isDown && detail.error && <pre className="red">error: {detail.error}</pre>}
          {!isDown && !dbs && !detail.error && <p className="dim loading">reading databases<span className="cursor" /></p>}
          {dbs && (
            <div className="db-grid">
              {dbs.databases.map((d) => (
                <DbCard key={String(d.name)} d={d} info={dbs} selected={String(d.name) === currentDb}
                  onSelect={() => onDb(String(d.name))}
                  onTables={() => { onDb(String(d.name)); onView('tables') }} />
              ))}
            </div>
          )}
        </Pane>
        )}
      </div>
    </div>
  )
}
