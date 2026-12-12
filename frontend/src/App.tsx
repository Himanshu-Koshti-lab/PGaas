import { useEffect, useState } from 'react'
import { api, auth, SIGNED_OUT, type DashboardData, type Me, type ServerSummary, type Status } from './api'
import { DashboardTab, type View } from './Dashboard'
import { DatabasePage, SECTIONS, type Section } from './DatabasePage'
import { type Target } from './Explorer'
import { Instances } from './Instances'
import { Login } from './Login'
import { Registry } from './Registry'
import { Account, Users } from './Users'
import { Meter } from './Meter'
import { Sidebar, type Panel } from './Sidebar'

const VIEWS: View[] = ['dashboard', 'info', ...SECTIONS.map(([id]) => id)]

const POLL_MS = 3000

/** Signs in first: the console is shown only to a signed-in user. */
export default function App() {
  // undefined: still asking the server; null: signed out.
  const [me, setMe] = useState<Me | null | undefined>(undefined)
  const [notice, setNotice] = useState<string>()

  useEffect(() => {
    auth.me().then(setMe).catch(() => setMe(null))
    const signedOut = () => { setMe(null); setNotice('Your session ended. Please sign in again.') }
    window.addEventListener(SIGNED_OUT, signedOut)
    return () => window.removeEventListener(SIGNED_OUT, signedOut)
  }, [])

  if (me === undefined) return <div className="login-screen"><p className="muted">connecting<span className="cursor" /></p></div>
  if (me === null) return <Login notice={notice} onLogin={(m) => { setNotice(undefined); setMe(m) }} />
  return <Console me={me} onSignOut={() => { void auth.logout().finally(() => { setNotice(undefined); setMe(null) }) }} />
}

/** Title and one-line description of each screen that replaces the console. */
const PANEL_TITLES: Record<Panel, [string, string] | null> = {
  console: null,
  instances: ['Managed databases', 'Admins create databases here; apps get theirs from the registry'],
  registry: ['Registry', 'Apps that may ask PGaas for a database, and their tokens'],
  users: ['Users', 'Logins and roles'],
  account: ['Account', 'Your password'],
}

