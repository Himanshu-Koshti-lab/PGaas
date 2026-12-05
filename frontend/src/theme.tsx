import { useState } from 'react'

export type Theme = 'dark' | 'light'
const KEY = 'pgaas-theme'

/** The saved choice, else the system setting. index.html applies the same rule before the first paint. */
function current(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
}

function apply(theme: Theme) {
  const root = document.documentElement
  // Fade colours for the moment of the switch only, so normal hovers stay instant.
  root.classList.add('theme-switching')
  root.dataset.theme = theme
  window.setTimeout(() => root.classList.remove('theme-switching'), 300)
  try { localStorage.setItem(KEY, theme) } catch { /* private mode: the choice lasts for this page only */ }
}

/** Dark / light switch. The choice is kept in this browser. */
export function ThemeSwitch({ className = '' }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>(current)
  const pick = (t: Theme) => { if (t !== theme) { apply(t); setTheme(t) } }
  return (
    <div className={`theme-switch ${className}`} role="radiogroup" aria-label="Colour theme">
      <button type="button" role="radio" aria-checked={theme === 'dark'} className={theme === 'dark' ? 'on' : ''} onClick={() => pick('dark')}>{'\u263E\uFE0E'} Dark</button>
      <button type="button" role="radio" aria-checked={theme === 'light'} className={theme === 'light' ? 'on' : ''} onClick={() => pick('light')}>{'\u2600\uFE0E'} Light</button>
    </div>
  )
}
