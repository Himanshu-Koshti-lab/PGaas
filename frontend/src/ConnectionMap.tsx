import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { api, type ConnectionMapData, type MapDatabase, type MapLink, type ReplicaNode } from './api'
import { useData } from './Explorer'
import { bytes } from './format'

/**
 * One server's connection map, drawn like Red Skull's Map: the apps connected right now (client sessions grouped by
 * application name) → the databases they use → the server's leader, and below it the standbys it streams WAL to.
 * Each box has a status dot (green working, grey idle, amber needs a look, red blocked); click one to focus it and
 * see its details on the right. GET /api/map every 3 s.
 */

const POLL_MS = 3000
const MIN_ZOOM = 0.4
const MAX_ZOOM = 3

const APP = { x: 24, w: 240, h: 58, gap: 14 }
const DB = { x: 380, w: 250, h: 58, gap: 14 }
const NODE = { x: 760, w: 260, h: 78, gap: 46 }
const WIDTH = 1044
const TOP = 84

type Tone = 'ok' | 'warn' | 'bad' | 'idle'
type Pt = { x: number; y: number }
type Sel = { kind: 'app' | 'db' | 'node'; id: string } | null

const trim = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const LONG_TX_S = 60
/** A registry app's login role is its database name, <app>-<env>-host-request-db: show it as "<app> · <env>". */
const label = (app: string) => app.replace(/^(.+)-([a-z0-9]+)-host-request-db$/, '$1 · $2')
const LAG_WARN = 16 * 1024 * 1024

interface App {
  name: string
  links: MapLink[]
  sessions: number
  active: number
  idle: number
  inTx: number
  waiting: number
  longest: number
}

function linkTone(l: { waiting: number; in_transaction?: number; inTx?: number; longest_tx_s?: number; longest?: number; active: number }): Tone {
  if (l.waiting > 0) return 'bad'
  if ((l.in_transaction ?? l.inTx ?? 0) > 0 || (l.longest_tx_s ?? l.longest ?? 0) > LONG_TX_S) return 'warn'
  return l.active > 0 ? 'ok' : 'idle'
}

function dbTone(d: MapDatabase): Tone {
  if (!d.allow_connections) return 'idle'
  if (d.connection_limit >= 0 && d.connections >= d.connection_limit * 0.8) return 'warn'
  return d.connections > 0 ? 'ok' : 'idle'
}

function nodeTone(n: ReplicaNode): Tone {
  if (n.role === 'leader') return 'ok'
  if (n.state && n.state !== 'streaming') return 'warn'
  return Number(n.lag_bytes ?? 0) > LAG_WARN ? 'warn' : 'ok'
}

function curve(a: Pt, b: Pt, vertical = false) {
  return vertical
    ? `M${a.x},${a.y} C${a.x},${(a.y + b.y) / 2} ${b.x},${(a.y + b.y) / 2} ${b.x},${b.y}`
    : `M${a.x},${a.y} C${(a.x + b.x) / 2},${a.y} ${(a.x + b.x) / 2},${b.y} ${b.x},${b.y}`
}

interface Props {
  server?: string
  /** Open a database's page. */
  onDb: (name: string) => void
}