function Console({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const admin = me.role === 'admin'
  // Environments offered for new databases; null while provisioning is off or for viewers.
  const [environments, setEnvironments] = useState<string[] | null>(null)
  // Managed databases, Users and Account replace the console while open.
  const [panel, setPanel] = useState<Panel>('console')
  const toggle = (p: Panel) => setPanel((open) => (open === p ? 'console' : p))
  // What the right pane shows: the databases, or Info / Tables for the selected database. Kept in the URL hash.
  const [tab, setTab] = useState<View>(() => VIEWS.find((v) => `#${v}` === window.location.hash) ?? 'dashboard')
  // Selected server and database; undefined = the configured ones. Kept in the URL as ?server=&db=.
  const [server, setServer] = useState<string | undefined>(() => new URLSearchParams(window.location.search).get('server') ?? undefined)
  const [db, setDb] = useState<string | undefined>(() => new URLSearchParams(window.location.search).get('db') ?? undefined)
  const [servers, setServers] = useState<ServerSummary[] | null>(null)
  const [dbs, setDbs] = useState<DashboardData | null>(null)
  const [selected, setSelected] = useState<Target | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [statusErr, setStatusErr] = useState<string | null>(null)

  useEffect(() => {
    if (!admin) return
    const controller = new AbortController()
    fetch('/api/instances/available', { signal: controller.signal, cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => setEnvironments(body?.environments ?? null))
      .catch(() => {})
    return () => controller.abort()
  }, [admin])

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

  const pickDb = (name: string, open?: View) => {
    const next = !dbs || name === dbs.primary ? undefined : name
    if (next !== db) { setDb(next); setSelected(null) }
    if (open) setTab(open)
  }

  // Follow #info / #tables when the hash changes (links, back and forward).
  useEffect(() => {
    const onHash = () => setTab(VIEWS.find((v) => `#${v}` === window.location.hash) ?? 'dashboard')
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // Esc goes back from Info / Tables to the databases.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target instanceof HTMLSelectElement) && !(e.target instanceof HTMLInputElement)) { setTab('dashboard'); setPanel('console') }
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
  const provisioning = admin && environments !== null
  const title = PANEL_TITLES[panel]
  return (
    <div className="shell">
      <Sidebar me={me} servers={servers} current={currentServer} panel={panel} provisioning={provisioning}
        onServer={(id) => { pickServer(id); setPanel('console'); setTab('dashboard') }}
        onPanel={toggle} onSignOut={onSignOut} />

      <main className="workspace">
        <header className="topbar">
          {title ? (
            <div className="crumbs">
              <button className="crumb-root" onClick={() => setPanel('console')}>{panel === 'account' ? me.username : 'Admin'}</button>
              <span className="crumb-sep">/</span>
              <h1>{title[0]}</h1>
              <span className="crumb-note">{title[1]}</span>
            </div>
          ) : (
            <div className="crumbs" aria-label="Where you are">
              <button className="crumb-root" onClick={() => setTab('dashboard')}>{currentServer || '…'}</button>
              <span className="crumb-sep">/</span>
              <h1>{current || '…'}</h1>
              {dbs && current === dbs.primary && <span className="tag">configured</span>}
            </div>
          )}
          <span className="spacer" />
          {!title && (
            <label className="toggle">
              Database
              <select value={current} onChange={(e) => pickDb(e.target.value)}>
                {!dbs && <option value="">…</option>}
                {dbs?.databases.filter((d) => d.accessible).map((d) => (
                  <option key={String(d.name)} value={String(d.name)}>{String(d.name)}</option>
                ))}
              </select>
            </label>
          )}
        </header>

        {!title && (
          <nav className="view-tabs tabs" aria-label="Views">
            <button className={tab === 'dashboard' ? 'active' : ''} onClick={() => setTab('dashboard')}>Databases</button>
            <button className={tab !== 'dashboard' ? 'active' : ''} onClick={() => { if (tab === 'dashboard') setTab('replication') }} title="Replication, tables, sessions and settings">
              {current || 'Database'}
            </button>
          </nav>
        )}

        <div className="content">
          {panel === 'instances' ? <Instances me={me} environments={environments ?? []} />
            : panel === 'registry' ? <Registry />
            : panel === 'users' ? <Users me={me} />
            : panel === 'account' ? <Account me={me} />
            : <DashboardTab server={server} db={db} view={tab} onDb={(name) => pickDb(name)} onView={setTab}
            detail={(info) => (
              <DatabasePage key={viewKey} scope={scope} name={current} info={info} selected={selected} onSelect={setSelected}
                onBack={() => setTab('dashboard')}
                section={tab === 'dashboard' || tab === 'info' ? 'replication' : tab} onSection={(s: Section) => setTab(s)} />
            )} />}
        </div>

        <footer className="statusbar">
          {statusErr ? (
            <span className="seg bad-text"><span className="dot bad" /> disconnected: {statusErr}</span>
          ) : status && p ? (
            <>
              <span className="seg"><span className="live-dot" /> connected</span>
              <span className="seg"><b>{currentServer}</b> / <b>{dbName}</b></span>
              <span className="seg">PostgreSQL {status.server.version}</span>
              <span className="seg">pool <b>{p.name}</b> <Meter used={p.active} max={p.maximumPoolSize} /> active {p.active} · idle {p.idle} · total {p.total}/{p.maximumPoolSize}{p.waiting ? <span className="bad-text"> · waiting {p.waiting}</span> : null}</span>
              <span className="seg">{p.readOnly ? 'read-only' : 'read-write'}</span>
            </>
          ) : (
            <span className="seg muted">connecting…</span>
          )}
        </footer>
      </main>
    </div>
  )
}
