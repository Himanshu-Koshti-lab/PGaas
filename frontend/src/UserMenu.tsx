import { useEffect, useRef, useState } from 'react'
import type { Me } from './api'
import { ThemeSwitch } from './theme'

/**
 * Profile menu at the right of the top bar: the avatar opens a panel with who is signed in, the dark / light switch,
 * Change password (Account for Heimdall users) and Sign out. It closes on Escape or a click elsewhere.
 */
export function UserMenu({ me, onAccount, onSignOut }: { me: Me; onAccount: () => void; onSignOut: () => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  const admin = me.role === 'admin'
  return (
    <div className="user-menu" ref={ref}>
      <button ref={button} className="avatar-btn" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}
        aria-label={`Account: ${me.username}`} title={`${me.username} (${me.role})`}>
        <span className="avatar">{me.username.slice(0, 1).toUpperCase()}</span>
      </button>
      {open && (
        <div className="user-menu-panel" role="menu" aria-label="Account">
          <div className="um-user">
            <span className="avatar">{me.username.slice(0, 1).toUpperCase()}</span>
            <div className="um-user-main">
              <div className="um-name">
                {me.username}
                <span className={`tag${admin ? ' admin' : ''}`}>{me.role}</span>
              </div>
              <div className="um-cap">{admin ? 'Users & managed databases' : 'Read-only dashboards'}</div>
            </div>
          </div>
          <div className="user-menu-section">
            <span className="user-menu-label">Theme</span>
            <ThemeSwitch />
          </div>
          <div className="user-menu-actions">
            <button role="menuitem" onClick={() => { setOpen(false); onAccount() }}>
              {me.provider === 'heimdall' ? 'Account' : 'Change password'}
            </button>
            <button role="menuitem" onClick={() => { setOpen(false); onSignOut() }}>⏻ Sign out</button>
          </div>
        </div>
      )}
    </div>
  )
}
