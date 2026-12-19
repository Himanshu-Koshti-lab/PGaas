import { Fragment, useMemo, useState, type ReactNode } from 'react'
import type { Row } from './api'

export interface Column {
  key: string
  label?: string
  align?: 'right'
  /** Key to sort by when it differs from the displayed one (e.g. bytes behind a pretty size). */
  sortKey?: string
  render?: (row: Row) => ReactNode
}

interface Props {
  columns: Column[]
  rows: Row[]
  rowKey: (row: Row) => string
  selected?: string | null
  onSelect?: (row: Row) => void
  onOpen?: (row: Row) => void
  empty?: string
  /** Show the "(n rows)" line under the grid. */
  footer?: boolean
  /** A panel shown under a row across all columns (e.g. its open settings); null for none. */
  detail?: (row: Row) => ReactNode
  /** Extra class names for a row. */
  rowClass?: (row: Row) => string
}

function compare(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true })
}

/** Terminal-styled table with click-to-sort headers and optional row selection. */
export function DataGrid({ columns, rows, rowKey, selected, onSelect, onOpen, empty = '(0 rows)', footer = true, detail, rowClass }: Props) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null)

  const sorted = useMemo(() => {
    if (!sort) return rows
    return [...rows].sort((x, y) => sort.dir * compare(x[sort.key], y[sort.key]))
  }, [rows, sort])

  const toggle = (c: Column) => {
    const key = c.sortKey ?? c.key
    setSort((s) => (s?.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 }))
  }

  if (rows.length === 0) return <div className="dim grid-empty">{empty}</div>

  return (
    <div className="grid-wrap">
      <table className="grid">
        <thead>
          <tr>
            {columns.map((c) => {
              const active = sort?.key === (c.sortKey ?? c.key)
              return (
                <th key={c.key} className={c.align} onClick={() => toggle(c)} title="sort">
                  {c.label ?? c.key}
                  <span className="sort">{active ? (sort!.dir === 1 ? ' ▲' : ' ▼') : ''}</span>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            const k = rowKey(r)
            const more = detail?.(r)
            return (
              <Fragment key={k}>
              <tr
                className={[onSelect ? 'clickable' : '', selected === k ? 'selected' : '', rowClass?.(r) ?? ''].join(' ')}
                onClick={() => onSelect?.(r)}
                onDoubleClick={() => onOpen?.(r)}
              >
                {columns.map((c) => (
                  <td key={c.key} className={c.align}>
                    {c.render ? c.render(r) : String(r[c.key] ?? '')}
                  </td>
                ))}
              </tr>
              {more && <tr className="detail-row"><td colSpan={columns.length}>{more}</td></tr>}
              </Fragment>
            )
          })}
        </tbody>
      </table>
      {footer && <div className="dim grid-foot">({rows.length} row{rows.length === 1 ? '' : 's'})</div>}
    </div>
  )
}
