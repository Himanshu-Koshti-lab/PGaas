import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { explorer, type Row, type Scope, type TableDetail } from './api'
import { DataGrid, type Column } from './DataGrid'

export type Target = { schema: string; table: string }
export const targetKey = (t: Target | Row) => `${t.schema}.${t.table}`

const n = (v: unknown) => (typeof v === 'number' ? v.toLocaleString() : String(v ?? ''))
const yes = (v: unknown) => (v ? <span className="green">✓</span> : <span className="dim">·</span>)

/** Fetch on mount and whenever `deps` change; refetch every `every` ms when given. */
export function useData<T>(load: () => Promise<T>, deps: unknown[], every?: number) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [at, setAt] = useState<Date | null>(null)
  const fetchIt = useCallback(load, deps)
  const reload = useCallback(() => {
    fetchIt()
      .then((d) => { setData(d); setError(null); setAt(new Date()) })
      .catch((e: Error) => setError(e.message))
  }, [fetchIt])
  useEffect(() => {
    reload()
    if (!every) return
    const t = setInterval(reload, every)
    return () => clearInterval(t)
  }, [reload, every])
  return { data, error, at, reload }
}

export function Toolbar({ title, at, onReload, children }: { title?: ReactNode; at: Date | null; onReload: () => void; children?: ReactNode }) {
  return (
    <div className="toolbar">
      {title && <span className="toolbar-title"><span className="prompt">$</span> pgaas {title}<span className="cursor" aria-hidden="true" /></span>}
      {children}
      <span className="dim right">{at ? `updated ${at.toLocaleTimeString()}` : 'loading…'}</span>
      <button onClick={onReload}>↻ refresh</button>
    </div>
  )
}

const TABLE_COLS: Column[] = [
  { key: 'schema' },
  { key: 'table', render: (r) => <span className="cyan">{String(r.table)}</span> },
  { key: 'rows', align: 'right', render: (r) => n(r.rows) },
  { key: 'columns', label: 'cols', align: 'right' },
  { key: 'total_size', label: 'size', align: 'right', sortKey: 'total_bytes' },
  { key: 'index_size', label: 'indexes', align: 'right' },
  { key: 'inserts', label: 'ins', align: 'right', render: (r) => n(r.inserts) },
  { key: 'updates', label: 'upd', align: 'right', render: (r) => n(r.updates) },
  { key: 'deletes', label: 'del', align: 'right', render: (r) => n(r.deletes) },
  { key: 'dead_rows', label: 'dead', align: 'right', render: (r) => n(r.dead_rows) },
  { key: 'seq_scans', label: 'seq scans', align: 'right', render: (r) => n(r.seq_scans) },
  { key: 'idx_scans', label: 'idx scans', align: 'right', render: (r) => n(r.idx_scans) },
]

const COLUMN_COLS: Column[] = [
  { key: 'position', label: '#', align: 'right' },
  { key: 'column', render: (r) => <span className={r.primary_key ? 'yellow' : 'cyan'}>{String(r.column)}</span> },
  { key: 'type', render: (r) => <span className="magenta">{String(r.type)}</span> },
  { key: 'nullable', label: 'null', render: (r) => yes(r.nullable) },
  { key: 'primary_key', label: 'pk', render: (r) => yes(r.primary_key) },
  { key: 'references', label: 'fk →', render: (r) => <span className="blue">{String(r.references)}</span> },
  { key: 'default', render: (r) => <span className="dim">{String(r.default)}</span> },
]

const INDEX_COLS: Column[] = [
  { key: 'name', render: (r) => <span className="cyan">{String(r.name)}</span> },
  { key: 'primary_key', label: 'pk', render: (r) => yes(r.primary_key) },
  { key: 'unique', render: (r) => yes(r.unique) },
  { key: 'size', align: 'right' },
  { key: 'scans', align: 'right', render: (r) => n(r.scans) },
  { key: 'definition', render: (r) => <span className="dim">{String(r.definition)}</span> },
]

const KIND_TONE: Record<string, string> = {
  running: 'green', query: 'cyan', vacuum: 'magenta', autovacuum: 'magenta',
  analyze: 'blue', autoanalyze: 'blue', 'seq scan': 'yellow', 'index scan': 'yellow',
}

