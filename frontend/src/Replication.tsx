import type { ReplicaNode, Replication } from './api'
import { bytes } from './format'

// Plain-ASCII database cylinders: the leader takes reads and writes, a standby only replays the leader's changes.
const LEADER_ART = String.raw`   .-------.
  (    *    )
  |'-------'|
  |  R / W  |
  |  LEADER |
   '-------'`
const STANDBY_ART = String.raw`   .-------.
  (    ~    )
  |'-------'|
  |  R / O  |
  | STANDBY |
   '-------'`

/** One instance. With `db`, also says what this instance holds of that database. */
function NodeCard({ node, db }: { node: ReplicaNode; db?: string }) {
  const leader = node.role === 'leader'
  const lag = Number(node.lag_bytes ?? 0)
  return (
    <div className={`node-card ${leader ? 'leader' : 'standby'}`}>
      <pre className="db-art" aria-hidden="true">{leader ? LEADER_ART : STANDBY_ART}</pre>
      <div className="node-info">
        <div className="node-name">{node.name}</div>
        <span className={`tag ${leader ? 'ok' : 'admin'}`}>{leader ? 'leader' : 'standby'}</span>
        <dl className="node-stats">
          {db && <><dt>{leader ? 'serves' : 'copy of'}</dt><dd className="cyan" title={db}>{db}</dd></>}
          {db && <><dt>access</dt><dd>{leader ? 'reads + writes' : 'failover only'}</dd></>}
          {node.host && node.host !== node.name && <><dt>host</dt><dd>{node.host}</dd></>}
          {node.uptime && <><dt>uptime</dt><dd>{node.uptime}</dd></>}
          {node.state && <><dt>state</dt><dd className={node.state === 'streaming' ? 'green' : 'yellow'}>{node.state}</dd></>}
          {node.sync && <><dt>mode</dt><dd>{node.sync}</dd></>}
          {!leader && node.lag_bytes != null && <><dt>lag</dt><dd className={lag > 16 * 1024 * 1024 ? 'red' : lag > 0 ? 'yellow' : 'green'}>{lag === 0 ? 'none' : `${bytes(lag)}${node.lag_ms ? ` · ${node.lag_ms} ms` : ''}`}</dd></>}
          {node.streaming_for && <><dt>following for</dt><dd>{node.streaming_for}</dd></>}
        </dl>
      </div>
    </div>
  )
}

/** Leader → standbys as ASCII icons, as PGaas sees them from the instance it is connected to. */
export function ReplicationDiagram({ r, db }: { r: Replication; db?: string }) {
  const standbys = r.standbys
  return (
    <>
      <p className="muted small repl-note">
        {r.role === 'standalone'
          ? 'Single instance: nothing takes over if it fails.'
          : `${standbys.length} standby${standbys.length === 1 ? '' : 's'} ${standbys.length === 1 ? 'keeps' : 'keep'} a full copy${db ? ` of ${db}` : ''}, streamed from the leader. If the leader fails, a standby becomes the leader within seconds; apps keep the same address.`}
      </p>
      <div className="replication-row">
        {r.leader ? <NodeCard node={r.leader} db={db} /> : <div className="muted">leader unknown</div>}
        {standbys.length > 0 && <pre className="wal-arrow" aria-label="streams changes to">{'  WAL stream  \n ----------->'}</pre>}
        {standbys.length > 0 && (
          <div className="standby-stack">
            {standbys.map((s) => <NodeCard key={s.name} node={s} db={db} />)}
          </div>
        )}
      </div>
    </>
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
