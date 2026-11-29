import type { Row } from './api'

const MAX_CELL = 60

function cell(v: unknown): string {
  if (v === null || v === undefined) return ''
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
  return s.length > MAX_CELL ? s.slice(0, MAX_CELL - 1) + '…' : s
}

/** psql-style table. */
export function table(rows: Row[]): string {
  if (rows.length === 0) return '(0 rows)'
  const cols = Object.keys(rows[0])
  const data = rows.map((r) => cols.map((c) => cell(r[c])))
  const widths = cols.map((c, i) => Math.max(c.length, ...data.map((d) => d[i].length)))
  const line = (cells: string[]) => ' ' + cells.map((c, i) => c.padEnd(widths[i])).join(' │ ')
  const sep = '─' + widths.map((w) => '─'.repeat(w)).join('─┼─') + '─'
  const out = [line(cols), sep, ...data.map(line)]
  out.push(`(${rows.length} row${rows.length === 1 ? '' : 's'})`)
  return out.join('\n')
}

/** Aligned "key  value" list. */
export function kv(pairs: [string, unknown][]): string {
  const w = Math.max(...pairs.map(([k]) => k.length))
  return pairs.map(([k, v]) => `  ${k.padEnd(w)}  ${cell(v)}`).join('\n')
}

export function bar(used: number, max: number, width = 20): string {
  const filled = max > 0 ? Math.round((Math.min(used, max) / max) * width) : 0
  return '█'.repeat(filled) + '░'.repeat(width - filled)
}

export function ms(v: number): string {
  if (v >= 60_000) return `${v / 60_000} min`
  if (v >= 1000) return `${v / 1000} s`
  return `${v} ms`
}
