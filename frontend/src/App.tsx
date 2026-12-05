import { useEffect, useState } from 'react'
import { api, auth, SIGNED_OUT, type DashboardData, type Me, type ServerSummary, type Status } from './api'
import { DashboardTab, type View } from './Dashboard'
import { InfoTab } from './Info'
import { TablesTab, type Target } from './Explorer'
import { Instances } from './Instances'
import { Login } from './Login'
import { Registry } from './Registry'
import { Account, Users } from './Users'
import { bar } from './format'

const VIEWS: View[] = ['dashboard', 'info', 'tables']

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

  if (me === undefined) return <div className="login"><p className="dim">connecting<span className="cursor" /></p></div>
  if (me === null) return <Login notice={notice} onLogin={(m) => { setNotice(undefined); setMe(m) }} />
  return <Console me={me} onSignOut={() => { void auth.logout().finally(() => { setNotice(undefined); setMe(null) }) }} />
}

type Panel = 'console' | 'instances' | 'registry' | 'users' | 'account'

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
  return (
    <div className="window">
      <nav className="tabbar">
        <span className="crumbs" aria-label="Where you are">
          <button className="crumb" onClick={() => setTab('dashboard')}>dashboard</button>
          <span className="dim"> › </span><span className="cyan">{currentServer || '…'}</span>
          <span className="dim"> › </span><span className="cyan">{current || '…'}</span>
          {tab !== 'dashboard' && <><span className="dim"> › </span><span className="green">{tab}</span></>}
        </span>
        {admin && environments && <button className={panel === 'instances' ? 'active' : ''} onClick={() => toggle('instances')} aria-expanded={panel === 'instances'}>Managed databases</button>}
        {admin && environments && <button className={panel === 'registry' ? 'active' : ''} onClick={() => toggle('registry')} aria-expanded={panel === 'registry'}>Registry</button>}
        {admin && <button className={panel === 'users' ? 'active' : ''} onClick={() => toggle('users')} aria-expanded={panel === 'users'}>Users</button>}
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
        <span className="user-menu">
          <button className={panel === 'account' ? 'active' : ''} onClick={() => toggle('account')} title="Account: change your password">
            <span className="cyan">{me.username}</span> <span className="dim">{me.role}</span>
          </button>
          <button onClick={onSignOut}>logout</button>
        </span>
      </nav>

      <div className="panel">
        {panel === 'instances' ? <Instances me={me} environments={environments ?? []} onClose={() => setPanel('console')} />
          : panel === 'registry' ? <Registry onClose={() => setPanel('console')} />
          : panel === 'users' ? <Users me={me} onClose={() => setPanel('console')} />
          : panel === 'account' ? <Account me={me} onClose={() => setPanel('console')} />
          : <DashboardTab server={server} db={db} view={tab} onServer={pickServer} onDb={(name) => pickDb(name)} onView={setTab}
          detail={tab === 'info' ? <InfoTab key={viewKey} scope={scope} />
            : tab === 'tables' ? <TablesTab key={viewKey} scope={scope} selected={selected} onSelect={setSelected} />
            : null} />}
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
