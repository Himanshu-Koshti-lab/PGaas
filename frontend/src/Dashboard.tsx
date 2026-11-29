import type { ReactNode } from 'react'
import { api, type DashboardData, type Row } from './api'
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

/** Server overview and every database; picking one makes it the database the other tabs show. */
export function DashboardTab({ db, onSelect }: { db: string | undefined; onSelect: (name: string) => void }) {
  const { data, error, at, reload } = useData(api.dashboard, [], 5_000)
  const current = db ?? data?.primary
  const s = data?.server
  return (
    <div className="tab-body">
      <Toolbar title="Dashboard" at={at} onReload={reload}>
        <span className="dim">pick a database · Info and Tables then show it</span>
      </Toolbar>
      {error && <pre className="red">error: {error}</pre>}
      {data && s && (
        <>
          <div className="stats">
            <Stat label="server" value={`PostgreSQL ${s.version}`} sub={`${s.host}:${s.port} · ${s.in_recovery ? 'replica' : 'primary'}`} />
            <Stat label="uptime" value={s.uptime} />
            <Stat
              label="connections"
              value={<>{s.connections} <span className="dim">/ {s.max_connections}</span></>}
              sub={<span className="cyan">{bar(s.connections, s.max_connections, 16)}</span>}
            />
            <Stat label="databases" value={s.databases} sub={`${data.open.length} with a PGaas pool`} />
            <Stat label="total size" value={s.total_size} />
          </div>
          <h3>Databases</h3>
          <div className="db-grid">
            {data.databases.map((d) => (
              <DbCard key={String(d.name)} d={d} info={data} selected={String(d.name) === current} onSelect={() => onSelect(String(d.name))} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
