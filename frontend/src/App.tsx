import { useEffect, useRef, useState } from 'react'
import { api, auth, SIGNED_OUT, type DashboardData, type Me, type ServerSummary, type Status } from './api'
import { DashboardTab, type View } from './Dashboard'
import { DatabasePage, SECTIONS, type Section } from './DatabasePage'
import { type Target } from './Explorer'
import { Login } from './Login'
import { About } from './About'
import { Account, Users } from './Users'
import { Meter } from './Meter'
import { UserMenu } from './UserMenu'
import { ServerPicker } from './ServerPicker'
import { ConnectionMap } from './ConnectionMap'

/** What replaces the console while open: Users (admins), your Account, or About. */
type Panel = 'console' | 'users' | 'account' | 'about' | 'map'

const VIEWS: View[] = ['dashboard', ...SECTIONS.map(([id]) => id)]

/** The view in the URL hash; older #info, #replication and #sessions links open Server & pool, which holds what they showed. */
function viewFromHash(): View {
  const h = window.location.hash.slice(1)
  if (h === 'info' || h === 'replication' || h === 'sessions') return 'server'
  return VIEWS.find((v) => v === h) ?? 'dashboard'
}

/** #users, #account, #about and #map open those screens instead of the console. */
function panelFromHash(): Panel {
  const h = window.location.hash.slice(1)
  return h === 'users' || h === 'account' || h === 'about' || h === 'map' ? h : 'console'
}

const param = (name: string) => new URLSearchParams(window.location.search).get(name) ?? undefined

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
  users: ['Users', 'Logins and roles'],
  account: ['Account', 'Your password'],
  about: ['About', 'Connect your app to PGaas'],
  map: ['Map', 'Who is connected, standbys and status'],
}

