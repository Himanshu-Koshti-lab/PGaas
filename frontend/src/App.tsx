import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { api, type Pool, type Status } from './api'
import { bar, kv, ms, table } from './format'
import { OpsTab, SchemaTab, TablesTab, type Target } from './Explorer'

type Tab = 'console' | 'tables' | 'schema' | 'ops'
const TABS: { id: Tab; label: string }[] = [
  { id: 'console', label: 'Console' },
  { id: 'tables', label: 'Tables' },
  { id: 'schema', label: 'Schema' },
  { id: 'ops', label: 'Recent ops' },
]

type Entry = { id: number; node: ReactNode }

const BANNER = String.raw`
 ____   ____                 ____
|  _ \ / ___| __ _  __ _ ___/ ___|
| |_) | |  _ / _' |/ _' / __\___ \
|  __/| |_| | (_| | (_| \__ \___) |
|_|    \____|\__,_|\__,_|___/____/
`

const COMMANDS: Record<string, string> = {
  help: 'list commands',
  status: 'PG name, version and connection pool at a glance',
  server: 'details of the connected PostgreSQL server',
  pool: 'connection pool configuration and usage',
  watch: 'live connection pool view (Ctrl+C or Esc to stop)',
  dbs: 'databases on the server with size and connections',
  activity: 'client sessions (pg_stat_activity)',
  tables: 'largest tables in this database',
  settings: 'key server settings (pg_settings)',
  open: 'open a tab: open tables | schema | ops (Alt+1…4)',
  history: 'commands entered this session',
  clear: 'clear the screen (Ctrl+L)',
}

const POLL_MS = 3000
const WATCH_MS = 1000

let nextId = 0
const entry = (node: ReactNode): Entry => ({ id: nextId++, node })

function PoolView({ pool, live }: { pool: Pool; live?: boolean }) {
  const used = pool.active ?? 0
  const pct = pool.maximumPoolSize ? Math.round((used / pool.maximumPoolSize) * 100) : 0
  const tone = pct >= 90 ? 'red' : pct >= 60 ? 'yellow' : 'green'
  return (
    <pre>
      <span className="cyan">{pool.name}</span> <span className="dim">({pool.type}{pool.readOnly ? ', read-only' : ''})</span>
      {live && <span className="dim">  live · {new Date().toLocaleTimeString()}</span>}
      {'\n\n'}
      {'  active  '}<span className={tone}>{bar(used, pool.maximumPoolSize)}</span>
      {` ${used}/${pool.maximumPoolSize} (${pct}%)\n`}
      {'  idle    '}<span className="blue">{bar(pool.idle ?? 0, pool.maximumPoolSize)}</span>{` ${pool.idle ?? 0}\n`}
      {'  total   '}<span className="magenta">{bar(pool.total ?? 0, pool.maximumPoolSize)}</span>{` ${pool.total ?? 0}\n`}
      {'  waiting '}<span className={pool.waiting ? 'red' : 'dim'}>{pool.waiting ?? 0}</span>{' threads\n'}
    </pre>
  )
}

