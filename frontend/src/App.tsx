import { useEffect, useState } from 'react'
import { api, type Status } from './api'
import { ConsoleTab } from './Console'
import { OpsTab, SchemaTab, TablesTab, type Target } from './Explorer'
import { bar } from './format'

type Tab = 'console' | 'tables' | 'schema' | 'ops'
const TABS: { id: Tab; label: string }[] = [
  { id: 'console', label: 'Console' },
  { id: 'tables', label: 'Tables' },
  { id: 'schema', label: 'Schema' },
  { id: 'ops', label: 'Recent ops' },
]

const POLL_MS = 3000

export default function App() {
  const [tab, setTab] = useState<Tab>(() => TABS.find((t) => `#${t.id}` === window.location.hash)?.id ?? 'console')
  const [selected, setSelected] = useState<Target | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [statusErr, setStatusErr] = useState<string | null>(null)

  // Status bar: PG name + pool, refreshed in the background.
  useEffect(() => {
    let alive = true
    const tick = () =>
      api.status()
        .then((s) => { if (alive) { setStatus(s); setStatusErr(null) } })
        .catch((e: Error) => { if (alive) setStatusErr(e.message) })
    tick()
    const t = setInterval(tick, POLL_MS)
    return () => { alive = false; clearInterval(t) }
  }, [])

  // Alt+1…4 switches tabs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const i = Number(e.key) - 1
      if (e.altKey && i >= 0 && i < TABS.length) { e.preventDefault(); setTab(TABS[i].id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Keep the URL hash in step, so each tab can be linked.
  useEffect(() => {
    window.history.replaceState(null, '', tab === 'console' ? window.location.pathname : `#${tab}`)
  }, [tab])

  const db = status?.server.database ?? '…'
  const p = status?.pool
  return (
    <div className="window">
      <div className="titlebar">
        <span className="dot r" /><span className="dot y" /><span className="dot g" />
        <span className="title">pgaas — {status ? `${status.server.user}@${status.server.host}:${status.server.port}/${db}` : 'connecting'}</span>
      </div>

      <nav className="tabbar">
        {TABS.map((t, i) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)} title={`Alt+${i + 1}`}>
            <span className="dim">{i + 1}:</span>{t.label}
            {(t.id === 'schema' || t.id === 'ops') && selected && <span className="dim"> · {selected.table}</span>}
          </button>
        ))}
      </nav>

      <div className="panel">
        {tab === 'console' && <ConsoleTab />}
        {tab === 'tables' && <TablesTab selected={selected} onSelect={setSelected} onOpen={(t) => { setSelected(t); setTab('schema') }} />}
        {tab === 'schema' && <SchemaTab selected={selected} onSelect={setSelected} />}
        {tab === 'ops' && <OpsTab selected={selected} />}
      </div>

      <div className="statusbar">
        <span className="seg seg-name">PGaas</span>
        {statusErr ? (
          <span className="seg red">● disconnected — {statusErr}</span>
        ) : status && p ? (
          <>
            <span className="seg">PG <b className="cyan">{db}</b></span>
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
