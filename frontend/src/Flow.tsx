import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { api, type FlowSnapshot, type ReplicaNode, type Scope } from './api'
import { useData, type Target } from './Explorer'
import { bytes } from './format'

/**
 * Live flow of one database, drawn like Hawkeye's: the apps connected to it (sessions grouped by application name)
 * → the database on the leader → its busiest tables, and below the database the standbys it streams WAL to.
 * GET /api/flow every second gives cumulative counters; rates are the change between two polls, and dots move along
 * the links in proportion (at most MAX_DOTS per link per poll). Postgres keeps no counters per application, so the
 * database's transactions are shared out between the apps by how many of their sessions are busy (started or
 * finished something within the last 2 s): the app links show who is working, not exact per-app numbers. When no
 * connected session was busy but transactions ran, they came from connections that opened and closed between two
 * polls: those go to a "short-lived connections" node.
 */

const POLL_MS = 1000
const DOT_MS = 1100
const MAX_DOTS = 8
const MIN_ZOOM = 0.4
const MAX_ZOOM = 3

const APP = { x: 20, w: 230, h: 64, gap: 14 }
const DB = { x: 380, w: 250, h: 150 }
const STANDBY = { w: 250, h: 70, gap: 40 }
const TABLE = { x: 760, w: 250, h: 46, gap: 10 }
const WIDTH = 1030
const TOP = 34

type Pt = { x: number; y: number }
type Kind = 'query' | 'read' | 'write' | 'wal'
interface Link {
  id: string
  kind: Kind
  a: Pt
  b: Pt
  vertical?: boolean
}
interface Dot {
  link: string
  kind: Kind
  start: number
}

interface Rates {
  tx: number
  rollbacks: number
  read: number
  written: number
  hit: number | null
  wal: number | null
  tables: Map<string, { read: number; written: number }>
}

const perSec = (cur: number, prev: number, dt: number) => (dt > 0 ? Math.max(0, (Number(cur) - Number(prev)) / dt) : 0)
const rate = (v: number) => (v >= 100 ? Math.round(v).toLocaleString() : v >= 10 ? v.toFixed(0) : v > 0 ? v.toFixed(1) : '0')
const trim = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** The Bézier through a link, at t in [0, 1]. */
function along(l: Link, t: number): Pt {
  const { a, b } = l
  const c1 = l.vertical ? { x: a.x, y: (a.y + b.y) / 2 } : { x: (a.x + b.x) / 2, y: a.y }
  const c2 = l.vertical ? { x: b.x, y: (a.y + b.y) / 2 } : { x: (a.x + b.x) / 2, y: b.y }
  const u = 1 - t
  return {
    x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
  }
}

function pathOf(l: Link) {
  const { a, b } = l
  return l.vertical
    ? `M${a.x},${a.y} C${a.x},${(a.y + b.y) / 2} ${b.x},${(a.y + b.y) / 2} ${b.x},${b.y}`
    : `M${a.x},${a.y} C${(a.x + b.x) / 2},${a.y} ${(a.x + b.x) / 2},${b.y} ${b.x},${b.y}`
}

const SHORT_NAME = '\u0000short-lived'
/** A pseudo app: transactions from connections that came and went between two polls. */
const SHORT = { name: SHORT_NAME, users: '', clients: '', sessions: 0, active: 0, in_transaction: 0, waiting: 0, busy: 0 }

interface Props {
  scope: Scope
  name: string
  /** Open a table under Tables. */
  onTable: (t: Target) => void
  /** Show the sessions (under Server & pool). */
  onSessions: () => void
}

