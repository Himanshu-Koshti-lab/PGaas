import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { api, type DashboardData, type Me, type Row, type ServerSummary } from './api'
import { DataGrid, type Column } from './DataGrid'
import { Toolbar, useData } from './Explorer'
import { ReplicationSummary } from './Replication'
import type { Section } from './DatabasePage'
import { CreatePanel, FILTERS, ItemDetail, Pill, RegistryChip, RegistryNote, RegistryProblems, needsAttention, useManaged, when, type Filter, type Item, type Managed } from './Managed'
import { Meter } from './Meter'

const n = (v: unknown) => (typeof v === 'number' ? v.toLocaleString() : String(v ?? '—'))

/** The Databases list, or one database's tab (#server, #tables, …); older #info and #replication links open Server & pool. */
export type View = 'dashboard' | 'info' | 'replication' | Section

function cacheTone(pct: unknown) {
  if (typeof pct !== 'number') return 'dim'
  return pct >= 99 ? 'green' : pct >= 90 ? 'yellow' : 'red'
}

/** One number in the top bar: a small label over its value. */
function Stat({ label, children, title }: { label: string; children: ReactNode; title?: string }) {
  return (
    <span className="hstat" title={title}>
      <span className="hstat-label">{label}</span>
      <span className="hstat-value">{children}</span>
    </span>
  )
}

/** The selected server's numbers, in the top bar next to the server picker (databases list only). */
function ServerStats({ s, shown, hidden }: { s: ServerSummary; shown: number; hidden: number }) {
  if (s.status !== 'up') return <span className="hstats"><span className="bad-text">server down</span></span>
  const conns = s.connections ?? 0
  const max = s.max_connections ?? 0
  return (
    <span className="hstats" aria-label="Server numbers">
      <Stat label="connections" title={`${conns} of ${max} connections in use`}><Meter used={conns} max={max} />{conns}<span className="faint">/{max}</span></Stat>
      <Stat label="databases" title={hidden > 0 ? `${hidden} more that PGaas's login may not connect to` : 'all visible'}>{shown}{hidden > 0 && <span className="faint"> +{hidden}</span>}</Stat>
      <Stat label="size">{s.total_size ?? '—'}</Stat>
      <Stat label="cache hit"><span className={cacheTone(s.cache_hit_pct)}>{s.cache_hit_pct == null ? '—' : `${s.cache_hit_pct}%`}</span></Stat>
      <Stat label="commits" title={`${n(s.rollbacks)} rollbacks · ${n(s.deadlocks)} deadlocks`}>
        {n(s.commits)}
        {Number(s.rollbacks) > 0 && <span className="yellow small"> {n(s.rollbacks)} rb</span>}
        {Number(s.deadlocks) > 0 && <span className="red small"> {n(s.deadlocks)} dl</span>}
      </Stat>
    </span>
  )
}

/** Where the server is, in the status bar: address, version, uptime; replication on the databases list (a database page has its own). */
function ServerBar({ s, info, replication }: { s: ServerSummary; info: DashboardData | null; replication: boolean }) {
  if (s.status !== 'up') return <span className="seg bad-text"><span className="dot bad" /> {s.address} down</span>
  return (
    <>
      <span className="seg" title={`PostgreSQL ${s.version}, read as ${s.user}`}>
        {s.address} · PG {String(s.version ?? '').split(' ')[0]}{s.in_recovery ? ' (replica)' : ''} · up {s.uptime}
      </span>
      {replication && info?.replication && <span className="seg"><ReplicationSummary r={info.replication} /></span>}
    </>
  )
}

/** The managed database behind a row, when PGaas manages it (admins with provisioning on, home server only). */
const itemOf = (d: Row) => d._item as Item | undefined
/** A row for a managed database the server does not show (not created yet, still provisioning, or no access). */
const missing = (d: Row) => d._missing === true

/**
 * Columns of the databases table; every database is one row, so labels are said once in the header. With `managed`,
 * also who manages it (registry app or admin), its status, token and delivery, and a toggle for its settings.
 */
