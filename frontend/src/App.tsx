import { useEffect, useState } from 'react'
import { api, type DashboardData, type Status } from './api'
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
  // Selected database; undefined = the configured one. Kept in the URL as ?db=.
  const [db, setDb] = useState<string | undefined>(() => new URLSearchParams(window.location.search).get('db') ?? undefined)
  const [dbs, setDbs] = useState<DashboardData | null>(null)
  const [selected, setSelected] = useState<Target | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [statusErr, setStatusErr] = useState<string | null>(null)

  // Database list for the selector.
  useEffect(() => {
    const load = () => api.dashboard().then(setDbs).catch(() => {})
    load()
    const t = setInterval(load, 15_000)
    return () => clearInterval(t)
  }, [])

  // Status bar: PG name + pool of the selected database, refreshed in the background.
  useEffect(() => {
    let alive = true
    setStatus(null)
    const tick = () =>
      api.status(db)
        .then((s) => { if (alive) { setStatus(s); setStatusErr(null) } })
        .catch((e: Error) => { if (alive) setStatusErr(e.message) })
    tick()
    const t = setInterval(tick, POLL_MS)
    return () => { alive = false; clearInterval(t) }
  }, [db])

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

  // Keep the URL in step (?db=…#tab), so each view can be linked.
  useEffect(() => {
    const q = db ? `?db=${encodeURIComponent(db)}` : ''
    window.history.replaceState(null, '', `${window.location.pathname}${q}${tab === 'dashboard' ? '' : `#${tab}`}`)
  }, [tab, db])

  const dbName = status?.server.database ?? db ?? dbs?.primary ?? '…'
  const current = db ?? dbs?.primary ?? ''
  const p = status?.pool
  return (
    <div className="window">
      <nav className="tabbar">
        {TABS.map((t, i) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)} title={`Alt+${i + 1}`}>
            <span className="dim">{i + 1}:</span>{t.label}
          </button>
        ))}
        <label className="db-select">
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
        {tab === 'dashboard' && <DashboardTab db={db} onSelect={(name) => pickDb(name, 'info')} />}
        {tab === 'info' && <InfoTab key={current} db={db} />}
        {tab === 'tables' && <TablesTab key={current} db={db} selected={selected} onSelect={setSelected} />}
      </div>

      <div className="statusbar">
        <span className="seg seg-name">PGaas</span>
        {statusErr ? (
          <span className="seg red">● disconnected — {statusErr}</span>
        ) : status && p ? (
          <>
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
