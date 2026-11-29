import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { explorer, type Row, type TableDetail } from './api'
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

export function Toolbar({ title, at, onReload, children }: { title: ReactNode; at: Date | null; onReload: () => void; children?: ReactNode }) {
  return (
    <div className="toolbar">
      <span className="toolbar-title">{title}</span>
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

export function TablesTab({ selected, onSelect, onOpen }: { selected: Target | null; onSelect: (t: Target) => void; onOpen: (t: Target) => void }) {
  const { data, error, at, reload } = useData(explorer.tables, [], 10_000)
  const pick = (r: Row) => ({ schema: String(r.schema), table: String(r.table) })
  return (
    <div className="tab-body">
      <Toolbar title="Tables" at={at} onReload={reload}>
        <span className="dim">click to select · double-click for schema · click a header to sort</span>
      </Toolbar>
      {error && <pre className="red">error: {error}</pre>}
      {data && (
        <DataGrid
          columns={TABLE_COLS}
          rows={data}
          rowKey={targetKey}
          selected={selected ? targetKey(selected) : null}
          onSelect={(r) => onSelect(pick(r))}
          onOpen={(r) => onOpen(pick(r))}
          empty="(no user tables)"
        />
      )}
    </div>
  )
}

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

const SCHEMA_COLS: Column[] = [
  { key: 'schema', render: (r) => <span className="cyan">{String(r.schema)}</span> },
  { key: 'owner' },
  { key: 'tables', align: 'right' },
  { key: 'views', align: 'right' },
  { key: 'size', align: 'right' },
]

export function SchemaTab({ selected, onSelect }: { selected: Target | null; onSelect: (t: Target) => void }) {
  const tables = useData(explorer.tables, [])
  const schemas = useData(explorer.schemas, [])
  const detail = useData<TableDetail | null>(
    () => (selected ? explorer.table(selected.schema, selected.table) : Promise.resolve(null)),
    [selected?.schema, selected?.table],
  )

  // Nothing selected yet: default to the first (largest) table.
  useEffect(() => {
    if (!selected && tables.data?.length) {
      const r = tables.data[0]
      onSelect({ schema: String(r.schema), table: String(r.table) })
    }
  }, [selected, tables.data, onSelect])

  return (
    <div className="tab-body">
      <Toolbar
        title={<>Schema{selected && <> · <span className="cyan">{targetKey(selected)}</span></>}</>}
        at={detail.at}
        onReload={() => { detail.reload(); schemas.reload(); tables.reload() }}
      >
        <select
          value={selected ? targetKey(selected) : ''}
          onChange={(e) => {
            const r = tables.data?.find((t) => targetKey(t) === e.target.value)
            if (r) onSelect({ schema: String(r.schema), table: String(r.table) })
          }}
        >
          {!selected && <option value="">select a table…</option>}
          {tables.data?.map((t) => <option key={targetKey(t)} value={targetKey(t)}>{targetKey(t)}</option>)}
        </select>
      </Toolbar>
      {detail.error && <pre className="red">error: {detail.error}</pre>}
      {detail.data && (
        <>
          <h3>Columns</h3>
          <DataGrid columns={COLUMN_COLS} rows={detail.data.columns} rowKey={(r) => String(r.column)} />
          <h3>Indexes</h3>
          <DataGrid columns={INDEX_COLS} rows={detail.data.indexes} rowKey={(r) => String(r.name)} empty="(no indexes)" />
        </>
      )}
      <h3>Schemas</h3>
      {schemas.data && <DataGrid columns={SCHEMA_COLS} rows={schemas.data} rowKey={(r) => String(r.schema)} />}
    </div>
  )
}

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

export function OpsTab({ selected }: { selected: Target | null }) {
  const [scope, setScope] = useState<'db' | 'table'>('db')
  const target = scope === 'table' && selected ? selected : undefined
  const { data, error, at, reload } = useData(() => explorer.operations(target), [target?.schema, target?.table], 5_000)
  return (
    <div className="tab-body">
      <Toolbar title="Recent 5 operations" at={at} onReload={reload}>
        <span className="seg-toggle">
          <button className={scope === 'db' ? 'on' : ''} onClick={() => setScope('db')}>whole database</button>
          <button className={scope === 'table' ? 'on' : ''} disabled={!selected} onClick={() => setScope('table')}>
            {selected ? targetKey(selected) : 'no table selected'}
          </button>
        </span>
      </Toolbar>
      {error && <pre className="red">error: {error}</pre>}
      {data && <DataGrid columns={OPS_COLS} rows={data} rowKey={(r) => `${r.at}|${r.kind}|${r.detail}`} empty="(no operations recorded yet)" />}
      <p className="dim note">
        Postgres keeps no statement history, so this merges what it does record: the latest statement of each other
        client session, and each table's last vacuum, analyze, sequential scan and index scan. PGaas's own queries are left out.
        Refreshes every 5 s.
      </p>
    </div>
  )
}
