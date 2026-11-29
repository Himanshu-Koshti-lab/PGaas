export function bar(used: number, max: number, width = 20): string {
  const filled = max > 0 ? Math.round((Math.min(used, max) / max) * width) : 0
  return '█'.repeat(filled) + '░'.repeat(width - filled)
}

export function ms(v: number): string {
  if (v >= 60_000) return `${v / 60_000} min`
  if (v >= 1000) return `${v / 1000} s`
  return `${v} ms`
}