function Console({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const admin = me.role === 'admin'
  // Environments offered for new databases; null while provisioning is off or for viewers.
  const [environments, setEnvironments] = useState<string[] | null>(null)
  // Users and Account replace the console while open.
  const [panel, setPanel] = useState<Panel>(() => panelFromHash())
  const toggle = (p: Panel) => setPanel((open) => (open === p ? 'console' : p))
  // What the right pane shows: the databases, or Info / Tables for the selected database. Kept in the URL hash.
  const [tab, setTab] = useState<View>(() => viewFromHash())
  // Selected server and database; undefined = the configured ones. Kept in the URL as ?server=&db=.
  const [server, setServer] = useState<string | undefined>(() => param('server'))
  const [db, setDb] = useState<string | undefined>(() => param('db'))
  const [servers, setServers] = useState<ServerSummary[] | null>(null)
  const [dbs, setDbs] = useState<DashboardData | null>(null)
  const [selected, setSelected] = useState<Target | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [statusErr, setStatusErr] = useState<string | null>(null)
  // Where the dashboard puts its registry segment in the status bar.
  const [footerSlot, setFooterSlot] = useState<HTMLSpanElement | null>(null)
  // Where the dashboard puts the server's numbers (top bar) and its details (status bar).
  const [headerSlot, setHeaderSlot] = useState<HTMLSpanElement | null>(null)
  const [serverSlot, setServerSlot] = useState<HTMLSpanElement | null>(null)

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

  // Back / forward (and #links): show the view, server, database and screen the URL names.
  useEffect(() => {
    const onNav = () => {
      setTab(viewFromHash())
      setPanel(panelFromHash())
      setServer(param('server'))
      setDb(param('db'))
      setSelected(null)
    }
    window.addEventListener('popstate', onNav)
    window.addEventListener('hashchange', onNav)
    return () => {
      window.removeEventListener('popstate', onNav)
      window.removeEventListener('hashchange', onNav)
    }
  }, [])

  // Esc goes back from Info / Tables to the databases.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target instanceof HTMLSelectElement) && !(e.target instanceof HTMLInputElement)) { setTab('dashboard'); setPanel('console') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Keep the URL in step (?server=…&db=…#tab, #users, #account, #about), so each view can be linked. Each move adds a
  // history entry, so the browser's Back returns to the previous view instead of leaving PGaas.
  const firstUrl = useRef(true)
  useEffect(() => {
    const q = new URLSearchParams()
    if (server) q.set('server', server)
    if (db) q.set('db', db)
    const hash = panel !== 'console' ? panel : tab === 'dashboard' ? '' : tab
    const url = `${window.location.pathname}${q.size ? `?${q}` : ''}${hash ? `#${hash}` : ''}`
    if (url === `${window.location.pathname}${window.location.search}${window.location.hash}`) return
    // The first fix-up (e.g. an old #sessions link becoming #server) replaces the entry rather than adding one.
    if (firstUrl.current) window.history.replaceState(null, '', url)
    else window.history.pushState(null, '', url)
  }, [tab, server, db, panel])
  useEffect(() => { firstUrl.current = false }, [])

  const dbName = status?.server.database ?? db ?? dbs?.primary ?? '…'
  const current = db ?? dbs?.primary ?? ''
  const currentServer = server ?? home ?? ''
  const scope = { server, db }
  const viewKey = `${currentServer}/${current}`
  const p = status?.pool
  const title = PANEL_TITLES[panel]
  const onDbPage = !title && tab !== 'dashboard'
  return (
    <div className="shell">
      <main className="workspace">
        <header className="topbar">
          <button className="brand" onClick={() => { setPanel('console'); setTab('dashboard') }} title="PGaas: back to the databases">
            <img src="/favicon.svg" alt="" width={28} height={28} />
            <span className="brand-text">
              <span className="brand-title">PGaas</span>
              <span className="brand-sub">Postgres as a Service</span>
            </span>
          </button>
          <ServerPicker servers={servers} current={currentServer}
            onServer={(id) => { pickServer(id); if (panel !== 'map') { setPanel('console'); setTab('dashboard') } }} />
          {title ? (
            <div className="crumbs">
              <button className="crumb-root" onClick={() => setPanel('console')} title="Back to the databases (Esc)">← databases</button>
              <span className="crumb-sep">/</span>
              <h1>{title[0]}</h1>
              <span className="crumb-note">{title[1]}</span>
            </div>
          ) : onDbPage ? (
            <div className="crumbs" aria-label="Where you are">
              <button className="crumb-root" onClick={() => setTab('dashboard')} title="Back to the databases (Esc)">← databases</button>
              <span className="crumb-sep">/</span>
              <h1>{current || '…'}</h1>
              {dbs && current === dbs.primary && <span className="tag">configured</span>}
            </div>
          ) : null}
          <span className="sb-slot" ref={setHeaderSlot} />
          <span className="spacer" />
          {onDbPage && (
            <label className="toggle">
              Switch to
              <select value={current} onChange={(e) => pickDb(e.target.value)}>
                {!dbs && <option value="">…</option>}
                {dbs?.databases.filter((d) => d.accessible).map((d) => (
                  <option key={String(d.name)} value={String(d.name)}>{String(d.name)}</option>
                ))}
              </select>
            </label>
          )}
          <button className={`about-btn${panel === 'map' ? ' active' : ''}`} onClick={() => toggle('map')}
            aria-pressed={panel === 'map'} title="Map: which apps are connected to which database, the standbys and their status">⇶ Map</button>
          <button className={`about-btn${panel === 'about' ? ' active' : ''}`} onClick={() => toggle('about')}
            aria-pressed={panel === 'about'} title="About PGaas: how to connect your app to its database">ⓘ About</button>
          <UserMenu me={me} onAccount={() => setPanel('account')} onSignOut={onSignOut} />
        </header>

        <div className={`content${panel === 'map' ? ' full-bleed' : ''}`}>
          {panel === 'map' ? <ConnectionMap server={server} onDb={(name) => { setPanel('console'); pickDb(name, 'server') }} />
            : panel === 'users' ? <Users me={me} />
            : panel === 'about' ? <About />
            : panel === 'account' ? <Account me={me} />
            : <DashboardTab me={me} environments={admin ? environments : null} onUsers={admin ? () => toggle('users') : undefined} footer={footerSlot} header={title ? null : headerSlot} serverBar={serverSlot} server={server} db={db} view={tab} onDb={(name) => pickDb(name)} onView={setTab}
            detail={(info) => (
              <DatabasePage key={viewKey} scope={scope} name={current} info={info} selected={selected} onSelect={setSelected}
                section={tab === 'dashboard' || tab === 'info' || tab === 'replication' ? SECTIONS[0][0] : tab} onSection={(s: Section) => setTab(s)} />
            )} />}
        </div>

        <footer className="statusbar">
          <span className="sb-slot" ref={setServerSlot} />
          {statusErr ? (
            <span className="seg bad-text"><span className="dot bad" /> disconnected: {statusErr}</span>
          ) : status && p ? (
            <>
              <span className="seg" title={`Connected to ${dbName} (Hikari pool ${p.name}, ${p.readOnly ? 'read-only' : 'read-write'})`}>
                <span className="live-dot" /> pool <b>{dbName}</b> <Meter used={p.active} max={p.maximumPoolSize} /> {p.active} active · {p.idle} idle · {p.total}/{p.maximumPoolSize}{p.waiting ? <span className="bad-text"> · waiting {p.waiting}</span> : null}
              </span>
            </>
          ) : (
            <span className="seg muted">connecting…</span>
          )}
          <span className="sb-slot" ref={setFooterSlot} />
        </footer>
      </main>
    </div>
  )
}
