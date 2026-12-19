import type { DashboardData, Scope } from './api'
import { TablesTab, Toolbar, type Target } from './Explorer'
import { ServerAndPool, Sessions, Settings, useInfo } from './Info'
import { LiveFlow } from './Flow'
import { Meter } from './Meter'
import { ReplicationDiagram } from './Replication'

const DB_ART = String.raw` .------.
(        )
|'------'|
|   DB   |
|        |
 '------'`

export type Section = 'server' | 'flow' | 'tables' | 'sessions' | 'settings'

/** Tabs under the overview, in order; the first one opens by default. */
export const SECTIONS: [Section, string][] = [
  ['server', 'Server & pool'],
  ['flow', 'Live flow'],
  ['tables', 'Tables'],
  ['sessions', 'Sessions'],
  ['settings', 'Settings'],
]

const n = (v: unknown) => (typeof v === 'number' ? v.toLocaleString() : String(v ?? '—'))

interface Props {
  scope: Scope
  name: string
  info: DashboardData | null
  selected: Target | null
  onSelect: (t: Target) => void
  /** The open tab, kept in the URL hash (#replication, #tables, …). */
  section: Section
  onSection: (s: Section) => void
}

/**
 * One database, opened by clicking its row: an overview on top (its facts, and beside them where it lives: leader → standby),
 * then one tab at a time: Server & pool, Live flow (apps → database → tables, WAL to standbys), Tables (schema and recent operations), Sessions, Settings.
 */
export function DatabasePage({ scope, name, info, selected, onSelect, section, onSection }: Props) {
  const live = useInfo(scope)
  const row = info?.databases.find((d) => String(d.name) === name)
  const conns = Number(row?.connections ?? 0)
  const label = SECTIONS.find(([id]) => id === section)?.[1]
  return (
    <div className="db-page-body">
      <section className="card db-hero">
        <pre className="db-art hero-art" aria-hidden="true">{DB_ART}</pre>
        <div className="hero-main">
          {row ? (
            <dl className="facts hero-facts">
              <div><dt>owner</dt><dd>{String(row.owner)}</dd></div>
              <div><dt>size</dt><dd>{String(row.size) || '—'}</dd></div>
              <div><dt>connections</dt><dd className="meter-cell"><Meter used={conns} max={info?.server.max_connections ?? 0} /> {conns}{Number(row.connection_limit) >= 0 ? ` / ${row.connection_limit}` : ''}</dd></div>
              <div><dt>cache hit</dt><dd>{row.cache_hit_pct == null ? '—' : `${row.cache_hit_pct}%`}</dd></div>
              <div><dt>encoding · temp used</dt><dd>{String(row.encoding)} · {String(row.temp_used)}</dd></div>
              <div><dt>commits / rollbacks</dt><dd>{n(row.commits)} / {n(row.rollbacks)}</dd></div>
              <div><dt>rows ins / upd / del</dt><dd>{n(row.rows_inserted)} / {n(row.rows_updated)} / {n(row.rows_deleted)}</dd></div>
              <div><dt>deadlocks</dt><dd className={Number(row.deadlocks) > 0 ? 'red' : ''}>{n(row.deadlocks)}</dd></div>
            </dl>
          ) : <p className="muted loading">reading database<span className="cursor" /></p>}
        </div>
        <div className="hero-repl">
          <div className="hero-repl-label">Replication</div>
          {info?.replication
            ? <ReplicationDiagram r={info.replication} db={name} />
            : <p className="muted loading">reading replication<span className="cursor" /></p>}
        </div>
      </section>

      <section className="card db-tabs-card">
        <nav className="db-tabs tabs" role="tablist" aria-label={`${name} sections`}>
          {SECTIONS.map(([id, text]) => (
            <button key={id} role="tab" aria-selected={section === id} className={section === id ? 'active' : ''}
              onClick={() => onSection(id)}>{text}</button>
          ))}
          <span className="spacer" />
          {section !== 'tables' && section !== 'flow' && <Toolbar at={live.pool.at} onReload={live.reload} />}
        </nav>
        <div className="card-body db-tab-body" role="tabpanel" aria-label={label}>
          {section === 'tables' && <>
            <p className="muted small tab-hint">Click a table for its columns, indexes and recent operations.</p>
            <TablesTab scope={scope} selected={selected} onSelect={onSelect} />
          </>}
          {section === 'sessions' && <>
            <p className="muted small tab-hint">Clients connected to {name}.</p>
            <Sessions info={live} />
          </>}
          {section === 'flow' && (
            <LiveFlow scope={scope} name={name} onSessions={() => onSection('sessions')} onTable={(t) => { onSelect(t); onSection('tables') }} />
          )}
          {section === 'server' && <ServerAndPool info={live} />}
          {section === 'settings' && <Settings info={live} />}
        </div>
      </section>
    </div>
  )
}