export function ConnectionMap({ server, onDb }: Props) {
  const data = useData(() => (document.hidden ? Promise.reject(new Error('hidden')) : api.map(server)), [server], POLL_MS)
  const m = data.data
  const [sel, setSel] = useState<Sel>(null)
  const [hideUnused, setHideUnused] = useState(true)
  const side = useSideWidth()
  useEffect(() => setSel(null), [server])

  // ---- model ----
  const model = useMemo(() => (m ? build(m, hideUnused) : null), [m, hideUnused])

  // ---- zoom (wheel, buttons) and pan (drag); double-click fits ----
  const svg = useRef<SVGSVGElement>(null)
  const [view, setView] = useState({ k: 1, x: 0, y: 0 })
  const drag = useRef<{ id: number; px: number; py: number; x: number; y: number; moved: boolean } | null>(null)
  const height = model?.height ?? 400
  const scaleOf = () => {
    const r = svg.current!.getBoundingClientRect()
    return { r, s: Math.max(WIDTH / r.width, height / r.height) }
  }
  const toSvg = (cx: number, cy: number): Pt => {
    const { r, s } = scaleOf()
    return { x: (cx - r.left - (r.width - WIDTH / s) / 2) * s, y: (cy - r.top - (r.height - height / s) / 2) * s }
  }
  const zoomAt = (f: number, at: Pt) =>
    setView((v) => {
      const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.k * f))
      return { k, x: at.x - ((at.x - v.x) * k) / v.k, y: at.y - ((at.y - v.y) * k) / v.k }
    })
  useEffect(() => {
    const el = svg.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)), toSvg(e.clientX, e.clientY))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })
  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('.cm-node')) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, px: e.clientX, py: e.clientY, x: view.x, y: view.y, moved: false }
  }
  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    if (Math.abs(e.clientX - d.px) + Math.abs(e.clientY - d.py) > 3) d.moved = true
    const { s } = scaleOf()
    setView((v) => ({ ...v, x: d.x + (e.clientX - d.px) * s, y: d.y + (e.clientY - d.py) * s }))
  }
  const onUp = () => {
    // A click on the empty map (no drag) clears the focus.
    if (drag.current && !drag.current.moved) setSel(null)
    drag.current = null
  }
  const fit = () => setView({ k: 1, x: 0, y: 0 })

  if (data.error && !m && data.error !== 'hidden') return <p className="red">{data.error}</p>
  if (!m || !model) return <p className="muted loading">reading connections<span className="cursor" /></p>

  const { apps, dbs, nodes, appY, dbY, nodeY, leaderIdx } = model
  // What the selection touches: its own box plus everything one hop away (app ↔ db, db → leader, leader ↔ standbys).
  const related = new Set<string>()
  if (sel) {
    related.add(`${sel.kind}:${sel.id}`)
    if (sel.kind === 'app') apps.find((a) => a.name === sel.id)?.links.forEach((l) => related.add(`db:${l.database}`))
    if (sel.kind === 'db') {
      m.links.filter((l) => l.database === sel.id).forEach((l) => related.add(`app:${l.app}`))
      if (leaderIdx >= 0) related.add(`node:${nodes[leaderIdx].name}`)
    }
    if (sel.kind === 'node') {
      nodes.forEach((n) => related.add(`node:${n.name}`))
      if (nodes.find((n) => n.name === sel.id)?.role === 'leader') dbs.forEach((d) => related.add(`db:${d.name}`))
    }
  }
  const cls = (key: string) => (!sel ? '' : `${sel.kind}:${sel.id}` === key ? ' sel' : related.has(key) ? ' linked' : ' dim')
  const pick = (s: Sel) => setSel((cur) => (cur && s && cur.kind === s.kind && cur.id === s.id ? null : s))

  const totals = {
    apps: apps.length,
    sessions: m.links.reduce((s, l) => s + l.sessions, 0),
    active: m.links.reduce((s, l) => s + l.active, 0),
    waiting: m.links.reduce((s, l) => s + l.waiting, 0),
    standbys: nodes.filter((n) => n.role === 'standby').length,
  }
  const unused = m.databases.filter((d) => !m.links.some((l) => l.database === d.name)).length

  return (
    <div className="cm-wrap">
      <div className={`cm-canvas${sel ? ' cm-focus' : ''}`}>
        <div className="cm-strip">
          <span className="cm-chip"><b>{m.server.address}</b> · PG {String(m.server.version).split(' ')[0]} · up {m.server.uptime}</span>
          <span className="cm-chip">{plural(totals.apps, 'app')}</span>
          <span className="cm-chip">{plural(totals.sessions, 'session')} · <span className="green">{totals.active} active</span>{totals.waiting > 0 && <span className="red"> · {totals.waiting} on lock</span>}</span>
          <span className="cm-chip">connections <b>{m.server.connections}</b>/{m.server.max_connections}</span>
          <span className="cm-chip">{totals.standbys ? plural(totals.standbys, 'standby') : 'no standby'}</span>
          {unused > 0 && (
            <button className={`cm-chip cm-toggle${hideUnused ? ' active' : ''}`} onClick={() => setHideUnused((h) => !h)}
              title="Databases no app is connected to right now">
              {hideUnused ? `+ ${unused} databases without apps` : `hide ${unused} without apps`}
            </button>
          )}
        </div>
        <div className="flow-zoom cm-zoom" onPointerDown={(e) => e.stopPropagation()}>
          <button onClick={() => zoomAt(1.25, { x: WIDTH / 2, y: height / 2 })} disabled={view.k >= MAX_ZOOM} title="Zoom in (wheel)" aria-label="Zoom in">+</button>
          <button className="flow-zoom-level" onClick={fit} title="Fit (double-click)" aria-label="Reset zoom">{Math.round(view.k * 100)}%</button>
          <button onClick={() => zoomAt(0.8, { x: WIDTH / 2, y: height / 2 })} disabled={view.k <= MIN_ZOOM} title="Zoom out (wheel)" aria-label="Zoom out">−</button>
        </div>
        <svg
          ref={svg}
          className="cm-svg"
          viewBox={`0 0 ${WIDTH} ${height}`}
          role="img"
          aria-label={`Connection map of ${m.server.address}`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => (drag.current = null)}
          onDoubleClick={fit}
        >
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            <text className="cm-col" x={APP.x} y={TOP - 14}>APPS · CONNECTED NOW</text>
            <text className="cm-col" x={DB.x} y={TOP - 14}>DATABASES</text>
            <text className="cm-col" x={NODE.x} y={TOP - 14}>SERVER · REPLICATION</text>

            {/* databases → the leader that hosts them */}
            {leaderIdx >= 0 && dbs.map((d, i) => (
              <path key={`h:${d.name}`} d={curve({ x: DB.x + DB.w, y: dbY(i) + DB.h / 2 }, { x: NODE.x, y: nodeY(leaderIdx) + NODE.h / 2 })}
                className={`cm-edge host${sel && !(sel.kind === 'db' && sel.id === d.name) && !(sel.kind === 'node' && nodes[leaderIdx].name === sel.id) ? ' dim' : ''}`} />
            ))}
            {/* leader → standbys (WAL) */}
            {nodes.map((n, i) => i === leaderIdx || leaderIdx < 0 ? null : (
              <path key={`w:${n.name}`} d={curve({ x: NODE.x + NODE.w / 2, y: nodeY(leaderIdx) + NODE.h }, { x: NODE.x + NODE.w / 2, y: nodeY(i) }, true)}
                className={`cm-edge wal ${nodeTone(n)}${cls(`node:${n.name}`).includes('dim') ? ' dim' : ''}`} />
            ))}
            {/* apps → databases */}
            {apps.flatMap((a, ai) => a.links.map((l) => {
              const di = dbs.findIndex((d) => d.name === l.database)
              if (di < 0) return null
              const on = !sel || (sel.kind === 'app' && sel.id === a.name) || (sel.kind === 'db' && sel.id === l.database)
              return (
                <path key={`l:${a.name}:${l.database}`}
                  d={curve({ x: APP.x + APP.w, y: appY(ai) + APP.h / 2 }, { x: DB.x, y: dbY(di) + DB.h / 2 })}
                  className={`cm-edge conn ${linkTone(l)}${on ? '' : ' dim'}${sel && on ? ' hot' : ''}`}
                  style={{ strokeWidth: Math.min(5, 1.2 + Math.log2(1 + l.sessions)) }}>
                  <title>{`${a.name} → ${l.database}\n${plural(l.sessions, 'session')}: ${l.active} active, ${l.idle} idle${l.in_transaction ? `, ${l.in_transaction} idle in tx` : ''}${l.waiting ? `, ${l.waiting} on lock` : ''}`}</title>
                </path>
              )
            }))}

            {apps.map((a, i) => {
              const tone = linkTone(a)
              return (
                <g key={a.name} className={`cm-node ${tone}${cls(`app:${a.name}`)}`} transform={`translate(${APP.x} ${appY(i)})`}
                  onClick={() => pick({ kind: 'app', id: a.name })} role="button" aria-label={`${a.name}: details`}>
                  <title>{`${a.name}\n${plural(a.sessions, 'session')} to ${plural(a.links.length, 'database')}`}</title>
                  <rect width={APP.w} height={APP.h} rx={9} className="cm-box" />
                  <circle cx={16} cy={20} r={4.5} className="cm-dot" />
                  <text x={28} y={24} className="cm-name">{trim(label(a.name), 22)}</text>
                  <text x={APP.w - 12} y={24} className="cm-tag" textAnchor="end">{plural(a.links.length, 'db')}</text>
                  <text x={16} y={44} className="cm-sub">
                    {plural(a.sessions, 'session')} · {a.active} active
                    {a.inTx ? ` · ${a.inTx} in tx` : ''}
                  </text>
                  {a.waiting > 0 && <text x={APP.w - 12} y={44} className="cm-sub red" textAnchor="end">{a.waiting} on lock</text>}
                </g>
              )
            })}
            {!apps.length && (
              <g transform={`translate(${APP.x} ${appY(0)})`}>
                <rect width={APP.w} height={APP.h} rx={9} className="cm-box empty" />
                <text x={16} y={34} className="cm-sub">no app connected</text>
              </g>
            )}

            {dbs.map((d, i) => {
              const tone = dbTone(d)
              const users = m.links.filter((l) => l.database === d.name)
              return (
                <g key={d.name} className={`cm-node ${tone}${d.accessible ? '' : ' outside'}${cls(`db:${d.name}`)}`} transform={`translate(${DB.x} ${dbY(i)})`}
                  onClick={() => pick({ kind: 'db', id: d.name })} role="button" aria-label={`${d.name}: details`}>
                  <title>{`${d.name}\nowner ${d.owner}${d.accessible ? '' : '\nPGaas cannot connect to it'}`}</title>
                  <rect width={DB.w} height={DB.h} rx={9} className="cm-box db" />
                  <circle cx={16} cy={20} r={4.5} className="cm-dot" />
                  <text x={28} y={24} className="cm-name">⛁ {trim(d.name, 26)}</text>
                  <text x={16} y={44} className="cm-sub">
                    {d.connections}{d.connection_limit >= 0 ? `/${d.connection_limit}` : ''} conn · {users.length ? plural(users.length, 'app') : 'no app'}
                  </text>
                  {d.size && <text x={DB.w - 12} y={44} className="cm-sub" textAnchor="end">{d.size}</text>}
                </g>
              )
            })}

            {nodes.map((n, i) => {
              const tone = nodeTone(n)
              const lag = Number(n.lag_bytes ?? 0)
              return (
                <g key={n.name} className={`cm-node ${tone}${cls(`node:${n.name}`)}`} transform={`translate(${NODE.x} ${nodeY(i)})`}
                  onClick={() => pick({ kind: 'node', id: n.name })} role="button" aria-label={`${n.name}: details`}>
                  <title>{`${n.name}${n.host ? ` (${n.host})` : ''}\n${n.role}`}</title>
                  <rect width={NODE.w} height={NODE.h} rx={10} className={`cm-box ${n.role}`} />
                  <circle cx={16} cy={21} r={4.5} className="cm-dot" />
                  <text x={28} y={25} className="cm-name">{n.role === 'leader' ? '▲' : '▽'} {trim(n.name, 22)}</text>
                  <text x={NODE.w - 12} y={25} className={`cm-tag ${n.role}`} textAnchor="end">{n.role === 'leader' && nodes.length === 1 ? 'standalone' : n.role}</text>
                  <text x={16} y={46} className="cm-sub">{n.host ?? ''}{n.role === 'leader' && n.uptime ? ` · up ${n.uptime}` : ''}</text>
                  {n.role === 'standby' && (
                    <text x={16} y={64} className="cm-sub">
                      {n.state ?? 'following'}{n.sync ? ` · ${n.sync}` : ''}
                      <tspan dx={8} className={lag > LAG_WARN ? 'red' : lag > 0 ? 'yellow' : 'green'}>{lag === 0 ? 'no lag' : `lag ${bytes(lag)}`}</tspan>
                    </text>
                  )}
                  {n.role === 'leader' && (
                    <text x={16} y={64} className="cm-sub">{m.server.connections}/{m.server.max_connections} connections · takes writes</text>
                  )}
                </g>
              )
            })}
          </g>
        </svg>
        <div className="cm-legend muted small">
          <span><i className="cm-ldot ok" /> working</span>
          <span><i className="cm-ldot idle" /> idle</span>
          <span><i className="cm-ldot warn" /> idle in transaction / lag / near limit</span>
          <span><i className="cm-ldot bad" /> waiting on a lock</span>
          <span><i className="cm-lline" /> WAL to standby</span>
        </div>
      </div>
      {sel && (
        <aside className="cm-side" style={{ width: side.width }}>
          <div className={`cm-side-resize${side.dragging ? ' active' : ''}`} title="Drag to resize (double-click to reset)"
            onPointerDown={side.start} onPointerMove={side.move} onPointerUp={side.end} onPointerCancel={side.end} onDoubleClick={side.reset} />
          <div className="cm-side-scroll">
            <Side sel={sel} m={m} apps={apps} nodes={nodes} onPick={pick} onDb={onDb} onClose={() => setSel(null)} />
          </div>
        </aside>
      )}
    </div>
  )
}