function columns(info: DashboardData, managed: Managed | null, open: string | null, onToggle: (db: string) => void): Column[] {
  const dash = <span className="faint">—</span>
  const two = (top: ReactNode, sub?: ReactNode) => <span className="cell2"><span className="c-top">{top}</span>{sub ? <span className="c-sub">{sub}</span> : null}</span>
  const cols: Column[] = [
    {
      key: 'name', label: 'database', render: (d) => {
        const name = String(d.name)
        const item = itemOf(d)
        const tags = <>
          {name === info.primary && <span className="tag">configured</span>}
          {name !== info.primary && info.open.includes(name) && <span className="tag">pool open</span>}
          {missing(d) && <span className="tag faint" title="PGaas manages it, but this server does not list it for PGaas's login (managed databases on another cluster, or no CONNECT for the monitor role)">
            {!item?.instance ? 'not created yet' : item.status === 'Ready' ? 'not listed here' : 'being created'}
          </span>}
        </>
        const sub: ReactNode[] = []
        if (item?.source === 'registry') sub.push(<span key="s">{item.app}{item.env ? `/${item.env}` : ''}</span>)
        else if (item) sub.push(<span key="s" title={`created by ${item.createdBy}`}>by {item.createdBy}</span>)
        if (!missing(d) && d.owner !== d.name) sub.push(<span key="o">owner {String(d.owner)}</span>)
        return two(<><span className="db-name">{name}</span>{tags}</>, sub.length ? sub : null)
      },
    },
  ]
  if (managed) {
    cols.push({
      key: 'managed_status', label: 'status', render: (d) => {
        const i = itemOf(d)
        if (!i) return <span className="faint">not managed</span>
        const e = i.entry
        return two(<Pill value={i.status} empty="not asked yet" />, e && <>
          {e.tokenIssuedAt
            ? <span title={`token issued ${when(e.tokenIssuedAt)} by ${e.tokenIssuedBy}`}>token ✓</span>
            : <span className="warn-text" title="no token: the app can't ask for its database yet">no token</span>}
          <span className={e.delivery && e.delivery !== 'Delivered' ? 'warn-text' : undefined}>{String(e.delivery ?? '').toLowerCase() || 'not delivered'}</span>
        </>)
      },
    })
  }
  cols.push(
    { key: 'size', align: 'right', sortKey: 'size_bytes', render: (d) => (missing(d) ? dash : String(d.size ?? '') || '—') },
    {
      key: 'connections', align: 'right', render: (d) => {
        if (missing(d)) return dash
        const c = Number(d.connections ?? 0)
        const limit = Number(d.connection_limit)
        return <span className="meter-cell"><Meter used={c} max={limit >= 0 ? limit : info.server.max_connections} /><span className="num">{c}{limit >= 0 ? ` / ${limit}` : ''}</span></span>
      },
    },
    { key: 'cache_hit_pct', label: 'cache hit', align: 'right', render: (d) => (missing(d) ? dash : <span className={cacheTone(d.cache_hit_pct)}>{d.cache_hit_pct == null ? '—' : `${d.cache_hit_pct}%`}</span>) },
    {
      key: 'commits', label: 'activity', align: 'right', render: (d) => missing(d) ? dash : two(n(d.commits),
        (Number(d.rollbacks) > 0 || Number(d.deadlocks) > 0) && <>
          {Number(d.rollbacks) > 0 && <span className="yellow">{n(d.rollbacks)} rollb.</span>}
          {Number(d.deadlocks) > 0 && <span className="red">{n(d.deadlocks)} deadl.</span>}
        </>),
    },
    {
      key: 'rows_inserted', label: 'rows ins / upd / del', align: 'right', render: (d) => (missing(d) ? dash
        : <span className="muted">{n(d.rows_inserted)}<span className="faint"> / </span>{n(d.rows_updated)}<span className="faint"> / </span>{n(d.rows_deleted)}</span>),
    },
    {
      key: 'open', label: '', align: 'right', render: (d) => {
        const name = String(d.name)
        const isOpen = open === name
        return (
          <span className="row-actions">
            {managed && itemOf(d) && (
              <button className={`mini manage-btn${isOpen ? ' on' : ''}`} aria-expanded={isOpen}
                title="Connection, token, delivery, wipe and delete"
                onClick={(ev) => { ev.stopPropagation(); onToggle(name) }}>
                manage <span className={`chev${isOpen ? ' open' : ''}`} aria-hidden="true">›</span>
              </button>
            )}
            {!missing(d) && <span className="row-go" aria-hidden="true">→</span>}
          </span>
        )
      },
    },
  )
  return cols
}

interface Props {
  me: Me
  /** Environments for new databases; null while provisioning is off or for viewers. */
  environments: string[] | null
  /** Admins: open Users (logins and roles). */
  onUsers?: () => void
  /** A place in the status bar for the registry segment. */
  footer?: HTMLElement | null
  /** A place in the top bar for the server's numbers (null: not shown). */
  header?: HTMLElement | null
  /** A place at the start of the status bar for where the server is. */
  serverBar?: HTMLElement | null
  server: string | undefined
  db: string | undefined
  view: View
  onDb: (name: string) => void
  onView: (view: View) => void
  /** The open database's page, shown instead of the databases list. */
  detail: (info: DashboardData | null) => ReactNode
}

