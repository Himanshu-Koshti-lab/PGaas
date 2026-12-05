/** A slim usage bar. Without a tone it turns amber at 70 % and red at 90 %. */
export function Meter({ used, max, tone, wide }: { used: number; max: number; tone?: string; wide?: boolean }) {
  const pct = max > 0 ? Math.min(100, (Math.max(0, used) / max) * 100) : 0
  const auto = pct >= 90 ? 'red' : pct >= 70 ? 'yellow' : 'accent'
  return (
    <span className={`meter ${tone ?? auto}${wide ? ' wide' : ''}`} role="meter" aria-valuenow={used} aria-valuemin={0}
      aria-valuemax={max} title={`${used} / ${max}`}>
      <i style={{ width: `${pct}%` }} />
    </span>
  )
}
