import type { ReplicaNode, Replication } from './api'
import { bytes } from './format'

/** One instance, compact: role, name, then one line of facts; the rest in the tooltip. With `db`, says what it holds. */
function NodeCard({ node, db }: { node: ReplicaNode; db?: string }) {
  const leader = node.role === 'leader'
  const lag = Number(node.lag_bytes ?? 0)
  const tip = [
    `${node.name} (${node.role})`,
    db && `${leader ? 'serves' : 'copy of'} ${db}: ${leader ? 'reads + writes' : 'failover only'}`,
    node.host && node.host !== node.name && `host ${node.host}`,
    node.uptime && `uptime ${node.uptime}`,
    node.streaming_for && `following for ${node.streaming_for}`,
  ].filter(Boolean).join('\n')
  return (
    <div className={`node-card ${leader ? 'leader' : 'standby'}`} title={tip}>
      <div className="node-head">
        <span className={`node-glyph ${leader ? 'green' : 'sky'}`} aria-hidden="true">{leader ? '▲' : '▽'}</span>
        <span className="node-name">{node.name}</span>
        <span className={`tag ${leader ? 'ok' : 'admin'}`}>{leader ? 'leader · R/W' : 'standby · R/O'}</span>
      </div>
      <div className="node-line dim">
        {leader ? (
          <>{node.host && node.host !== node.name ? node.host : ''}{node.uptime ? ` · up ${node.uptime}` : ''}</>
        ) : (
          <>
            <span className={node.state === 'streaming' ? 'green' : 'yellow'}>{node.state ?? 'following'}</span>
            {node.sync ? ` · ${node.sync}` : ''}
            {node.lag_bytes != null && (
              <> · lag <span className={lag > 16 * 1024 * 1024 ? 'red' : lag > 0 ? 'yellow' : 'green'}>{lag === 0 ? 'none' : `${bytes(lag)}${node.lag_ms ? ` · ${node.lag_ms} ms` : ''}`}</span></>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/** Leader → standbys, compact, as PGaas sees them from the instance it is connected to. */
export function ReplicationDiagram({ r, db }: { r: Replication; db?: string }) {
  const standbys = r.standbys
  const note = r.role === 'standalone'
    ? 'Single instance: nothing takes over if it fails.'
    : `${standbys.length} standby${standbys.length === 1 ? '' : 's'} ${standbys.length === 1 ? 'keeps' : 'keep'} a full copy${db ? ` of ${db}` : ''}, streamed from the leader. If the leader fails, a standby becomes the leader within seconds; apps keep the same address.`
  return (
    <div className="replication-row" title={note}>
      {r.leader ? <NodeCard node={r.leader} db={db} /> : <div className="muted">leader unknown</div>}
      {standbys.length > 0 && <span className="wal-arrow" aria-label="streams WAL to">WAL →</span>}
      {standbys.length > 0 && (
        <div className="standby-stack">
          {standbys.map((s) => <NodeCard key={s.name} node={s} db={db} />)}
        </div>
      )}
      {r.role === 'standalone' && <span className="muted small">single instance: no failover</span>}
    </div>
  )
}

/** One line for the server card: "leader pgaas-db-2 → standby pgaas-db-1 (streaming)". */
export function ReplicationSummary({ r }: { r: Replication }) {
  if (r.role === 'standalone') return <span className="yellow">single instance</span>
  return (
    <>
      <span className="green">▲ {r.leader?.name ?? '?'}</span>
      {r.standbys.map((s) => (
        <span key={s.name}> → <span className="sky">▽ {s.name}</span> <span className="dim">({s.state ?? 'standby'})</span></span>
      ))}
    </>
  )
}