/** The selected server (header + its databases as one sortable table), or one database's page. */
export function DashboardTab({ me, environments, onUsers, footer, header, serverBar, server, db, view, onDb, onView, detail: viewBody }: Props) {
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

  // PGaas creates databases on its home server: managed ones are shown there, joined on the database name.
  const manages = me.role === 'admin' && environments !== null && !!current?.primary
  const managed = useManaged(manages)
  const m = manages ? managed : null
  const [open, setOpen] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const toggle = (name: string) => setOpen((o) => (o === name ? null : name))

  // Every database the server shows, plus managed ones it does not (yet), each with its managed item.
  const rows: Row[] = visible.map((d) => {
    const item = m?.byDb.get(String(d.name))
    return item ? { ...d, _item: item, managed_source: item.source, managed_status: item.status ?? '' } : d
  })
  const listed = new Set(visible.map((d) => String(d.name)))
  for (const item of m?.items ?? []) {
    if (!listed.has(item.database)) rows.push({ name: item.database, _item: item, _missing: true, managed_source: item.source, managed_status: item.status ?? '' })
  }
  const counts: Record<Filter, number> = {
    all: rows.length,
    registry: m?.items?.filter((i) => i.source === 'registry').length ?? 0,
    admin: m?.items?.filter((i) => i.source === 'admin').length ?? 0,
    attention: m?.items?.filter(needsAttention).length ?? 0,
  }
  const q = query.trim().toLowerCase()
  const shown = rows.filter((d) => {
    const i = itemOf(d)
    if (filter !== 'all' && (!i || (filter === 'attention' ? !needsAttention(i) : i.source !== filter))) return false
    return !q || [String(d.name), String(d.owner ?? ''), i?.app, i?.env, i?.createdBy].some((v) => v?.toLowerCase().includes(q))
  })

  const registryChip = m && footer ? createPortal(<RegistryChip view={m.registry} pending={m.pending} onSync={m.sync} />, footer) : null

  const serverChip = current && serverBar ? createPortal(<ServerBar s={current} info={dbs} replication={view === 'dashboard'} />, serverBar) : null
  const statsChip = current && header && (view === 'dashboard' || isDown) ? createPortal(<ServerStats s={current} shown={visible.length} hidden={hidden} />, header) : null

  if (view !== 'dashboard' && !isDown) return <section className="db-page">{viewBody(dbs)}{registryChip}{serverChip}</section>

  return (
    <div className="dash">
      {registryChip}
      {servers.error && <div className="banner bad">{servers.error}</div>}
      {!servers.data && !servers.error && <p className="muted loading">connecting to servers<span className="cursor" /></p>}
      {serverChip}{statsChip}
      {isDown && current && <div role="alert" className="banner bad">PGaas can't reach {current.id} ({current.address}): {current.error}</div>}

      {!isDown && current && (
        <>
          <div className="managed-bar">
            {m && (
              <div className="seg-toggle" role="tablist" aria-label="Filter">
                {FILTERS.map(([id, text]) => (
                  <button key={id} role="tab" aria-selected={filter === id} className={filter === id ? 'on' : ''} onClick={() => setFilter(id)}>
                    {text} <span className={`count${id === 'attention' && counts.attention > 0 ? ' warn' : ''}`}>{counts[id]}</span>
                  </button>
                ))}
              </div>
            )}
            <input className="search" type="search" placeholder={m ? 'search database, app, env, owner…' : 'search database, owner…'} value={query} onChange={(e) => setQuery(e.target.value)} />
            <span className="spacer" />
            <Toolbar at={detail.at} onReload={() => { servers.reload(); detail.reload() }} />
            {onUsers && <button onClick={onUsers} title="Logins and roles">◉ Users</button>}
            {m && <button className="primary" onClick={() => setCreating((c) => !c)} aria-expanded={creating}>{creating ? '× Cancel' : '+ New database'}</button>}
          </div>
          {m && creating && <CreatePanel me={me} environments={environments ?? []} pending={m.pending} run={m.run}
            onCreated={(name) => { setCreating(false); setOpen(name); setFilter('all'); setQuery('') }} />}
          {m && <RegistryProblems view={m.registry} />}
          {m?.loadError && <div className="banner bad">{m.loadError}</div>}
          {m?.error && <div role="alert" className="banner bad">{m.error}</div>}
          {m?.notice && <div role="status" className="banner ok">{m.notice}</div>}
          {detail.error && <div className="banner bad">{detail.error}</div>}
          {!dbs && !detail.error && <p className="muted loading">reading databases<span className="cursor" /></p>}
          {dbs && (
            <DataGrid columns={columns(dbs, m, open, toggle)} rows={shown} rowKey={(d: Row) => String(d.name)}
              selected={currentDb ?? null} footer={false}
              empty={rows.length ? 'Nothing matches.' : m ? 'No databases yet. Create one, or add an app to registry/databases.json by pull request.' : '(no databases PGaas may open)'}
              rowClass={(d) => (missing(d) ? 'row-missing' : '')}
              detail={(d) => {
                const item = itemOf(d)
                return m && item && open === String(d.name)
                  ? <ItemDetail item={item} pending={m.pending} run={m.run} onGone={() => setOpen(null)} />
                  : null
              }}
              onSelect={(d) => (missing(d) ? toggle(String(d.name)) : (onDb(String(d.name)), onView('server')))} />
          )}
          {m && <RegistryNote />}
        </>
      )}
    </div>
  )
}
