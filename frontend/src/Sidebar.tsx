import { useEffect, useState } from 'react'
import type { Me, ServerSummary } from './api'
import { Meter } from './Meter'
import { ThemeSwitch } from './theme'

export type Panel = 'console' | 'instances' | 'registry' | 'users' | 'account'

interface Props {
  me: Me
  servers: ServerSummary[] | null
  current: string
  panel: Panel
  /** Managed databases and Registry need provisioning on. */
  provisioning: boolean
  onServer: (id: string) => void
  onPanel: (panel: Panel) => void
  onSignOut: () => void
}

const COLLAPSED_KEY = 'pgaas-sidebar-collapsed'

/** Collapsed or not, remembered in this browser. Ctrl+B (⌘B) toggles it too. */
function useCollapsed() {
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(COLLAPSED_KEY) === 'true' } catch { return false }
  })
  useEffect(() => {
    try { localStorage.setItem(COLLAPSED_KEY, String(collapsed)) } catch { /* private mode: lasts for this page */ }
  }, [collapsed])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); setCollapsed((c) => !c) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return [collapsed, () => setCollapsed((c) => !c)] as const
}

/**
 * Left rail: brand, the servers PGaas watches, admin screens and the signed-in user. Collapses to a narrow rail of
 * icons (names in tooltips) with the « button or Ctrl+B.
 */