export function LiveFlow({ scope, name, onTable, onSessions }: Props) {
  const [paused, setPaused] = useState(false)
  const flow = useData(() => (document.hidden ? Promise.reject(new Error('hidden')) : api.flow(scope)), [scope.server, scope.db], POLL_MS)
  const snap = flow.data
  const prev = useRef<FlowSnapshot | null>(null)
  const [rates, setRates] = useState<Rates | null>(null)

  // ---- layout ----
  const busySum = (snap?.apps ?? []).reduce((s, a) => s + a.busy, 0)
  const short = !!rates && rates.tx > 0 && busySum === 0
  const apps = short ? [...(snap?.apps ?? []), SHORT] : (snap?.apps ?? [])
  const tables = snap?.tables ?? []
  const repl = snap?.replication
  const others: ReplicaNode[] = repl ? (repl.role === 'standby' ? (repl.leader ? [repl.leader] : []) : repl.standbys) : []
  const appsH = apps.length ? apps.length * (APP.h + APP.gap) - APP.gap : APP.h
  const tablesH = tables.length ? tables.length * (TABLE.h + TABLE.gap) - TABLE.gap : TABLE.h
  const midH = DB.h + (others.length ? STANDBY.gap + others.length * (STANDBY.h + 12) - 12 : 0)
  const height = TOP + Math.max(appsH, tablesH, midH) + 30
  const appY = (i: number) => TOP + (height - TOP - 30 - appsH) / 2 + i * (APP.h + APP.gap)
  const tableY = (i: number) => TOP + (height - TOP - 30 - tablesH) / 2 + i * (TABLE.h + TABLE.gap)
  const dbY = TOP + Math.max(0, (Math.max(appsH, tablesH) - midH) / 2)
  const standbyY = (i: number) => dbY + DB.h + STANDBY.gap + i * (STANDBY.h + 12)
  const tkey = (t: { schema: string; name: string }) => `${t.schema}.${t.name}`

  const links = useMemo(() => {
    const out = new Map<string, Link>()
    apps.forEach((a, i) => {
      const y = appY(i) + APP.h / 2
      out.set(`app:${a.name}`, { id: `app:${a.name}`, kind: 'query', a: { x: APP.x + APP.w, y }, b: { x: DB.x, y: dbY + DB.h / 2 } })
    })
    tables.forEach((t, i) => {
      const y = tableY(i) + TABLE.h / 2
      out.set(`write:${tkey(t)}`, { id: `write:${tkey(t)}`, kind: 'write', a: { x: DB.x + DB.w, y: dbY + DB.h / 2 - 6 }, b: { x: TABLE.x, y: y - 4 } })
      out.set(`read:${tkey(t)}`, { id: `read:${tkey(t)}`, kind: 'read', a: { x: TABLE.x, y: y + 4 }, b: { x: DB.x + DB.w, y: dbY + DB.h / 2 + 6 } })
    })
    others.forEach((o, i) => {
      out.set(`wal:${o.name}`, { id: `wal:${o.name}`, kind: 'wal', vertical: true, a: { x: DB.x + DB.w / 2, y: dbY + DB.h }, b: { x: DB.x + DB.w / 2, y: standbyY(i) } })
    })
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apps.map((a) => a.name).join('|'), tables.map(tkey).join('|'), others.map((o) => o.name).join('|'), height])

  // ---- rates and dots, from each new snapshot ----
  const dots = useRef<Dot[]>([])
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  useEffect(() => {
    if (!snap) return
    const p = prev.current
    prev.current = snap
    if (!p || p.database.name !== snap.database.name) return
    const dt = (snap.at - p.at) / 1000
    const d = snap.database
    const q = p.database
    const tbl = new Map<string, { read: number; written: number }>()
    const before = new Map(p.tables.map((t) => [tkey(t), t]))
    for (const t of snap.tables) {
      const o = before.get(tkey(t))
      tbl.set(tkey(t), o ? { read: perSec(t.rows_read, o.rows_read, dt), written: perSec(t.rows_written, o.rows_written, dt) } : { read: 0, written: 0 })
    }
    const blocks = Number(d.blocks_hit) - Number(q.blocks_hit) + Number(d.blocks_read) - Number(q.blocks_read)
    const r: Rates = {
      tx: perSec(d.commits, q.commits, dt) + perSec(d.rollbacks, q.rollbacks, dt),
      rollbacks: perSec(d.rollbacks, q.rollbacks, dt),
      read: perSec(d.rows_read, q.rows_read, dt),
      written: perSec(Number(d.rows_inserted) + Number(d.rows_updated) + Number(d.rows_deleted), Number(q.rows_inserted) + Number(q.rows_updated) + Number(q.rows_deleted), dt),
      hit: blocks > 0 ? Math.round(((Number(d.blocks_hit) - Number(q.blocks_hit)) / blocks) * 1000) / 10 : null,
      wal: snap.wal_bytes != null && p.wal_bytes != null ? perSec(snap.wal_bytes, p.wal_bytes, dt) : null,
      tables: tbl,
    }
    setRates(r)
    if (pausedRef.current) return

    const now = performance.now()
    const spawn = (link: string, kind: Kind, perSecond: number) => {
      if (!(perSecond > 0)) return
      const n = Math.min(MAX_DOTS, Math.max(1, Math.round(perSecond * dt)))
      for (let i = 0; i < n; i++) dots.current.push({ link, kind, start: now + (i * dt * 1000) / n })
    }
    const busy = snap.apps.reduce((s, a) => s + a.busy, 0)
    if (busy === 0) spawn(`app:${SHORT_NAME}`, 'query', r.tx)
    for (const a of snap.apps) if (busy > 0 && a.busy > 0) spawn(`app:${a.name}`, 'query', (r.tx * a.busy) / busy)
    for (const [k, v] of tbl) {
      spawn(`write:${k}`, 'write', v.written)
      spawn(`read:${k}`, 'read', v.read)
    }
    // One dot per 16 kB of WAL a second, so a busy leader does not fill the link.
    if (r.wal) for (const o of others) spawn(`wal:${o.name}`, 'wal', r.wal / 16384)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap])

  // ---- animation: one frame loop drawing the live dots ----
  const dotLayer = useRef<SVGGElement>(null)
  const linksRef = useRef(links)
  linksRef.current = links
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const g = dotLayer.current
      if (g) {
        const now = performance.now()
        dots.current = dots.current.filter((d) => now - d.start < DOT_MS && linksRef.current.has(d.link))
        const live = dots.current.filter((d) => now >= d.start)
        while (g.childNodes.length < live.length) {
          const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
          c.setAttribute('r', '3.2')
          g.appendChild(c)
        }
        while (g.childNodes.length > live.length) g.removeChild(g.lastChild!)
        live.forEach((d, i) => {
          const p = along(linksRef.current.get(d.link)!, (now - d.start) / DOT_MS)
          const c = g.childNodes[i] as SVGCircleElement
          c.setAttribute('cx', p.x.toFixed(1))
          c.setAttribute('cy', p.y.toFixed(1))
          c.setAttribute('class', `flow-dot ${d.kind}`)
        })
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  useEffect(() => {
    if (paused) dots.current = []
  }, [paused])

  // ---- zoom (wheel, buttons) and pan (drag); double-click fits ----
  const svg = useRef<SVGSVGElement>(null)
  const [view, setView] = useState({ k: 1, x: 0, y: 0 })
  const drag = useRef<{ id: number; px: number; py: number; x: number; y: number } | null>(null)
  const toSvg = (cx: number, cy: number): Pt => {
    const r = svg.current!.getBoundingClientRect()
    const s = Math.max(WIDTH / r.width, height / r.height)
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
    if (e.button !== 0 || (e.target as Element).closest('.flow-node.click')) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, px: e.clientX, py: e.clientY, x: view.x, y: view.y }
  }
  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const r = svg.current!.getBoundingClientRect()
    const s = Math.max(WIDTH / r.width, height / r.height)
    setView((v) => ({ ...v, x: d.x + (e.clientX - d.px) * s, y: d.y + (e.clientY - d.py) * s }))
  }
  const onUp = () => (drag.current = null)
  const fit = () => setView({ k: 1, x: 0, y: 0 })

  if (flow.error && !snap && flow.error !== 'hidden') return <p className="red">{flow.error}</p>
  if (!snap) return <p className="muted loading">reading {name}<span className="cursor" /></p>

  const db = snap.database
  const wal = rates?.wal
  const leaderHere = repl?.role !== 'standby'

  return (
    <div className="flow-wrap">
      <div className="flow-bar">
        <span className="flow-chip">tx <b>{rate(rates?.tx ?? 0)}/s</b></span>
        <span className="flow-chip">read <b>{rate(rates?.read ?? 0)}/s</b></span>
        <span className="flow-chip">written <b>{rate(rates?.written ?? 0)}/s</b></span>
        {wal != null && <span className="flow-chip">WAL <b>{bytes(Math.round(wal))}/s</b></span>}
        <span className="spacer" />
        <button className={paused ? 'active' : ''} onClick={() => setPaused((p) => !p)} title="Pause or resume the moving dots; the numbers keep updating">
          {paused ? '▶ motion' : '❚❚ motion'}
        </button>
      </div>
      <div className="flow-stage" style={{ aspectRatio: `${WIDTH} / ${height}` }}>
        <div className="flow-zoom" onPointerDown={(e) => e.stopPropagation()}>
          <button onClick={() => zoomAt(1.25, { x: WIDTH / 2, y: height / 2 })} disabled={view.k >= MAX_ZOOM} title="Zoom in (wheel)" aria-label="Zoom in">+</button>
          <button className="flow-zoom-level" onClick={fit} title="Fit (double-click)" aria-label="Reset zoom">{Math.round(view.k * 100)}%</button>
          <button onClick={() => zoomAt(0.8, { x: WIDTH / 2, y: height / 2 })} disabled={view.k <= MIN_ZOOM} title="Zoom out (wheel)" aria-label="Zoom out">−</button>
        </div>
        <svg
          ref={svg}
          className={`flow-svg ${drag.current ? 'dragging' : ''}`}
          viewBox={`0 0 ${WIDTH} ${height}`}
          role="img"
          aria-label={`Live flow of ${name}`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onDoubleClick={fit}
        >
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            <text className="flow-col" x={APP.x} y={18}>APPS · sessions by application</text>
            <text className="flow-col" x={DB.x} y={18}>DATABASE{others.length ? ' · REPLICATION' : ''}</text>
            <text className="flow-col" x={TABLE.x} y={18}>TABLES · busiest</text>

            {[...links.values()].map((l) => (
              <path key={l.id} d={pathOf(l)} className={`flow-link ${l.kind}`} />
            ))}

            {apps.map((a, i) => a.name === SHORT_NAME ? (
              <g key={a.name} className="flow-node" transform={`translate(${APP.x} ${appY(i)})`}>
                <title>Transactions ran, but no session connected at the poll was busy: they came from connections that opened and closed in between.</title>
                <rect width={APP.w} height={APP.h} rx={8} className="flow-box empty busy" />
                <text x={12} y={22} className="flow-name">short-lived connections</text>
                <text x={12} y={44} className="flow-sub">connected and gone between polls</text>
              </g>
            ) : (
              <g key={a.name} className="flow-node click" transform={`translate(${APP.x} ${appY(i)})`} onClick={onSessions} role="button" aria-label={`${a.name}: show sessions`}>
                <title>{`${a.name}\nusers: ${a.users}\nclients: ${a.clients}\nClick for its sessions`}</title>
                <rect width={APP.w} height={APP.h} rx={8} className={`flow-box app ${a.busy ? 'busy' : ''}`} />
                <text x={12} y={22} className="flow-name">{trim(a.name, 26)}</text>
                <text x={APP.w - 12} y={22} className="flow-rate" textAnchor="end">{a.busy ? `${a.busy} busy` : 'idle'}</text>
                <text x={12} y={44} className="flow-sub">
                  {a.sessions} session{a.sessions === 1 ? '' : 's'} · {a.active} active
                  {a.in_transaction ? ` · ${a.in_transaction} in tx` : ''}
                </text>
                {a.waiting > 0 && <text x={APP.w - 12} y={44} className="flow-sub red" textAnchor="end">{a.waiting} on lock</text>}
              </g>
            ))}
            {!apps.length && (
              <g transform={`translate(${APP.x} ${appY(0)})`}>
                <rect width={APP.w} height={APP.h} rx={8} className="flow-box empty" />
                <text x={12} y={36} className="flow-sub">no app connected</text>
              </g>
            )}

            <g className="flow-node" transform={`translate(${DB.x} ${dbY})`}>
              <rect width={DB.w} height={DB.h} rx={10} className="flow-box db" />
              <text x={14} y={24} className="flow-name big">⛁ {trim(String(db.name), 22)}</text>
              <text x={DB.w - 14} y={24} className="flow-tag" textAnchor="end">{leaderHere ? (others.length ? 'leader' : 'single') : 'standby'}</text>
              {[
                ['transactions', `${rate(rates?.tx ?? 0)}/s`],
                ['rows read', `${rate(rates?.read ?? 0)}/s`],
                ['rows written', `${rate(rates?.written ?? 0)}/s`],
                ['rollbacks', `${rate(rates?.rollbacks ?? 0)}/s`],
                ['cache hit', rates?.hit == null ? '—' : `${rates.hit}%`],
              ].map(([k, v], i) => (
                <g key={k} transform={`translate(14 ${50 + i * 19})`}>
                  <text className="flow-sub">{k}</text>
                  <text x={DB.w - 28} className={`flow-rate ${k === 'rollbacks' && (rates?.rollbacks ?? 0) > 0 ? 'red' : ''}`} textAnchor="end">{v}</text>
                </g>
              ))}
            </g>

            {others.map((o, i) => {
              const lag = Number(o.lag_bytes ?? 0)
              return (
                <g key={o.name} className="flow-node" transform={`translate(${DB.x} ${standbyY(i)})`}>
                  <title>{`${o.name}${o.host ? ` (${o.host})` : ''}\n${o.state ?? ''} ${o.sync ?? ''}`}</title>
                  <rect width={STANDBY.w} height={STANDBY.h} rx={8} className={`flow-box standby ${o.state && o.state !== 'streaming' ? 'warn' : ''}`} />
                  <text x={12} y={22} className="flow-name">{o.role === 'leader' ? '▲' : '▽'} {trim(o.name, 24)}</text>
                  <text x={STANDBY.w - 12} y={22} className="flow-tag" textAnchor="end">{o.role}</text>
                  <text x={12} y={46} className="flow-sub">
                    {o.state ?? 'following'}
                    {o.sync ? ` · ${o.sync}` : ''}
                  </text>
                  {o.role === 'standby' && o.lag_bytes != null && (
                    <text x={STANDBY.w - 12} y={46} className={`flow-rate ${lag > 16 * 1024 * 1024 ? 'red' : lag > 0 ? 'yellow' : 'green'}`} textAnchor="end">
                      {lag === 0 ? 'no lag' : `lag ${bytes(lag)}`}
                    </text>
                  )}
                </g>
              )
            })}
            {others.length > 0 && wal != null && (
              <text x={DB.x + DB.w / 2 + 8} y={dbY + DB.h + STANDBY.gap / 2 + 4} className="flow-sub">WAL {bytes(Math.round(wal))}/s</text>
            )}

            {tables.map((t, i) => {
              const r = rates?.tables.get(tkey(t))
              return (
                <g
                  key={tkey(t)}
                  className="flow-node click"
                  transform={`translate(${TABLE.x} ${tableY(i)})`}
                  onClick={() => onTable({ schema: t.schema, table: t.name })}
                  role="button"
                  aria-label={`${t.schema}.${t.name}: open in Tables`}
                >
                  <title>{`${t.schema}.${t.name}\n${Number(t.live_rows).toLocaleString()} live rows\nClick to open under Tables`}</title>
                  <rect width={TABLE.w} height={TABLE.h} rx={7} className={`flow-box table ${r && (r.read || r.written) ? 'busy' : ''}`} />
                  <text x={12} y={19} className="flow-name">{trim(t.schema === 'public' ? t.name : `${t.schema}.${t.name}`, 24)}</text>
                  <text x={TABLE.w - 12} y={19} className="flow-sub" textAnchor="end">{Number(t.live_rows).toLocaleString()} rows</text>
                  <text x={12} y={36} className="flow-sub">
                    <tspan className="sky">↧ {rate(r?.read ?? 0)}/s</tspan>
                    <tspan dx={12} className="green">↥ {rate(r?.written ?? 0)}/s</tspan>
                  </text>
                </g>
              )
            })}
            {!tables.length && (
              <g transform={`translate(${TABLE.x} ${tableY(0)})`}>
                <rect width={TABLE.w} height={TABLE.h} rx={7} className="flow-box empty" />
                <text x={12} y={28} className="flow-sub">no tables yet</text>
              </g>
            )}

            <g ref={dotLayer} />
          </g>
        </svg>
      </div>
      <div className="flow-legend muted small">
        <span><i className="dot query" /> transactions from apps (shared by busy sessions)</span>
        <span><i className="dot write" /> rows written to a table</span>
        <span><i className="dot read" /> rows read from a table</span>
        {others.length > 0 && <span><i className="dot wal" /> WAL streamed to {leaderHere ? 'standbys' : 'this standby'}</span>}
        <span className="spacer" />
        <span>Updated every second from pg_stat counters. Wheel to zoom, drag to pan, double-click to fit. Click an app for its sessions, a table to open it.</span>
      </div>
    </div>
  )
}
