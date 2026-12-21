import { useState, type ReactNode } from 'react'

/**
 * About (top right, #about): what PGaas is and how an app gets and uses its own database: the registry entry, the
 * app token, pgaas-agent and the Secret the app reads. The diagram plays the six messages of that flow in order, as
 * a dot moving along each link, so it is clear who talks to whom and in which order.
 */

// ---- the moving diagram ----

const W = 1100
const H = 390
const BOX = { w: 210, h: 64 }

type Node = { id: string; x: number; y: number; title: string; sub: string; tone: 'accent' | 'ok' | 'violet' | 'sky' | 'muted' }

const NODES: Node[] = [
  { id: 'registry', x: 445, y: 16, title: 'Registry', sub: 'registry/databases.json', tone: 'muted' },
  { id: 'agent', x: 20, y: 160, title: 'pgaas-agent', sub: 'next to your app', tone: 'violet' },
  { id: 'pgaas', x: 445, y: 160, title: 'PGaas', sub: 'provisioning API', tone: 'accent' },
  { id: 'postgres', x: 870, y: 160, title: 'PostgreSQL', sub: '<app>-<env>-host-request-db', tone: 'sky' },
  { id: 'secret', x: 20, y: 310, title: 'Secret <app>-db', sub: 'env vars for your app', tone: 'muted' },
  { id: 'app', x: 445, y: 310, title: 'Your app', sub: 'envFrom: secretRef', tone: 'ok' },
]

const at = (id: string) => NODES.find((n) => n.id === id)!
const cx = (n: Node) => n.x + BOX.w / 2
const cy = (n: Node) => n.y + BOX.h / 2

type Step = { n: number; label: string; detail: string; path: string; lx: number; ly: number; anchor?: 'start' | 'middle' | 'end' }

/** The six messages, in the order they happen. Paths run from sender to receiver. */
function steps(): Step[] {
  const reg = at('registry'), agent = at('agent'), pgaas = at('pgaas'), pg = at('postgres'), secret = at('secret'), app = at('app')
  return [
    { n: 1, label: 'reads the registry', detail: 'every 2 min',
      path: `M${cx(reg)},${reg.y + BOX.h} L${cx(pgaas)},${pgaas.y}`, lx: cx(reg) + 10, ly: 120, anchor: 'start' },
    { n: 2, label: 'asks with its app token', detail: 'POST /api/v1/databases/<app>/<env>',
      path: `M${agent.x + BOX.w},${cy(agent) - 12} L${pgaas.x},${cy(pgaas) - 12}`, lx: (agent.x + BOX.w + pgaas.x) / 2, ly: cy(agent) - 40 },
    { n: 3, label: 'creates the database', detail: 'and its owner login, if missing',
      path: `M${pgaas.x + BOX.w},${cy(pgaas)} L${pg.x},${cy(pg)}`, lx: (pgaas.x + BOX.w + pg.x) / 2, ly: cy(pg) - 28 },
    { n: 4, label: 'sends signed credentials', detail: 'POST <url>/pgaas/credentials',
      path: `M${pgaas.x},${cy(pgaas) + 12} L${agent.x + BOX.w},${cy(agent) + 12}`, lx: (agent.x + BOX.w + pgaas.x) / 2, ly: cy(agent) + 36 },
    { n: 5, label: 'writes the Secret', detail: '',
      path: `M${cx(agent)},${agent.y + BOX.h} L${cx(secret)},${secret.y}`, lx: cx(agent) + 10, ly: (agent.y + BOX.h + secret.y) / 2 + 4, anchor: 'start' },
    { n: 6, label: 'connects with its own login', detail: 'JDBC / DATABASE_URL on :5432',
      path: `M${app.x + BOX.w},${cy(app)} C${pg.x - 40},${cy(app)} ${cx(pg)},${cy(app)} ${cx(pg)},${pg.y + BOX.h}`, lx: app.x + BOX.w + 20, ly: cy(app) + 26, anchor: 'start' },
  ]
}

const CYCLE = 12 // seconds for the whole flow; each step gets CYCLE / 6
const tone = (t: Node['tone']) =>
  t === 'accent' ? 'var(--accent)' : t === 'ok' ? 'var(--ok)' : t === 'violet' ? 'var(--violet)' : t === 'sky' ? 'var(--sky)' : 'var(--muted)'

/** One SMIL timeline (keyTimes) per step: hidden, then travels during its slot, then hidden until the cycle repeats. */
function slot(i: number) {
  const s = i / 6
  const e = (i + 0.8) / 6
  return { s, e }
}