export function Sidebar({ me, servers, current, panel, provisioning, onServer, onPanel, onSignOut }: Props) {
  const admin = me.role === 'admin'
  const up = servers?.filter((s) => s.status === 'up').length ?? 0
  const [collapsed, toggle] = useCollapsed()
  if (collapsed) {
    return (
      <aside className="sidebar collapsed" aria-label="Sidebar (collapsed)">
        <div className="sb-brand">
          <img src="/favicon.svg" alt="PGaas" width={28} height={28} title="PGaas: Postgres as a Service" />
        </div>
        <button className="icon-btn sb-toggle" onClick={toggle} title="Expand sidebar (Ctrl+B)" aria-label="Expand sidebar" aria-expanded={false}>»</button>
        <nav className="sb-nav" aria-label="Servers">
          {servers?.map((s) => {
            const isUp = s.status === 'up'
            const active = panel === 'console' && s.id === current
            return (
              <button key={s.id} className={`rail-item${active ? ' active' : ''}${isUp ? '' : ' down'}`} onClick={() => onServer(s.id)}
                title={isUp ? `${s.id} · ${s.databases} db · ${s.connections}/${s.max_connections} connections · PG ${s.version}` : `${s.id}: ${s.error}`}
                aria-label={s.id} aria-current={active ? 'true' : undefined}>
                <span className="rail-abbr">{s.id.slice(0, 2).toUpperCase()}</span>
                <span className={`dot ${isUp ? 'ok' : 'bad'}`} />
              </button>
            )
          })}
        </nav>
        {admin && (
          <nav className="sb-links" aria-label="Admin">
            {provisioning && <RailItem glyph="◫" label="Managed databases" active={panel === 'instances'} onClick={() => onPanel('instances')} />}
            {provisioning && <RailItem glyph="☰" label="Registry" active={panel === 'registry'} onClick={() => onPanel('registry')} />}
            <RailItem glyph="◉" label="Users" active={panel === 'users'} onClick={() => onPanel('users')} />
          </nav>
        )}
        <div className="sb-session">
          <button className={`avatar avatar-btn${panel === 'account' ? ' active' : ''}`} onClick={() => onPanel('account')}
            title={`${me.username} (${me.role}): change password`} aria-label="Change password">
            {me.username.slice(0, 1).toUpperCase()}
          </button>
          <ThemeSwitch compact />
          <button className="icon-btn sb-signout" onClick={onSignOut} title="Sign out" aria-label="Sign out">⏻</button>
        </div>
      </aside>
    )
  }
  return (
    <aside className="sidebar">
      <div className="sb-brand">
        <img src="/favicon.svg" alt="" width={28} height={28} />
        <div>
          <div className="sb-title">PGaas</div>
          <div className="sb-sub">Postgres as a Service</div>
        </div>
        <button className="icon-btn sb-toggle" onClick={toggle} title="Collapse sidebar (Ctrl+B)" aria-label="Collapse sidebar" aria-expanded>«</button>
      </div>

      <div className="sb-section">
        <span>Servers</span>
        <span className="sb-count">{servers ? `${up}/${servers.length}` : '…'}</span>
      </div>
      <nav className="sb-nav" aria-label="Servers">
        {!servers && <div className="sb-empty">connecting<span className="cursor" /></div>}
        {servers?.map((s) => {
          const isUp = s.status === 'up'
          const active = panel === 'console' && s.id === current
          return (
            <button key={s.id} className={`srv-item${active ? ' active' : ''}${isUp ? '' : ' down'}`}
              onClick={() => onServer(s.id)} title={isUp ? `${s.address} · ${s.database}` : s.error}
              aria-current={active ? 'true' : undefined}>
              <span className="srv-line">
                <span className={`dot ${isUp ? 'ok' : 'bad'}`} />
                <span className="srv-name">{s.id}</span>
                {s.primary && <span className="tag">home</span>}
                <span className="srv-num">{isUp ? `${s.databases} db` : 'down'}</span>
              </span>
              {isUp ? (
                <span className="srv-sub">
                  <Meter used={s.connections ?? 0} max={s.max_connections ?? 0} />
                  <span>{s.connections}/{s.max_connections}</span>
                  <span className="faint">PG {s.version}</span>
                </span>
              ) : (
                <span className="srv-sub bad-text ellipsis">{s.error}</span>
              )}
            </button>
          )
        })}
      </nav>

      {admin && (
        <>
          <div className="sb-section"><span>Admin</span></div>
          <nav className="sb-links" aria-label="Admin">
            {provisioning && <NavItem glyph="◫" label="Managed databases" active={panel === 'instances'} onClick={() => onPanel('instances')} />}
            {provisioning && <NavItem glyph="☰" label="Registry" active={panel === 'registry'} onClick={() => onPanel('registry')} />}
            <NavItem glyph="◉" label="Users" active={panel === 'users'} onClick={() => onPanel('users')} />
          </nav>
        </>
      )}

      <div className="sb-session">
        <div className="sb-user">
          <span className="avatar">{me.username.slice(0, 1).toUpperCase()}</span>
          <div className="sb-user-main">
            <div className="sb-user-name">
              {me.username}
              <span className={`tag${admin ? ' admin' : ''}`}>{me.role}</span>
            </div>
            <div className="sb-user-cap">{admin ? 'Users, registry & managed databases' : 'Read-only dashboards'}</div>
          </div>
        </div>
        <ThemeSwitch />
        <div className="sb-actions">
          <button className={panel === 'account' ? 'active' : ''} onClick={() => onPanel('account')}>Change password</button>
          <button className="sb-signout" onClick={onSignOut}>Sign out</button>
        </div>
      </div>
    </aside>
  )
}

function NavItem({ glyph, label, active, onClick }: { glyph: string; label: string; active: boolean; onClick: () => void }) {
  return (
    <button className={`nav-item${active ? ' active' : ''}`} onClick={onClick} aria-current={active ? 'page' : undefined}>
      <span className="nav-glyph">{glyph}</span>
      <span>{label}</span>
    </button>
  )
}

function RailItem({ glyph, label, active, onClick }: { glyph: string; label: string; active: boolean; onClick: () => void }) {
  return (
    <button className={`rail-item${active ? ' active' : ''}`} onClick={onClick} title={label} aria-label={label}
      aria-current={active ? 'page' : undefined}>
      <span className="nav-glyph">{glyph}</span>
    </button>
  )
}
