import { useEffect, useState } from 'react'
import { api, type DashboardData, type ServerSummary, type Status } from './api'
import { DashboardTab } from './Dashboard'
import { InfoTab } from './Info'
import { TablesTab, type Target } from './Explorer'
import { bar } from './format'

type Tab = 'dashboard' | 'info' | 'tables'
const TABS: { id: Tab; label: string }[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'info', label: 'Info' },
  { id: 'tables', label: 'Tables' },
]

const POLL_MS = 3000

export default function App() {
  const [tab, setTab] = useState<Tab>(() => TABS.find((t) => `#${t.id}` === window.location.hash)?.id ?? 'dashboard')
  // Selected server and database; undefined = the configured ones. Kept in the URL as ?server=&db=.
  const [server, setServer] = useState<string | undefined>(() => new URLSearchParams(window.location.search).get('server') ?? undefined)
  const [db, setDb] = useState<string | undefined>(() => new URLSearchParams(window.location.search).get('db') ?? undefined)
  const [servers, setServers] = useState<ServerSummary[] | null>(null)
  const [dbs, setDbs] = useState<DashboardData | null>(null)
  const [selected, setSelected] = useState<Target | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [statusErr, setStatusErr] = useState<string | null>(null)

  // Server list for the selector.
  useEffect(() => {
    const load = () => api.servers().then(setServers).catch(() => {})
    load()
    const t = setInterval(load, 15_000)
    return () => clearInterval(t)
  }, [])

  // Database list of the selected server, for the selector.
  useEffect(() => {
    let alive = true
    setDbs(null)
    const load = () => api.dashboard(server).then((d) => { if (alive) setDbs(d) }).catch(() => {})
    load()
    const t = setInterval(load, 15_000)
    return () => { alive = false; clearInterval(t) }
  }, [server])

  // Status bar: PG name + pool of the selected database, refreshed in the background.
  useEffect(() => {
    let alive = true
    setStatus(null)
    const tick = () =>
      api.status({ server, db })
        .then((s) => { if (alive) { setStatus(s); setStatusErr(null) } })
        .catch((e: Error) => { if (alive) setStatusErr(e.message) })
    tick()
    const t = setInterval(tick, POLL_MS)
    return () => { alive = false; clearInterval(t) }
  }, [server, db])

  const home = servers?.find((s) => s.primary)?.id
  const pickServer = (id: string) => {
    const next = id === home ? undefined : id
    if (next !== server) { setServer(next); setDb(undefined); setSelected(null) }
  }

  const pickDb = (name: string, open?: Tab) => {
    const next = !dbs || name === dbs.primary ? undefined : name
    if (next !== db) { setDb(next); setSelected(null) }
    if (open) setTab(open)
  }

  // Alt+1…3 switches tabs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const i = Number(e.key) - 1
      if (e.altKey && i >= 0 && i < TABS.length) { e.preventDefault(); setTab(TABS[i].id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Keep the URL in step (?server=…&db=…#tab), so each view can be linked.
  useEffect(() => {
    const q = new URLSearchParams()
    if (server) q.set('server', server)
    if (db) q.set('db', db)
    window.history.replaceState(null, '', `${window.location.pathname}${q.size ? `?${q}` : ''}${tab === 'dashboard' ? '' : `#${tab}`}`)
  }, [tab, server, db])

  const dbName = status?.server.database ?? db ?? dbs?.primary ?? '…'
  const current = db ?? dbs?.primary ?? ''
  const currentServer = server ?? home ?? ''
  const scope = { server, db }
  const viewKey = `${currentServer}/${current}`
  const p = status?.pool
  return (
    <div className="window">
      <header className="titlebar">
        <span className="lights" aria-hidden="true"><i /><i /><i /></span>
        <span className="titlebar-text">
          <b className="green">{status?.server.user ?? 'pgaas'}</b><span className="dim">@</span><b className="cyan">{currentServer || '…'}</b>
          <span className="dim">:</span><span className="blue">~/{dbName}</span>
          <span className="dim"> — PGaas</span>
        </span>
        <span className="titlebar-ro" title="Every connection is read-only">read-only</span>
      </header>
      <nav className="tabbar">
        {TABS.map((t, i) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)} title={`Alt+${i + 1}`}
            aria-current={tab === t.id ? 'page' : undefined}>
            <span className="dim">{i + 1}:</span>{t.label}<span className="tab-flag">{tab === t.id ? '*' : ' '}</span>
          </button>
        ))}
        <label className="db-select">
          <span className="dim">server</span>
          <select value={currentServer} onChange={(e) => pickServer(e.target.value)}>
            {!servers && <option value="">…</option>}
            {servers?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id}{s.status === 'down' ? ' — down' : ''}
              </option>
            ))}
          </select>
          <span className="dim">database</span>
          <select value={current} onChange={(e) => pickDb(e.target.value)}>
            {!dbs && <option value="">…</option>}
            {dbs?.databases.map((d) => (
              <option key={String(d.name)} value={String(d.name)} disabled={!d.accessible}>
                {String(d.name)}{d.name === dbs.primary ? ' (configured)' : ''}{d.accessible ? '' : ' — no access'}
              </option>
            ))}
          </select>
        </label>
      </nav>

      <div className="panel">
        {tab === 'dashboard' && <DashboardTab server={server} db={db} onServer={pickServer} onDb={(name) => pickDb(name, 'info')} />}
        {tab === 'info' && <InfoTab key={viewKey} scope={scope} />}
        {tab === 'tables' && <TablesTab key={viewKey} scope={scope} selected={selected} onSelect={setSelected} />}
      </div>

      <div className="statusbar">
        <span className="seg seg-name">PGaas</span>
        {statusErr ? (
          <span className="seg red">● disconnected — {statusErr}</span>
        ) : status && p ? (
          <>
            <span className="seg">server <b className="cyan">{currentServer}</b></span>
            <span className="seg">PG <b className="cyan">{dbName}</b></span>
            <span className="seg">v{status.server.version}</span>
            <span className="seg">pool <b>{p.name}</b> {bar(p.active, p.maximumPoolSize, 10)} active {p.active} · idle {p.idle} · total {p.total}/{p.maximumPoolSize}{p.waiting ? <span className="red"> · waiting {p.waiting}</span> : null}</span>
            <span className="seg">{p.readOnly ? 'RO' : 'RW'}</span>
            <span className="seg green right">● connected</span>
          </>
        ) : (
          <span className="seg dim">connecting…</span>
        )}
      </div>
    </div>
  )
}