export function FlowDiagram() {
  const list = steps()
  return (
    <svg className="about-flow" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label="How an app gets its database: PGaas reads the registry; pgaas-agent asks PGaas with the app token; PGaas creates the database in PostgreSQL and sends signed credentials to the agent; the agent writes a Secret; the app reads it and connects to PostgreSQL.">
      <defs>
        <marker id="about-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="var(--faint)" />
        </marker>
      </defs>
      {list.map((st) => (
        <path key={`l${st.n}`} id={`about-step-${st.n}`} d={st.path} className="about-link" markerEnd="url(#about-arrow)" />
      ))}
      {list.map((st, i) => {
        const { s, e } = slot(i)
        const keyTimes = `0;${s.toFixed(3)};${e.toFixed(3)};1`
        return (
          <g key={`d${st.n}`}>
            <circle r="6" className="about-dot" opacity="0">
              <animateMotion dur={`${CYCLE}s`} repeatCount="indefinite" calcMode="linear" keyPoints="0;0;1;1" keyTimes={keyTimes}>
                <mpath href={`#about-step-${st.n}`} />
              </animateMotion>
              <animate attributeName="opacity" dur={`${CYCLE}s`} repeatCount="indefinite" calcMode="discrete"
                values="0;1;0;0" keyTimes={`0;${s.toFixed(3)};${e.toFixed(3)};1`} />
            </circle>
            <text x={st.lx} y={st.ly} textAnchor={st.anchor ?? 'middle'} className="about-step">
              <tspan className="about-step-n">{st.n}</tspan> {st.label}
              <animate attributeName="opacity" dur={`${CYCLE}s`} repeatCount="indefinite" calcMode="discrete"
                values="0.55;1;0.55;0.55" keyTimes={keyTimes} />
            </text>
            {st.detail && (
              <text x={st.lx} y={st.ly + 14} textAnchor={st.anchor ?? 'middle'} className="about-step-detail">{st.detail}</text>
            )}
          </g>
        )
      })}
      {NODES.map((n) => (
        <g key={n.id}>
          <rect x={n.x} y={n.y} width={BOX.w} height={BOX.h} rx="10" className="about-node" style={{ stroke: tone(n.tone) }} />
          <text x={cx(n)} y={n.y + 27} textAnchor="middle" className="about-node-title" style={{ fill: tone(n.tone) }}>{n.title}</text>
          <text x={cx(n)} y={n.y + 46} textAnchor="middle" className="about-node-sub">{n.sub}</text>
        </g>
      ))}
    </svg>
  )
}

// ---- the page ----

function Code({ children }: { children: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard?.writeText(children).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200) })
  }
  return (
    <div className="about-code">
      <button className="about-copy" onClick={copy} title="Copy">{copied ? 'copied' : 'copy'}</button>
      <pre>{children}</pre>
    </div>
  )
}

function Card({ n, title, children }: { n?: number; title: string; children: ReactNode }) {
  return (
    <section className="card about-card">
      <div className="card-head">
        {n !== undefined && <span className="about-n">{n}</span>}
        <span className="card-title">{title}</span>
      </div>
      <div className="card-body">{children}</div>
    </section>
  )
}

type Stack = 'spring' | 'node' | 'psql'

const STACKS: Record<Stack, [string, string, string]> = {
  spring: [
    'Spring Boot',
    'Spring Boot reads SPRING_DATASOURCE_URL, _USERNAME and _PASSWORD on its own. Add the driver and nothing else:',
    `<!-- pom.xml -->
<dependency>
  <groupId>org.postgresql</groupId>
  <artifactId>postgresql</artifactId>
  <scope>runtime</scope>
</dependency>`,
  ],
  node: [
    'Node.js',
    'DATABASE_URL is postgresql://user:password@host:port/database, already URL-escaped:',
    `import pg from 'pg'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const { rows } = await pool.query('select now()')`,
  ],
  psql: [
    'psql / libpq',
    'PGHOST, PGPORT, PGDATABASE, PGUSER and PGPASSWORD are set, so libpq clients need no arguments:',
    `kubectl exec -it deploy/orders -- psql -c 'select current_database()'`,
  ],
}

const TALKS: [string, string, string, string][] = [
  ['PGaas → registry', 'reads registry/databases.json', 'every 2 min, or ⟳ in the status bar', 'the file is the access list'],
  ['pgaas-agent → PGaas', 'POST /api/v1/databases/<app>/<env>', 'on start, and when asked again', 'Bearer app token (PGaas keeps only its SHA-256)'],
  ['PGaas → PostgreSQL', 'creates the database and its owner login', 'only if it does not exist yet', "PGaas's provisioning login"],
  ['PGaas → pgaas-agent', 'POST <url>/pgaas/credentials', 'after creating; retried with backoff', 'X-PGaas-Signature (HMAC-SHA256) + timestamp ≤ 5 min; only to the url in the registry'],
  ['pgaas-agent → Kubernetes', 'creates / patches Secret <app>-db', 'after a valid delivery', 'a Role that may write only that Secret'],
  ['your app → PostgreSQL', 'SQL on :5432', 'all the time', "the database's own owner login; PGaas is not in the path"],
]