const OPS_COLS: Column[] = [
  { key: 'at', label: 'when' },
  { key: 'ago', render: (r) => <span className="dim">{String(r.ago)} ago</span> },
  { key: 'kind', render: (r) => <span className={KIND_TONE[String(r.kind)] ?? ''}>{String(r.kind)}</span> },
  { key: 'user' },
  { key: 'source' },
  { key: 'detail', render: (r) => <span className="op-detail" title={String(r.detail)}>{String(r.detail)}</span> },
]

const pick = (r: Row): Target => ({ schema: String(r.schema), table: String(r.table) })

/**
 * The database section: every user table in a grid, and below it detail tabs (Schema, Recent ops)
 * for the selected table. The largest table is selected to start with.
 */
export function TablesTab({ scope, selected, onSelect }: { scope: Scope; selected: Target | null; onSelect: (t: Target) => void }) {
  const { data, error, at, reload } = useData(() => explorer.tables(scope), [], 10_000)

  useEffect(() => {
    const still = selected && data?.some((r) => targetKey(r) === targetKey(selected))
    if (data?.length && !still) onSelect(pick(data[0]))
  }, [data, selected, onSelect])

  return (
    <div className="tab-body">
      <Toolbar title="tables" at={at} onReload={reload}>
        <span className="dim"># click a table to see its schema and recent operations · click a header to sort</span>
      </Toolbar>
      {error && <pre className="red">error: {error}</pre>}
      {data && (
        <DataGrid
          columns={TABLE_COLS}
          rows={data}
          rowKey={targetKey}
          selected={selected ? targetKey(selected) : null}
          onSelect={(r) => onSelect(pick(r))}
          empty="(no user tables)"
        />
      )}
      {selected && <TableDetailPanel scope={scope} target={selected} />}
    </div>
  )
}

type Detail = 'schema' | 'ops'

function TableDetailPanel({ scope, target }: { scope: Scope; target: Target }) {
  const [tab, setTab] = useState<Detail>('schema')
  return (
    <div className="detail">
      <div className="detail-head">
        <span className="detail-title cyan">{targetKey(target)}</span>
        <nav className="subtabs">
          <button className={tab === 'schema' ? 'active' : ''} onClick={() => setTab('schema')}>Schema</button>
          <button className={tab === 'ops' ? 'active' : ''} onClick={() => setTab('ops')}>Recent ops</button>
        </nav>
      </div>
      {tab === 'schema' ? <SchemaDetail scope={scope} target={target} /> : <OpsDetail scope={scope} target={target} />}
    </div>
  )
}

function SchemaDetail({ scope, target }: { scope: Scope; target: Target }) {
  const { data, error } = useData<TableDetail>(() => explorer.table(scope, target.schema, target.table), [target.schema, target.table])
  if (error) return <pre className="red">error: {error}</pre>
  if (!data) return <div className="dim">loading…</div>
  return (
    <>
      <h3>Columns</h3>
      <DataGrid columns={COLUMN_COLS} rows={data.columns} rowKey={(r) => String(r.column)} />
      <h3>Indexes</h3>
      <DataGrid columns={INDEX_COLS} rows={data.indexes} rowKey={(r) => String(r.name)} empty="(no indexes)" />
    </>
  )
}

function OpsDetail({ scope, target }: { scope: Scope; target: Target }) {
  const [range, setRange] = useState<'table' | 'db'>('table')
  const t = range === 'table' ? target : undefined
  const { data, error, at } = useData(() => explorer.operations(scope, t), [t?.schema, t?.table], 5_000)
  return (
    <>
      <div className="toolbar">
        <span className="toolbar-title">Recent 5 operations</span>
        <span className="seg-toggle">
          <button className={range === 'table' ? 'on' : ''} onClick={() => setRange('table')}>this table</button>
          <button className={range === 'db' ? 'on' : ''} onClick={() => setRange('db')}>whole database</button>
        </span>
        <span className="dim right">{at ? `updated ${at.toLocaleTimeString()} · every 5 s` : 'loading…'}</span>
      </div>
      {error && <pre className="red">error: {error}</pre>}
      {data && <DataGrid columns={OPS_COLS} rows={data} rowKey={(r) => `${r.at}|${r.kind}|${r.detail}`} empty="(no operations recorded yet)" />}
      <p className="dim note">
        Postgres keeps no statement history, so this merges what it does record: the latest statement of each other
        client session, and each table's last vacuum, analyze, sequential scan and index scan. PGaas's own queries are left out.
      </p>
    </>
  )
}