/** Boxes and their rows: apps and databases sorted so that linked ones sit close; standbys under the leader. */
function build(m: ConnectionMapData, hideUnused: boolean) {
  const byApp = new Map<string, App>()
  for (const l of m.links) {
    const a = byApp.get(l.app) ?? { name: l.app, links: [], sessions: 0, active: 0, idle: 0, inTx: 0, waiting: 0, longest: 0 }
    a.links.push(l)
    a.sessions += l.sessions
    a.active += l.active
    a.idle += l.idle
    a.inTx += l.in_transaction
    a.waiting += l.waiting
    a.longest = Math.max(a.longest, l.longest_tx_s)
    byApp.set(l.app, a)
  }
  // Databases: used ones first (by number of apps), then the rest by name.
  const appCount = (d: string) => m.links.filter((l) => l.database === d).length
  let dbs = [...m.databases].sort((a, b) => (appCount(b.name) > 0 ? 1 : 0) - (appCount(a.name) > 0 ? 1 : 0) || a.name.localeCompare(b.name))
  if (hideUnused) dbs = dbs.filter((d) => appCount(d.name) > 0)
  const dbIndex = new Map(dbs.map((d, i) => [d.name, i]))
  // Apps sit next to their databases: ordered by the mean row of what they use, so lines cross less.
  const apps = [...byApp.values()].sort((a, b) => {
    const mean = (x: App) => x.links.reduce((s, l) => s + (dbIndex.get(l.database) ?? 99), 0) / x.links.length
    return mean(a) - mean(b) || a.name.localeCompare(b.name)
  })

  const r = m.replication
  // On a leader: itself + its standbys; on a standby: the leader it follows + itself.
  const nodes: ReplicaNode[] = [...(r.leader ? [r.leader] : []), ...r.standbys]
  const leaderIdx = nodes.findIndex((n) => n.role === 'leader')

  const col = (count: number, h: number, gap: number) => (count ? count * (h + gap) - gap : h)
  const appsH = col(apps.length, APP.h, APP.gap)
  const dbsH = col(dbs.length, DB.h, DB.gap)
  const nodesH = col(nodes.length, NODE.h, NODE.gap)
  const inner = Math.max(appsH, dbsH, nodesH)
  const height = TOP + inner + 50
  const center = (h: number) => TOP + (inner - h) / 2
  return {
    apps, dbs, nodes, leaderIdx, height,
    appY: (i: number) => center(appsH) + i * (APP.h + APP.gap),
    dbY: (i: number) => center(dbsH) + i * (DB.h + DB.gap),
    nodeY: (i: number) => center(nodesH) + i * (NODE.h + NODE.gap),
  }
}