export function About() {
  const [stack, setStack] = useState<Stack>('spring')
  const [title, hint, code] = STACKS[stack]
  return (
    <div className="tab-body about">
      <section className="about-hero">
        <h2>PGaas — Postgres as a Service</h2>
        <p className="muted">
          One console that watches your PostgreSQL servers read-only, and hands each app its own database. An app is
          listed in the registry, asks once with its token, and gets credentials delivered to a Kubernetes Secret. Its
          code does not change: it reads ordinary environment variables.
        </p>
      </section>

      <section className="card about-card">
        <div className="card-head">
          <span className="card-title">How your app talks to PGaas</span>
          <span className="crumb-note">the six messages, in order</span>
        </div>
        <div className="card-body about-flow-wrap"><FlowDiagram /></div>
      </section>

      <h3 className="about-h">Connect your app in four steps</h3>
      <div className="about-steps">
        <Card n={1} title="Add your app to the registry">
          <p>Open a pull request that adds one entry to <code>registry/databases.json</code>. The <code>url</code> is the
            agent's Service: PGaas sends credentials nowhere else.</p>
          <Code>{`{ "app": "orders", "env": "dev",
  "url": "http://orders-pgaas-agent.orders.svc.cluster.local:8080" }`}</Code>
          <p className="muted">Your database will be <code>orders-dev-host-request-db</code>, owned by a login of the same name.</p>
        </Card>
        <Card n={2} title="Get an app token">
          <p>After the merge, a PGaas admin opens <b>manage ›</b> on the app's row in the Databases table and clicks
            <b> Issue token</b>. It is shown once. Store it in your namespace without echoing it:</p>
          <Code>{`kubectl -n orders create secret generic orders-pgaas-token \\
  --from-literal=PGAAS_TOKEN="$TOKEN"`}</Code>
        </Card>
        <Card n={3} title="Run pgaas-agent next to your app">
          <p>Copy TaskManager's <code>deploy/30-pgaas-agent.yaml</code> and change the names. The agent asks for the
            database, checks the signed delivery and writes the Secret.</p>
          <Code>{`env:
  - { name: PGAAS_APP, value: orders }
  - { name: PGAAS_ENV, value: dev }
  - name: PGAAS_TOKEN
    valueFrom:
      secretKeyRef: { name: orders-pgaas-token, key: PGAAS_TOKEN }`}</Code>
        </Card>
        <Card n={4} title="Point your app at the Secret">
          <p>Your pods wait until <code>orders-db</code> exists, then start with the credentials as environment variables.</p>
          <Code>{`envFrom:
  - secretRef: { name: orders-db }`}</Code>
        </Card>
      </div>

      <section className="card about-card">
        <div className="card-head">
          <span className="card-title">Use it from your code</span>
          <span className="spacer" />
          <div className="about-stacks" role="tablist" aria-label="Stack">
            {(Object.keys(STACKS) as Stack[]).map((s) => (
              <button key={s} role="tab" aria-selected={stack === s} className={stack === s ? 'active' : ''} onClick={() => setStack(s)}>
                {STACKS[s][0]}
              </button>
            ))}
          </div>
        </div>
        <div className="card-body">
          <p>{hint}</p>
          <Code>{code}</Code>
          <p className="muted">Not in Kubernetes? Receive <code>POST /pgaas/credentials</code> yourself and check
            <code> X-PGaas-Signature</code>: see <code>registry/README.md</code>.</p>
        </div>
      </section>

      <section className="card about-card">
        <div className="card-head">
          <span className="card-title">Who talks to whom</span>
        </div>
        <div className="grid-wrap">
          <table className="grid about-talks">
            <thead><tr><th>from → to</th><th>what</th><th>when</th><th>secured by</th></tr></thead>
            <tbody>
              {TALKS.map(([who, what, when, how]) => (
                <tr key={who}><td><b>{who}</b></td><td><code>{what}</code></td><td className="muted">{when}</td><td>{how}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="muted about-foot">
        The monitoring side stays read-only: the dashboards use only fixed <code>GET</code> endpoints over read-only
        pools. Full guide: <code>docs/database-setup.md</code> · agent: <code>agent/README.md</code>.
      </p>
    </div>
  )
}
