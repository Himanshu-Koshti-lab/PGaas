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

/** Left rail: brand, the servers PGaas watches, admin screens and the signed-in user. */
export function Sidebar({ me, servers, current, panel, provisioning, onServer, onPanel, onSignOut }: Props) {
  const admin = me.role === 'admin'
  const up = servers?.filter((s) => s.status === 'up').length ?? 0
  return (
    <aside className="sidebar">
      <div className="sb-brand">
        <img src="/favicon.svg" alt="" width={28} height={28} />
        <div>
          <div className="sb-title">PGaas</div>
          <div className="sb-sub">Postgres as a Service</div>
        </div>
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