export default function App() {
  const [entries, setEntries] = useState<Entry[]>([])
  const [input, setInput] = useState('')
  const [history, setHistory] = useState<string[]>([])
  const [histIdx, setHistIdx] = useState<number | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [statusErr, setStatusErr] = useState<string | null>(null)
  const [watching, setWatching] = useState(false)
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<Tab>(() => TABS.find((t) => `#${t.id}` === window.location.hash)?.id ?? 'console')
  const [selected, setSelected] = useState<Target | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const watchId = useRef<number | null>(null)

  const print = useCallback((...nodes: ReactNode[]) => {
    setEntries((e) => [...e, ...nodes.map(entry)])
  }, [])

  // Status bar: PG name + pool, refreshed in the background.
  useEffect(() => {
    let alive = true
    const tick = () =>
      api.status()
        .then((s) => alive && (setStatus(s), setStatusErr(null)))
        .catch((e: Error) => alive && setStatusErr(e.message))
    tick()
    const t = setInterval(tick, POLL_MS)
    return () => { alive = false; clearInterval(t) }
  }, [])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [entries])

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const i = Number(e.key) - 1
      if (e.altKey && i >= 0 && i < TABS.length) { e.preventDefault(); setTab(TABS[i].id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (tab === 'console') inputRef.current?.focus()
    window.history.replaceState(null, '', tab === 'console' ? window.location.pathname : `#${tab}`)
  }, [tab])

  const stopWatch = useCallback(() => {
    if (watchId.current !== null) {
      clearInterval(watchId.current)
      watchId.current = null
      setWatching(false)
      print(<pre className="dim">^C watch stopped</pre>)
    }
  }, [print])

  const startWatch = useCallback(() => {
    const slot = entry(<pre className="dim">connecting…</pre>)
    setEntries((e) => [...e, slot])
    setWatching(true)
    const render = () =>
      api.pool()
        .then((p) => setEntries((e) => e.map((x) => (x.id === slot.id ? { ...x, node: <PoolView pool={p} live /> } : x))))
        .catch((err: Error) => setEntries((e) => e.map((x) => (x.id === slot.id ? { ...x, node: <pre className="red">{err.message}</pre> } : x))))
    render()
    watchId.current = window.setInterval(render, WATCH_MS)
  }, [])

  useEffect(() => () => { if (watchId.current !== null) clearInterval(watchId.current) }, [])

  const run = useCallback(async (raw: string) => {
    const line = raw.trim()
    const [cmd] = line.split(/\s+/)
    if (cmd === 'clear') { setEntries([]); return }
    if (!cmd) return
    try {
      setBusy(true)
      switch (cmd) {
        case 'help':
          print(<pre>{Object.entries(COMMANDS).map(([c, d]) => <span key={c}>{'  '}<span className="green">{c.padEnd(10)}</span>{d}{'\n'}</span>)}<span className="dim">{'\n  ↑/↓ history · Tab complete · Ctrl+L clear'}</span></pre>)
          break
        case 'status': {
          const s = await api.status()
          print(
            <pre>
              <span className="dim">PG name  </span><span className="cyan bold">{s.server.database}</span>
              {`  ·  PostgreSQL ${s.server.version}  ·  ${s.server.host}:${s.server.port}  ·  ${s.server.size}\n`}
              <span className="dim">{'session  '}</span>{`${s.server.user}  ·  read-only=${s.server.session_read_only}  ·  ${s.server.in_recovery ? 'replica' : 'primary'}  ·  up ${s.server.uptime}\n\n`}
            </pre>,
            <PoolView pool={s.pool} />,
          )
          break
        }
        case 'server': {
          const s = await api.server()
          print(<pre>{kv([
            ['database', s.database], ['version', s.version], ['host', s.host], ['port', s.port],
            ['user', s.user], ['role', s.in_recovery ? 'replica (in recovery)' : 'primary'],
            ['started', s.started_at], ['uptime', s.uptime], ['size', s.size], ['encoding', s.encoding],
            ['timezone', s.timezone], ['connections', `${s.connections} / ${s.max_connections}`],
            ['read-only', s.session_read_only],
          ])}{'\n\n  '}<span className="dim">{s.version_full}</span></pre>)
          break
        }
        case 'pool': {
          const p = await api.pool()
          print(<PoolView pool={p} />, <pre>{kv([
            ['jdbc url', p.jdbcUrl], ['username', p.username], ['max pool size', p.maximumPoolSize],
            ['min idle', p.minimumIdle], ['connection timeout', ms(p.connectionTimeoutMs)],
            ['idle timeout', ms(p.idleTimeoutMs)], ['max lifetime', ms(p.maxLifetimeMs)],
          ])}</pre>)
          break
        }
        case 'watch':
          startWatch()
          break
        case 'dbs':
          print(<pre>{table(await api.databases())}</pre>)
          break
        case 'activity':
          print(<pre>{table(await api.activity())}</pre>)
          break
        case 'tables':
          print(<pre>{table(await api.tables())}</pre>)
          break
        case 'settings':
          print(<pre>{table(await api.settings())}</pre>)
          break
        case 'open': {
          const want = line.split(/\s+/)[1]
          const t = TABS.find((x) => x.id === want || x.label.toLowerCase().startsWith(want ?? '\0'))
          if (t) setTab(t.id)
          else print(<pre className="red">{`usage: open ${TABS.map((x) => x.id).join(' | ')}`}</pre>)
          break
        }
        case 'history':
          print(<pre>{history.map((h, i) => `${String(i + 1).padStart(4)}  ${h}`).join('\n') || '(empty)'}</pre>)
          break
        default:
          print(<pre className="red">{`pgaas: command not found: ${cmd}  (try 'help')`}</pre>)
      }
    } catch (e) {
      print(<pre className="red">{`error: ${(e as Error).message}`}</pre>)
    } finally {
      setBusy(false)
    }
  }, [history, print, startWatch])

  // Boot sequence.
  const booted = useRef(false)
  useEffect(() => {
    if (booted.current) return
    booted.current = true
    print(
      <pre className="green">{BANNER}</pre>,
      <pre className="dim">{'Postgres as a Service · read-only console\nType '}<span className="green">help</span>{' for commands.\n'}</pre>,
    )
    print(<Prompt db="pgaas" cmd="status" />)
    void run('status')
  }, [print, run])

  const db = status?.server.database ?? '…'

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (watching && (e.key === 'Escape' || (e.ctrlKey && e.key === 'c'))) { e.preventDefault(); stopWatch(); return }
    if (e.ctrlKey && e.key === 'l') { e.preventDefault(); setEntries([]); return }
    if (e.ctrlKey && e.key === 'c') { e.preventDefault(); print(<Prompt db={db} cmd={input + '^C'} />); setInput(''); return }
    if (watching) { e.preventDefault(); return }
    if (e.key === 'Enter') {
      const line = input
      print(<Prompt db={db} cmd={line} />)
      setInput('')
      setHistIdx(null)
      if (line.trim()) setHistory((h) => [...h, line.trim()])
      void run(line)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (!history.length) return
      const i = histIdx === null ? history.length - 1 : Math.max(0, histIdx - 1)
      setHistIdx(i); setInput(history[i])
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (histIdx === null) return
      const i = histIdx + 1
      if (i >= history.length) { setHistIdx(null); setInput('') } else { setHistIdx(i); setInput(history[i]) }
    } else if (e.key === 'Tab') {
      e.preventDefault()
      const matches = Object.keys(COMMANDS).filter((c) => c.startsWith(input.trim()))
      if (matches.length === 1) setInput(matches[0])
      else if (matches.length > 1) print(<Prompt db={db} cmd={input} />, <pre className="dim">{matches.join('  ')}</pre>)
    }
  }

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
            {t.id !== 'console' && t.id !== 'tables' && selected && <span className="dim"> · {selected.table}</span>}
          </button>
        ))}
      </nav>

      {tab === 'tables' && <div className="panel"><TablesTab selected={selected} onSelect={setSelected} onOpen={(t) => { setSelected(t); setTab('schema') }} /></div>}
      {tab === 'schema' && <div className="panel"><SchemaTab selected={selected} onSelect={setSelected} /></div>}
      {tab === 'ops' && <div className="panel"><OpsTab selected={selected} /></div>}

      <div className="screen" hidden={tab !== 'console'} onClick={() => window.getSelection()?.isCollapsed && inputRef.current?.focus()}>
        {entries.map((x) => <div key={x.id}>{x.node}</div>)}
        {!watching && (
          <div className="inputline">
            <PromptLabel db={db} />
            <input
              ref={inputRef}
              autoFocus
              spellCheck={false}
              autoComplete="off"
              value={input}
              disabled={busy}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKey}
              aria-label="command"
            />
          </div>
        )}
        {watching && <input ref={inputRef} className="hidden-input" autoFocus onKeyDown={onKey} aria-label="watch control" readOnly />}
        <div ref={bottomRef} />
      </div>

      <div className="statusbar">
        <span className="seg seg-name">PGaaS</span>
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

function PromptLabel({ db }: { db: string }) {
  return <span className="prompt"><span className="green">pgaas</span><span className="dim">@</span><span className="cyan">{db}</span><span className="dim">:~$</span>&nbsp;</span>
}

function Prompt({ db, cmd }: { db: string; cmd: string }) {
  return <pre><PromptLabel db={db} />{cmd}</pre>
}
