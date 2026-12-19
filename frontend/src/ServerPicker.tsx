import { useEffect, useRef, useState } from 'react'
import type { ServerSummary } from './api'
import { Meter } from './Meter'

/** One server as the picker shows it: health dot, name, home tag, database count, then connections (or its error). */
function ServerLine({ s, compact }: { s: ServerSummary; compact?: boolean }) {
  const isUp = s.status === 'up'
  return (
    <>
      <span className="srv-line">
        <span className={`dot ${isUp ? 'ok' : 'bad'}`} />
        <span className="srv-name">{s.id}</span>
        {s.primary && <span className="tag">home</span>}
        <span className="srv-num">{isUp ? `${s.databases} db` : 'down'}</span>
      </span>
      {compact ? null : isUp ? (
        <span className="srv-sub">
          <Meter used={s.connections ?? 0} max={s.max_connections ?? 0} />
          <span>{s.connections}/{s.max_connections}</span>
        </span>
      ) : (
        <span className="srv-sub bad-text ellipsis">{s.error}</span>
      )}
    </>
  )
}

/**
 * The server PGaas shows, in the top bar, on one line: its health, name and database count. Click to pick another
 * server from the dropdown, which also shows each one's connections (or its error); address and version in the tooltip. Closes on
 * Escape or a click elsewhere.
 */
export function ServerPicker({ servers, current, onServer }: { servers: ServerSummary[] | null; current: string; onServer: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc, true)
    }
  }, [open])

  const s = servers?.find((x) => x.id === current)
  const up = servers?.filter((x) => x.status === 'up').length ?? 0
  return (
    <div className="srv-picker" ref={ref}>
      <button ref={button} className={`srv-item srv-current${s && s.status !== 'up' ? ' down' : ''}`} onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox" aria-expanded={open}
        title={s ? (s.status === 'up' ? `${s.address} · PostgreSQL ${s.version}` : s.error) : 'Pick a server'}>
        {s ? <ServerLine s={s} compact /> : <span className="srv-line"><span className="muted">connecting<span className="cursor" /></span></span>}
        <span className="srv-caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="srv-menu" role="listbox" aria-label="Servers">
          <div className="srv-menu-head">
            <span>Servers</span>
            <span className="sb-count">{servers ? `${up}/${servers.length} up` : '…'}</span>
          </div>
          {!servers && <div className="sb-empty">connecting<span className="cursor" /></div>}
          {servers?.map((x) => {
            const active = x.id === current
            return (
              <button key={x.id} role="option" aria-selected={active}
                className={`srv-item${active ? ' active' : ''}${x.status === 'up' ? '' : ' down'}`}
                title={x.status === 'up' ? `${x.address} · PostgreSQL ${x.version}` : x.error}
                onClick={() => { onServer(x.id); setOpen(false) }}>
                <ServerLine s={x} />
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
