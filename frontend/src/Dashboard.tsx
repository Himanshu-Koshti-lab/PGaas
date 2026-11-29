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

function cacheTone(pct: unknown) {
  if (typeof pct !== 'number') return 'dim'
  return pct >= 99 ? 'green' : pct >= 90 ? 'yellow' : 'red'
}

function DbCard({ d, info, selected, onSelect }: { d: Row; info: DashboardData; selected: boolean; onSelect: () => void }) {
  const name = String(d.name)
  const accessible = Boolean(d.accessible)
  const isPrimary = name === info.primary
  const open = info.open.includes(name)
  const conns = Number(d.connections ?? 0)
  return (
    <button
      className={`db-card${selected ? ' selected' : ''}${accessible ? '' : ' locked'}`}
      onClick={onSelect}
      disabled={!accessible}
      title={accessible ? `Open ${name}` : 'PGaas may not connect to this database'}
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
      {accessible && <div className="db-open">{selected ? 'viewing ▸' : 'open ▸'}</div>}
    </button>
  )
}

function bytes(n: number): string {
  const units = ['bytes', 'kB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  return `${i === 0 ? n : n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`
}

function ServerCard({ s, selected, onSelect }: { s: ServerSummary; selected: boolean; onSelect: () => void }) {
  const up = s.status === 'up'
  return (
    <button className={`db-card server-card${selected ? ' selected' : ''}${up ? '' : ' down'}`} onClick={onSelect}>
      <div className="db-card-head">
        <span className="db-name"><span className={up ? 'green' : 'red'}>●</span> {s.id}</span>
        <span className="badges">
          {s.primary && <span className="badge">PGaas home</span>}
          {selected && <span className="badge on">selected</span>}
          {!up && <span className="badge red">down</span>}
        </span>
      </div>
      <div className="db-meta dim">{s.address} · {s.database}{s.user ? ` · as ${s.user}` : ''}</div>
      {up ? (
        <dl className="db-stats">
          <dt>version</dt><dd>PostgreSQL {s.version}{s.in_recovery ? ' · replica' : ''}</dd>
          <dt>uptime</dt><dd>{s.uptime}</dd>
          <dt>connections</dt>
          <dd><span className="cyan">{bar(s.connections ?? 0, s.max_connections ?? 0, 10)}</span> {s.connections} / {s.max_connections}</dd>
          <dt>databases</dt><dd>{s.databases}</dd>
          <dt>size</dt><dd>{s.total_size}</dd>
          <dt>cache hit</dt><dd className={cacheTone(s.cache_hit_pct)}>{s.cache_hit_pct == null ? '—' : `${s.cache_hit_pct}%`}</dd>
          <dt>commits / rollbacks</dt><dd>{n(s.commits)} / <span className={Number(s.rollbacks) > 0 ? 'yellow' : ''}>{n(s.rollbacks)}</span></dd>
          <dt>deadlocks</dt><dd className={Number(s.deadlocks) > 0 ? 'red' : ''}>{n(s.deadlocks)}</dd>
        </dl>
      ) : (
        <pre className="red server-error">{s.error}</pre>
      )}
      <div className="db-open">{selected ? 'viewing ▸' : 'open ▸'}</div>
    </button>
  )
}

interface Props {
  server: string | undefined
  db: string | undefined
  onServer: (id: string) => void
  onDb: (name: string) => void
}

/**
 * Every Postgres server PGaas watches, then the databases on the selected one. Picking a server or
 * a database makes it what Info and Tables show.
 */
export function DashboardTab({ server, db, onServer, onDb }: Props) {
  const servers = useData(api.servers, [], 5_000)
  const detail = useData(() => api.dashboard(server), [server], 5_000)
  const list = servers.data ?? []
  const home = list.find((s) => s.primary)
  const currentServer = server ?? home?.id
  const up = list.filter((s) => s.status === 'up')
  const data = detail.data
  const currentDb = db ?? data?.primary
  return (
    <div className="tab-body">
      <Toolbar title="Dashboard" at={servers.at} onReload={() => { servers.reload(); detail.reload() }}>
        <span className="dim">every Postgres server PGaas watches · pick a server, then a database</span>
      </Toolbar>
      {servers.error && <pre className="red">error: {servers.error}</pre>}
      {servers.data && (
        <>
          <div className="stats">
            <Stat label="servers" value={<>{up.length} <span className="dim">/ {list.length} up</span></>}
              sub={list.length > up.length ? <span className="red">{list.length - up.length} down</span> : 'all responding'} />
            <Stat label="databases" value={up.reduce((a, s) => a + (s.databases ?? 0), 0)} sub="across all servers" />
            <Stat label="connections" value={up.reduce((a, s) => a + (s.connections ?? 0), 0)}
              sub={`of ${up.reduce((a, s) => a + (s.max_connections ?? 0), 0)} allowed`} />
            <Stat label="total size" value={bytes(up.reduce((a, s) => a + (s.total_bytes ?? 0), 0))} sub="databases PGaas may open" />
            <Stat label="versions" value={[...new Set(up.map((s) => s.version))].join(', ') || '—'} />
          </div>
          <h3>Servers</h3>
          <div className="db-grid">
            {list.map((s) => (
              <ServerCard key={s.id} s={s} selected={s.id === currentServer} onSelect={() => onServer(s.id)} />
            ))}
          </div>
        </>
      )}

      <h3>Databases on <span className="cyan">{currentServer ?? '…'}</span></h3>
      {detail.error && <pre className="red">error: {detail.error}</pre>}
      {data && (
        <div className="db-grid">
          {data.databases.map((d) => (
            <DbCard key={String(d.name)} d={d} info={data} selected={String(d.name) === currentDb} onSelect={() => onDb(String(d.name))} />
          ))}
        </div>
      )}
    </div>
  )
}