const SIDE_KEY = 'pgaas.map.side'
const SIDE_W = 340
const SIDE_MIN = 260

/** The side panel's width: dragged by its left edge, kept in localStorage, double-click resets it. */
function useSideWidth() {
  const [width, setWidth] = useState(() => {
    const w = Number(localStorage.getItem(SIDE_KEY))
    return Number.isFinite(w) && w >= SIDE_MIN ? w : SIDE_W
  })
  const drag = useRef<{ x: number; w: number; max: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    localStorage.setItem(SIDE_KEY, String(width))
  }, [width])
  const start = (e: RPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const aside = e.currentTarget.parentElement!
    const max = Math.max(SIDE_MIN, (aside.parentElement?.clientWidth ?? 1200) * 0.7)
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, w: aside.offsetWidth, max }
    setDragging(true)
  }
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (d) setWidth(Math.round(Math.min(d.max, Math.max(SIDE_MIN, d.w - (e.clientX - d.x)))))
  }
  const end = () => {
    drag.current = null
    setDragging(false)
  }
  return { width, dragging, start, move, end, reset: () => setWidth(SIDE_W) }
}

function Side({ sel, m, apps, nodes, onPick, onDb, onClose }: {
  sel: NonNullable<Sel>
  m: ConnectionMapData
  apps: App[]
  nodes: ReplicaNode[]
  onPick: (s: Sel) => void
  onDb: (name: string) => void
  onClose: () => void
}) {
  const head = (title: string, kind: string, tone: Tone) => (
    <div className="cm-side-head">
      <span className={`cm-ldot ${tone}`} />
      <div className="cm-side-title"><b>{title}</b><span className="muted small">{kind}</span></div>
      <button className="cm-close" onClick={onClose} title="Close (click the empty map)" aria-label="Close">×</button>
    </div>
  )
  const kv = (rows: [string, ReactNode][]) => (
    <dl className="kv-compact cm-kv">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
  )

  if (sel.kind === 'app') {
    const a = apps.find((x) => x.name === sel.id)
    if (!a) return null
    return (
      <>
        {head(label(a.name), a.name === label(a.name) ? 'application' : `application · role ${a.name}`, linkTone(a))}
        <section className="cm-section">
          {kv([
            ['sessions', `${a.sessions} · ${a.active} active · ${a.idle} idle`],
            ['idle in tx', a.inTx ? <span className="yellow">{a.inTx}</span> : '0'],
            ['on lock', a.waiting ? <span className="red">{a.waiting}</span> : '0'],
            ['longest tx', a.longest ? `${a.longest} s` : '—'],
            ['users', [...new Set(a.links.flatMap((l) => l.users.split(', ')))].join(', ')],
            ['app name', [...new Set(a.links.flatMap((l) => (l.drivers ?? '').split(', ').filter(Boolean)))].join(', ') || '—'],
            ['clients', [...new Set(a.links.flatMap((l) => l.clients.split(', ')))].join(', ')],
          ])}
        </section>
        <section className="cm-section">
          <h4>Connected to</h4>
          {a.links.map((l) => (
            <button key={l.database} className="cm-row" onClick={() => onPick({ kind: 'db', id: l.database })}>
              <span className={`cm-ldot ${linkTone(l)}`} />
              <span className="cm-row-text"><span className="cm-row-name">⛁ {l.database}</span>
              <span className="muted small">{plural(l.sessions, 'session')} · {l.active} active · for {l.connected_for}</span></span>
            </button>
          ))}
        </section>
      </>
    )
  }
  if (sel.kind === 'db') {
    const d = m.databases.find((x) => x.name === sel.id)
    if (!d) return null
    const users = m.links.filter((l) => l.database === d.name)
    return (
      <>
        {head(d.name, 'database', dbTone(d))}
        <section className="cm-section">
          {kv([
            ['owner', d.owner],
            ['size', d.size || '—'],
            ['connections', `${d.connections}${d.connection_limit >= 0 ? ` / ${d.connection_limit}` : ' (no limit)'}`],
            ['deadlocks', d.deadlocks ? <span className="red">{d.deadlocks}</span> : '0'],
            ['access', d.accessible ? 'PGaas can connect' : <span className="yellow">PGaas cannot connect</span>],
          ])}
          {d.accessible && <button className="primary cm-open" onClick={() => onDb(d.name)}>Open database ›</button>}
        </section>
        <section className="cm-section">
          <h4>Apps connected</h4>
          {!users.length && <p className="muted small">No app is connected right now.</p>}
          {users.map((l) => (
            <button key={l.app} className="cm-row" onClick={() => onPick({ kind: 'app', id: l.app })}>
              <span className={`cm-ldot ${linkTone(l)}`} />
              <span className="cm-row-text"><span className="cm-row-name">{label(l.app)}</span>
              <span className="muted small">{plural(l.sessions, 'session')} · {l.active} active{l.waiting ? ` · ${l.waiting} on lock` : ''}</span></span>
            </button>
          ))}
        </section>
      </>
    )
  }
  const n = nodes.find((x) => x.name === sel.id)
  if (!n) return null
  const others = nodes.filter((x) => x !== n)
  return (
    <>
      {head(n.name, n.role === 'leader' ? (others.length ? 'leader · takes writes' : 'standalone server') : 'standby · read-only copy', nodeTone(n))}
      <section className="cm-section">
        {kv(n.role === 'leader'
          ? [
              ['host', n.host ?? '—'],
              ['uptime', n.uptime ?? m.server.uptime],
              ['version', `PG ${String(m.server.version).split(' ')[0]}`],
              ['connections', `${m.server.connections} / ${m.server.max_connections}`],
              ['databases', String(m.databases.length)],
            ]
          : [
              ['host', n.host ?? '—'],
              ['state', n.state ?? 'following'],
              ['sync', n.sync ?? '—'],
              ['lag', n.lag_bytes == null ? '—' : Number(n.lag_bytes) === 0 ? <span className="green">none</span> : <span className={Number(n.lag_bytes) > LAG_WARN ? 'red' : 'yellow'}>{bytes(Number(n.lag_bytes))}{n.lag_ms ? ` · ${n.lag_ms} ms` : ''}</span>],
              ['streaming for', n.streaming_for ?? '—'],
              ...(n.last_replayed_ago ? [['last replay', `${n.last_replayed_ago} ago`] as [string, string]] : []),
            ])}
      </section>
      {others.length > 0 && (
        <section className="cm-section">
          <h4>{n.role === 'leader' ? 'Standbys' : 'Follows'}</h4>
          {others.map((o) => (
            <button key={o.name} className="cm-row" onClick={() => onPick({ kind: 'node', id: o.name })}>
              <span className={`cm-ldot ${nodeTone(o)}`} />
              <span className="cm-row-name">{o.role === 'leader' ? '▲' : '▽'} {o.name}</span>
              <span className="muted small">{o.role === 'standby' ? `${o.state ?? ''} · ${Number(o.lag_bytes ?? 0) === 0 ? 'no lag' : bytes(Number(o.lag_bytes))}` : 'leader'}</span>
            </button>
          ))}
        </section>
      )}
    </>
  )
}
