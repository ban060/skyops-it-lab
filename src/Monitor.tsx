import { useEffect, useState } from 'react'
import {
  Activity,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  ArrowRightLeft,
  Check,
  ChevronRight,
  ChevronLeft,
  ClipboardList,
  Database,
  Layers,
  MessagesSquare,
  Monitor,
  Plane,
  RadioTower,
  Router,
  Search,
  CalendarDays,
  SlidersHorizontal,
  SquareTerminal,
  X,
} from 'lucide-react'
import { clock, msgKind, useLab, type Message, type Flight } from './lab'
import './monitor.css'

const icons = [Plane, RadioTower, Router, Layers, Monitor, Database]
const rows = 12
export const ticketNames = { open: '待接手', working: '处理中', verified: '已验证', closed: '已关闭' }

// The ground ledger records the local act of sending or receiving. Only completed
// downlinks can appear here. The UI never infers missing messages from aircraft data.
function groundTime(m: Message) {
  return m.dir === 'UP' ? m.created : m.updated
}
function groundRecords(messages: Message[]) {
  return messages
    .filter((m) => m.dir === 'UP' || m.status === 'DELIVERED')
    .sort((a, b) => groundTime(b) - groundTime(a))
}
function recentTraffic(list: Message[], now: number) {
  const bins = Array.from({ length: 30 }, (_, i) => ({ time: now - (30 - i) * 60, up: 0, down: 0 }))
  for (const m of list) {
    const age = now - groundTime(m)
    if (age < 0 || age >= 1800) continue
    const bucket = bins[29 - Math.floor(age / 60)]
    bucket[m.dir === 'UP' ? 'up' : 'down']++
  }
  return bins
}
type Traffic = ReturnType<typeof recentTraffic>
function PathPanel() {
  const { s, go } = useLab()
  return (
    <section className="topology">
      <div className="topo-head">
        <h2>
          <Activity size={19} />
          空地系统架构
        </h2>
        <div>
          <span>
            <SquareTerminal size={15} /> 选择主机登录
          </span>
        </div>
      </div>
      <div className="nodes">
        {s.hosts.map((h, i) => {
          const Icon = icons[i]
          return (
            <button
              key={h.name}
              className="node"
              title={h.name + ' · ' + h.role + ' · 打开登录页'}
              onClick={() => go('terminal', undefined, h.name)}
            >
              <div className="node-img">
                <Icon size={29} strokeWidth={1.7} fill={i === 0 ? 'currentColor' : 'none'} />
              </div>
              <strong>{h.label}</strong>
              <code>{h.name}</code>
              {i < 5 && (
                <span className="beam">
                  <i />
                  <i />
                </span>
              )}
            </button>
          )
        })}
      </div>
    </section>
  )
}
function Metrics({ stats }: { stats: Traffic }) {
  const { s, go } = useLab()
  const up = stats.reduce((a, b) => a + b.up, 0)
  const down = stats.reduce((a, b) => a + b.down, 0)
  const todo = s.tickets.filter((t) => t.status !== 'closed').length
  const active = s.flights.filter((f) => f.ground === 'OFF').length
  const data = [
    {
      name: '当日航班',
      icon: CalendarDays,
      num: s.flights.length,
      color: 'blue',
      click: () => go('ground'),
    },
    {
      name: '空中航班',
      icon: Plane,
      num: active,
      color: 'green',
      click: () => go('ground'),
    },
    {
      name: '近 30 分钟收发',
      icon: ArrowRightLeft,
      num: up + down,
      color: 'purple',
      click: () => go('trace', undefined, 'recent'),
    },
    {
      name: '待办工单',
      icon: ClipboardList,
      num: todo,
      color: 'amber',
      click: () => go('tickets'),
    },
  ]
  return (
    <div className="lab-metrics">
      {data.map(({ name, icon: Icon, num, color, click }, i) => (
        <button key={name} className={'panel lab-metric ' + color} onClick={click}>
          <span className="lab-metric-icon">
            <Icon size={22} />
          </span>
          <div>
            <span>{name}</span>
            <strong>{num}</strong>
          </div>
          {i === 2 && (
            <div className="volumes">
              <small title="地面发出">
                <ArrowUpRight size={15} />
                {up}
              </small>
              <small title="地面收到">
                <ArrowDownLeft size={15} />
                {down}
              </small>
            </div>
          )}
          <ChevronRight className="metric-hover" size={14} />
        </button>
      ))}
    </div>
  )
}
function TicketSummary() {
  const { s, go, start } = useLab()
  const t = s.tickets[0],
    left = t?.checks.filter((c) => c.done).length
  return (
    <section className="panel summary-inc">
      <div className="panel-heading">
        <h2>
          <ClipboardList size={18} />
          当前工单
        </h2>
        {t && (
          <button className="link" onClick={() => go('tickets')}>
            查看详情
            <ChevronRight size={15} />
          </button>
        )}
      </div>
      {t ? (
        <div className="summary-content">
          <div className="meta">
            <span className={'tag ' + (t.severity === 'P1' ? 'red' : 'amber')}>{t.severity}</span>
            <code>{t.id}</code>
            <time>{clock(t.time, true)}</time>
          </div>
          <h3>
            {t.flight} · {t.title}
          </h3>
          <p>{t.description}</p>
          <div className="check-rate">
            <span>{ticketNames[t.status]}</span>
            <span>
              核验 {left} / {t.checks.length}
            </span>
          </div>
          <div className="check-scale">
            {t.checks.map((check, i) => (
              <i key={i} className={check.done ? 'done' : ''} />
            ))}
          </div>
          <div className="summary-btn">
            <button className="button" onClick={() => go('ground', t.flight, 'detail')}>
              地面核查
            </button>
            <button className="button primary" onClick={() => go('tickets')}>
              {t.status === 'open' ? '进入工单' : t.status === 'closed' ? '查看复盘' : '继续排查'}
              <ArrowRight size={15} />
            </button>
          </div>
        </div>
      ) : (
        <div className="quiet">
          <Check size={22} />
          当前没有待处理工单
          <button className="button primary" onClick={start}>
            选择演练
          </button>
        </div>
      )}
    </section>
  )
}
function Direction({ m }: { m: Message }) {
  return m.dir === 'UP' ? (
    <span className="arrow-info up">
      <ArrowUpRight size={16} />
      上行
    </span>
  ) : (
    <span className="arrow-info down">
      <ArrowDownLeft size={16} />
      下行
    </span>
  )
}
function route(f: Flight) {
  return f.from.code + ' → ' + f.to.code
}
function List({ brief = false, list, pick }: { brief?: boolean; list: Message[]; pick: (m: Message) => void }) {
  const { s } = useLab()
  return (
    <div className="data-wrap">
      <table className="lab-table">
        <thead>
          <tr>
            <th>地面时间</th>
            <th>航班号</th>
            {!brief && <th className="record-tail">机号</th>}
            <th className="record-route">航线</th>
            <th>方向</th>
            <th>业务类型</th>
            {!brief && <th className="record-body">内容摘要</th>}
            <th aria-label="操作"></th>
          </tr>
        </thead>
        <tbody>
          {list.map((m) => {
            const f = s.flights.find((v) => v.id === m.flight)!
            return (
              <tr key={m.id} onClick={() => pick(m)}>
                <td>
                  <time>{clock(groundTime(m), true)}</time>
                </td>
                <td>
                  <button
                    className="msg-link"
                    aria-label={m.flight + (brief ? ' 地面运控' : ' 业务记录') + ' ' + clock(groundTime(m), true)}
                    onClick={(e) => {
                      e.stopPropagation()
                      pick(m)
                    }}
                  >
                    {m.flight}
                  </button>
                </td>
                {!brief && (
                  <td className="record-tail">
                    <code>{f.tail}</code>
                  </td>
                )}
                <td className="record-route">{route(f)}</td>
                <td>
                  <Direction m={m} />
                </td>
                <td>
                  <code className="business-kind">{m.kind}</code>
                  <span className="kind-label">{msgKind[m.kind]}</span>
                </td>
                {!brief && (
                  <td className="record-body">
                    <div>{m.text}</div>
                  </td>
                )}
                <td>
                  <ChevronRight size={15} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {!list.length && <div className="quiet">未找到符合条件的地面收发记录</div>}
    </div>
  )
}
function FlowChart({ stats }: { stats: Traffic }) {
  const [hover, over] = useState(-1)
  const max = Math.max(4, ...stats.flatMap((m) => [m.up, m.down]))
  const point = (n: number, i: number) => [15 + (i * 970) / 29, 107 - (n * 93) / max]
  return (
    <section className="panel flowchart">
      <div className="panel-heading">
        <h2>
          <Activity size={18} />
          地面收发趋势
        </h2>
        <div className="flow-key">
          <span>上行</span>
          <span>下行</span>近 30 分钟 · 条/分
        </div>
      </div>
      <div
        className="lines"
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          over(Math.max(0, Math.min(29, Math.round(((e.clientX - r.left) / r.width) * 29))))
        }}
        onMouseLeave={() => over(-1)}
      >
        <svg width="100%" height="115" viewBox="0 0 1000 115" preserveAspectRatio="none">
          {[0, 1, 2, 3].map((j) => (
            <path key={j} d={'M15 ' + (107 - j * 31) + 'h970'} stroke="#dfe6f1" strokeDasharray="5 5" />
          ))}
          {(['down', 'up'] as const).map((k, i) => {
            const col = i ? '#336af6' : '#13b99a'
            const points = stats.map((n, j) => point(n[k], j))
            const path = points.reduce(
              (a, p, j) =>
                j
                  ? a +
                    ' C' +
                    (p[0] - 20) +
                    ' ' +
                    points[j - 1][1] +
                    ' ' +
                    (p[0] - 13) +
                    ' ' +
                    p[1] +
                    ' ' +
                    p.join(' ')
                  : 'M' + p.join(' '),
              '',
            )
            return (
              <g key={k}>
                <defs>
                  <linearGradient id={k} x1="0" x2="0" y1="0" y2="1">
                    <stop stopColor={col} stopOpacity=".18" />
                    <stop offset="1" stopColor={col} stopOpacity=".005" />
                  </linearGradient>
                </defs>
                <path d={path + ' V107 H15Z'} fill={'url(#' + k + ')'} />
                <path d={path} stroke={col} strokeWidth="2" vectorEffect="non-scaling-stroke" fill="none" />
              </g>
            )
          })}
          {hover >= 0 && (
            <path d={'M' + (15 + (hover * 970) / 29) + ' 0v107'} stroke="#8794a9" strokeDasharray="2 2" />
          )}
        </svg>
        {hover >= 0 && (
          <div className="chart-tip" style={{ left: Math.max(9, Math.min(90, (hover * 100) / 29)) + '%' }}>
            {clock(stats[hover].time)}　上行 {stats[hover].up}　下行 {stats[hover].down}
          </div>
        )}
        <div className="x-labels">
          {[0, 6, 12, 18, 24, 29].map((i) => (
            <span key={i}>{clock(stats[i].time)}</span>
          ))}
        </div>
      </div>
    </section>
  )
}
export function Dashboard() {
  const { s, go } = useLab()
  const records = groundRecords(s.messages)
  const stats = recentTraffic(records, s.now)
  return (
    <div className="dashboard">
      <Metrics stats={stats} />
      <PathPanel />
      <div className="monitor-grid">
        <section className="panel packet-list">
          <div className="panel-heading">
            <h2>
              <MessagesSquare size={18} />
              地面最新收发
            </h2>
            <button className="link" onClick={() => go('trace')}>
              业务监控
              <ChevronRight size={15} />
            </button>
          </div>
          <List brief list={records.slice(0, 6)} pick={(m) => go('ground', m.flight, 'detail')} />
        </section>
        <TicketSummary />
      </div>
      <FlowChart stats={stats} />
    </div>
  )
}

function RecordDetail({ m, close, compare }: { m: Message; close: () => void; compare: () => void }) {
  const { s, go } = useLab()
  const f = s.flights.find((v) => v.id === m.flight)!
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [close])
  return (
    <div
      className="overlay-lab"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section className="sheet panel" role="dialog" aria-modal="true" aria-label="地面业务记录">
        <div className="panel-heading">
          <h2>
            <MessagesSquare size={18} />
            地面业务记录
          </h2>
          <button className="close-x" aria-label="关闭业务记录" autoFocus onClick={close}>
            <X size={19} />
          </button>
        </div>
        <div className="sheet-body">
          <div className="meta">
            <b>{f.id}</b>
            <code>{f.tail}</code>
            {f.from.name} → {f.to.name}
          </div>
          <div className="pair">
            <span>
              <Direction m={m} />　{msgKind[m.kind]} {m.version ? 'V' + m.version : ''}
            </span>
            <span>
              {m.dir === 'UP' ? '地面发出' : '地面收到'} <time>{clock(groundTime(m), true)}</time>
            </span>
          </div>
          <div className="mail-content">{m.text}</div>
          <div className="pair">
            <span>同类对照会列出该时刻前后各 5 分钟内，同方向、同类型的地面收发记录。</span>
          </div>
          <div className="action-set">
            <button className="button" onClick={() => go('ground', m.flight, 'detail')}>
              地面运控
            </button>
            <button className="button primary" onClick={compare}>
              <SlidersHorizontal size={16} />
              同类对照
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}

const timeSeconds = (t: string) => {
  const [h, m, s = 0] = t.split(':').map(Number)
  return h * 3600 + m * 60 + s
}
const nearest = (t: number) => clock((t + 86400) % 86400, true)
export function Trace() {
  const { s, focus } = useLab()
  const [q, setQ] = useState(''),
    [dir, setDir] = useState(''),
    [kind, setKind] = useState(''),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [recent, setRecent] = useState(focus === 'recent')
  const [detail, open] = useState<Message | null>(null),
    [num, setNum] = useState(0)
  const first = from ? timeSeconds(from) : 0
  const last = to ? timeSeconds(to) + (to.length === 5 ? 59 : 0) : 86399
  const term = q.trim().toUpperCase()
  const match = new Set(
    s.flights.filter((f) => [f.id, f.tail].some((v) => v.toUpperCase().includes(term))).map((f) => f.id),
  )
  const filtered = groundRecords(s.messages).filter((m) => {
    if ((dir && m.dir !== dir) || (kind && m.kind !== kind) || !match.has(m.flight)) return false
    const t = groundTime(m)
    if (recent) return t > s.now - 1800 && t <= s.now
    const sec = t % 86400
    return first <= last ? sec >= first && sec <= last : sec >= first || sec <= last
  })
  const pages = Math.max(1, Math.ceil(filtered.length / rows)),
    p = Math.min(num, pages - 1)
  const outbound = filtered.filter((m) => m.dir === 'UP').length
  const flights = new Set(filtered.map((m) => m.flight)).size
  useEffect(() => {
    setNum(0)
  }, [q, dir, kind, from, to, recent])
  function compare(m: Message) {
    setQ('')
    setDir(m.dir)
    setKind(m.kind)
    setRecent(false)
    setFrom(nearest(groundTime(m) - 300))
    setTo(nearest(groundTime(m) + 300))
    setNum(0)
    open(null)
  }
  function reset() {
    setQ('')
    setKind('')
    setDir('')
    setFrom('')
    setTo('')
    setRecent(false)
    setNum(0)
  }
  return (
    <>
      <section className="panel packet-list trace-page">
        <div className="panel-heading">
          <h2>
            <MessagesSquare size={18} />
            地面收发记录
          </h2>
          <small className="ground-source">上行按地面发出时间，下行按地面收到时间 · 北京时间</small>
        </div>
        <div className="trace-filters">
          <label>
            <Search size={16} />
            <input
              aria-label="航班号或机号"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="航班号或机号"
            />
          </label>
          <select aria-label="方向" value={dir} onChange={(e) => setDir(e.target.value)}>
            <option value="">全部方向</option>
            <option value="UP">上行</option>
            <option value="DOWN">下行</option>
          </select>
          <select aria-label="类型" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">全部类型</option>
            {Object.entries(msgKind).map(([k, v]) => (
              <option value={k} key={k}>
                {k} {v}
              </option>
            ))}
          </select>
          <div className="time-range">
            <input
              type="time"
              step={1}
              aria-label="开始时间"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value)
                setRecent(false)
              }}
            />
            至
            <input
              type="time"
              step={1}
              aria-label="结束时间"
              value={to}
              onChange={(e) => {
                setTo(e.target.value)
                setRecent(false)
              }}
            />
          </div>
          <button
            type="button"
            className="button recent-filter"
            aria-pressed={recent}
            onClick={() => {
              setRecent(!recent)
              setFrom('')
              setTo('')
            }}
          >
            近 30 分钟
          </button>
          <button className="link" onClick={reset}>
            清空
          </button>
        </div>
        <div className="ledger-summary">
          <span>
            共 <b>{filtered.length}</b> 条
          </span>
          <span>
            覆盖 <b>{flights}</b> 个航班
          </span>
          <span className="arrow-info up">
            <ArrowUpRight size={15} /> 上行 {outbound}
          </span>
          <span className="arrow-info down">
            <ArrowDownLeft size={15} /> 下行 {filtered.length - outbound}
          </span>
        </div>
        <List list={filtered.slice(p * rows, (p + 1) * rows)} pick={open} />
        <div className="list-pages">
          <span>本轮可见记录 · 选择航班号查看内容并对照同类业务</span>
          <button className="button" aria-label="上一页" disabled={!p} onClick={() => setNum(p - 1)}>
            <ChevronLeft size={15} />
          </button>
          {p + 1} / {pages}
          <button className="button" aria-label="下一页" disabled={p >= pages - 1} onClick={() => setNum(p + 1)}>
            <ChevronRight size={15} />
          </button>
        </div>
      </section>
      {detail && <RecordDetail m={detail} close={() => open(null)} compare={() => compare(detail)} />}
    </>
  )
}
