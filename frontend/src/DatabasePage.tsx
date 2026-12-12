import { useEffect, useRef, type ReactNode } from 'react'
import type { DashboardData, Scope } from './api'
import { TablesTab, Toolbar, type Target } from './Explorer'
import { ServerAndPool, Sessions, Settings, useInfo } from './Info'
import { Meter } from './Meter'
import { ReplicationDiagram } from './Replication'

const DB_ART = String.raw` .------.
(        )
|'------'|
|   DB   |
|        |
 '------'`

export type Section = 'overview' | 'replication' | 'tables' | 'sessions' | 'server' | 'settings'

const SECTIONS: [Section, string][] = [
  ['replication', 'Replication'],
  ['tables', 'Tables'],
  ['sessions', 'Sessions'],
  ['server', 'Server & pool'],
  ['settings', 'Settings'],
]

const n = (v: unknown) => (typeof v === 'number' ? v.toLocaleString() : String(v ?? '—'))

function Block({ id, title, aside, children }: { id: Section; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={`db-${id}`} className="card db-section">
      <div className="card-head">
        <span className="card-title">{title}</span>
        {aside}
      </div>
      <div className="card-body">{children}</div>
    </section>
  )
}

interface Props {
  scope: Scope
  name: string
  info: DashboardData | null
  selected: Target | null
  onSelect: (t: Target) => void
  onBack: () => void
  /** Scroll here on open (the #tables link of older versions lands on Tables). */
  start?: Section
}

/**
 * Everything about one database on one page, opened by clicking its card: an overview with its ASCII icon,
 * where it lives (leader and standby), its tables with schema and recent operations, sessions, server and
 * pool, and settings.
 */
export function DatabasePage({ scope, name, info, selected, onSelect, onBack, start }: Props) {
  const live = useInfo(scope)
  const row = info?.databases.find((d) => String(d.name) === name)
  const top = useRef<HTMLDivElement>(null)
  const go = (s: Section) => document.getElementById(`db-${s}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  useEffect(() => {
    if (start && start !== 'overview') setTimeout(() => go(start), 50)
    else top.current?.scrollIntoView({ block: 'start' })
  }, [name, start])

  const conns = Number(row?.connections ?? 0)
  return (
    <div className="db-page-body" ref={top}>
      <section id="db-overview" className="card db-hero">
        <pre className="db-art hero-art" aria-hidden="true">{DB_ART}</pre>
        <div className="hero-main">
          <div className="hero-title">
            <button className="act" onClick={onBack} title="Back to all databases (Esc)">← Databases</button>
            <h2>{name}</h2>
            {info && name === info.primary && <span className="tag">configured</span>}
          </div>
          {row ? (
            <dl className="facts hero-facts">
              <div><dt>owner</dt><dd>{String(row.owner)}</dd></div>
              <div><dt>size</dt><dd>{String(row.size) || '—'}</dd></div>
              <div><dt>connections</dt><dd className="meter-cell"><Meter used={conns} max={info?.server.max_connections ?? 0} /> {conns}{Number(row.connection_limit) >= 0 ? ` / ${row.connection_limit}` : ''}</dd></div>
              <div><dt>cache hit</dt><dd>{row.cache_hit_pct == null ? '—' : `${row.cache_hit_pct}%`}</dd></div>
              <div><dt>encoding</dt><dd>{String(row.encoding)}</dd></div>
              <div><dt>commits / rollbacks</dt><dd>{n(row.commits)} / {n(row.rollbacks)}</dd></div>
              <div><dt>rows ins / upd / del</dt><dd>{n(row.rows_inserted)} / {n(row.rows_updated)} / {n(row.rows_deleted)}</dd></div>
              <div><dt>deadlocks</dt><dd className={Number(row.deadlocks) > 0 ? 'red' : ''}>{n(row.deadlocks)}</dd></div>
            </dl>
          ) : <p className="muted loading">reading database<span className="cursor" /></p>}
        </div>
      </section>

      <nav className="db-nav" aria-label="Sections">
        {SECTIONS.map(([id, label]) => <button key={id} onClick={() => go(id)}>{label}</button>)}
        <span className="spacer" />
        <Toolbar at={live.pool.at} onReload={live.reload} />
      </nav>

      <Block id="replication" title="Replication" aside={<span className="muted small">where {name} lives</span>}>
        {info?.replication ? <ReplicationDiagram r={info.replication} db={name} /> : <p className="muted">reading replication<span className="cursor" /></p>}
      </Block>

      <Block id="tables" title="Tables" aside={<span className="muted small">click a table for its columns, indexes and recent operations</span>}>
        <TablesTab scope={scope} selected={selected} onSelect={onSelect} />
      </Block>

      <Block id="sessions" title="Sessions" aside={<span className="muted small">clients connected to {name}</span>}>
        <Sessions info={live} />
      </Block>

      <Block id="server" title="Server & pool">
        <ServerAndPool info={live} />
      </Block>

      <Block id="settings" title="Settings">
        <Settings info={live} />
      </Block>
    </div>
  )
}
