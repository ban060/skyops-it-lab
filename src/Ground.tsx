import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowDownLeft,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileText,
  Inbox,
  Mail,
  MessageSquareText,
  PlaneTakeoff,
  Radio,
  Search,
  Send,
  X,
  ChartGantt,
  Rows3,
} from 'lucide-react'
import { clock, msgKind, msgStatus, phases, sequence, useLab, type Flight, type Message } from './lab'
import { FlightMap } from './GroundMap'
import './ground.css'

const titleOf = (m: Message) => msgKind[m.kind] + (m.version > 0 ? ' V' + m.version : '')
const bodyOf = (m: Message) => (m.kind === 'ACK' ? '机组已签收飞行资料 V' + m.version : m.text || titleOf(m))
const visible = (m: Message) => m.dir === 'UP' || m.status === 'DELIVERED'
const updated = (m: Message) => (m.dir === 'UP' ? m.created : m.updated)
const recent = (a: Message, b: Message) => updated(b) - updated(a)
const time = (v: number) => clock(v) + (v >= 86400 ? ' +' + Math.floor(v / 86400) : '')
const phaseName = (f: Flight) => phases[f.ground] + (f.ground === 'PLAN' ? '中' : '')
const logTime = (t: number) => (t > 0 ? clock(t, true) : '—')
const kindClass = (m: Message) => (m.status !== 'DELIVERED' ? 'transit' : m.dir === 'UP' ? 'up' : 'down')

type OpenMode = 'messages' | 'TEXT' | 'OFP'
type DrawerState = { id: string; mode: OpenMode; message?: string }
type View = (id: string, mode?: OpenMode, message?: string) => void

function Phase({ f }: { f: Flight }) {
  return (
    <span className={'occ-phase occ-phase-' + f.ground}>
      <i />
      {phaseName(f)}
    </span>
  )
}

function RadioFeed({ messages, view }: { messages: Message[]; view: View }) {
  const [out, setOut] = useState(false)
  const list = messages.filter((m) => m.dir === (out ? 'UP' : 'DOWN'))
  return (
    <section className="occ-box occ-feed">
      <div className="occ-feed-top">
        <h2>
          <Radio size={18} />
          空地通信
        </h2>
        <div className="occ-switch">
          <button aria-pressed={!out} onClick={() => setOut(false)}>
            收件箱
          </button>
          <button aria-pressed={out} onClick={() => setOut(true)}>
            发件箱
          </button>
        </div>
      </div>
      <div className="occ-scroll" key={String(out)}>
        {list.map((m) => (
          <button className="occ-feed-message" key={m.id} onClick={() => view(m.flight, 'messages', m.id)}>
            <span className={'occ-kind occ-' + kindClass(m)}>
              {m.kind === 'OFP' ? (
                <FileText size={18} />
              ) : m.kind === 'ACK' ? (
                <CheckCheck size={18} />
              ) : out ? (
                <ArrowUpRight size={18} />
              ) : (
                <ArrowDownLeft size={18} />
              )}
            </span>
            <span className="occ-message-text">
              <span>
                <b>{m.flight}</b>
                <span>{titleOf(m)}</span>
                <time>{logTime(updated(m))}</time>
              </span>
              <span>
                {out && <em className={'occ-' + kindClass(m)}>{msgStatus[m.status]}</em>}
                {bodyOf(m)}
              </span>
            </span>
          </button>
        ))}
        {!list.length && (
          <div className="occ-empty">
            <Inbox size={28} />
            {out ? '暂无上行报文' : '暂未收到机组报文'}
          </div>
        )}
      </div>
    </section>
  )
}

function GroundDrawer({ entry, close }: { entry: DrawerState; close: () => void }) {
  const { s, go, send } = useLab()
  const [openId, setOpenId] = useState(entry.message || '')
  const [box, setBox] = useState<'all' | 'UP' | 'DOWN'>('all')
  const [kind, setKind] = useState<'TEXT' | 'OFP'>(entry.mode === 'OFP' ? 'OFP' : 'TEXT')
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const history = useRef<HTMLDivElement>(null)
  const f = s.flights.find((v) => v.id === entry.id)!
  const briefing = f
    ? '运控简报 · ' +
      f.id +
      ' / ' +
      f.tail +
      '\n' +
      f.from.name +
      ' (' +
      f.from.code +
      ') → ' +
      f.to.name +
      ' (' +
      f.to.code +
      ')\n预计起降 ' +
      time(f.etd) +
      ' – ' +
      time(f.eta) +
      '，旅客 ' +
      f.pax +
      ' 人。请核对本航段资料并回传签收。'
    : ''
  const [plan, setPlan] = useState(briefing)
  const messages = s.messages.filter((m) => m.flight === entry.id && visible(m)).sort(recent)
  const list = messages.filter((m) => box === 'all' || m.dir === box)
  const ticket = s.tickets.find((t) => t.flight === entry.id && t.status !== 'closed')
  useEffect(() => {
    if (!f) {
      close()
      return
    }
    const before = document.activeElement as HTMLElement | null
    const el = panel.current!
    if (entry.mode !== 'messages') composer.current?.focus()
    else el.focus()
    if (entry.message) el.querySelector('.occ-open-message')?.scrollIntoView({ block: 'nearest' })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      if (e.key !== 'Tab') return
      const items = el.querySelectorAll<HTMLElement>('button:not(:disabled),textarea,select')
      if (!items.length) return
      const first = items[0],
        last = items[items.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      before?.focus({ preventScroll: true })
    }
  }, [])
  if (!f) return null
  const lastPos = messages.find((m) => m.kind === 'POS')
  const phase = sequence.indexOf(f.ground)
  const latest = messages.find((m) => m.dir === 'UP' && m.kind === 'OFP' && m.version === f.groundVer)
  const signed = !!f.groundVer && f.ackVer >= f.groundVer
  const delivered = signed || latest?.status === 'DELIVERED'
  const draft = kind === 'TEXT' ? text : plan
  const limit = kind === 'TEXT' ? 500 : 1500
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!draft.trim() || sending) return
    setSending(true)
    try {
      if (await send({ dir: 'UP', kind, flight: f.id, text: draft.trim() })) {
        if (kind === 'TEXT') setText('')
        else setPlan(briefing)
        setBox('UP')
        setOpenId('')
        if (history.current) history.current.scrollTop = 0
      }
    } finally {
      setSending(false)
    }
  }
  return (
    <div
      className="occ-backdrop"
      onMouseDown={(e) => {
        if (e.currentTarget === e.target) close()
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="地面航班详情"
        tabIndex={-1}
        className="occ-drawer"
      >
        <header className="occ-drawer-head">
          <div>
            <b>{f.id}</b>
            <Phase f={f} />
            <small>
              {f.type} · {f.tail}
            </small>
          </div>
          <button onClick={close} aria-label="关闭航班详情">
            <X size={20} />
          </button>
        </header>
        <div className="occ-drawer-content">
          <div className="occ-business">
            <div className="occ-route-info">
              <div>
                <b>{f.from.code}</b>
                {f.from.name}
              </div>
              <div>
                <span>
                  {time(f.etd)} – {time(f.eta)}
                </span>
                <ArrowRight size={18} />
                <small>预计起降</small>
              </div>
              <div>
                <b>{f.to.code}</b>
                {f.to.name}
              </div>
            </div>
            <div className="occ-report-line">
              {sequence.slice(1).map((item, i) => (
                <div key={item} className={phase > i ? 'occ-received' : ''}>
                  <i>{phase > i ? <Check size={11} /> : null}</i>
                  {item}
                  <span>{phases[item].slice(1)}</span>
                </div>
              ))}
            </div>
            <p>航班动态时间 {logTime(f.groundTime)} · 以地面已收到的报告为准</p>
            {f.ground === 'OFF' && (
              <p className="occ-pos">
                {lastPos ? '位置报告 ' + logTime(lastPos.created) : '航迹参考点'} · {f.lat.toFixed(4)}°N　
                {f.lon.toFixed(4)}°E
              </p>
            )}
          </div>
          {ticket && (
            <button className="occ-ticket" onClick={() => go('tickets', f.id, ticket.id)}>
              <CircleAlert size={16} />
              <span>
                {ticket.id} · {ticket.title}
              </span>
              <ChevronRight size={16} />
            </button>
          )}
          <div className="occ-ofp">
            <div>
              <h3>
                <FileText size={17} />
                飞行资料 OFP
              </h3>
              <b>{f.groundVer ? 'V' + f.groundVer : '尚未下发'}</b>
            </div>
            {f.groundVer > 0 && (
              <div className="occ-stages">
                <span className="occ-complete">
                  <CheckCheck size={14} />
                  已下发
                </span>
                <ChevronRight size={13} />
                <span className={delivered ? 'occ-complete' : ''}>
                  {delivered ? '已送达机上' : latest ? msgStatus[latest.status] : '待确认送达'}
                </span>
                <ChevronRight size={13} />
                <span className={signed ? 'occ-complete' : ''}>{signed ? '机组已签收' : '待签收回执'}</span>
              </div>
            )}
          </div>
          <div className="occ-history">
            <div className="occ-msg-top">
              <h3>
                <MessageSquareText size={16} />
                报文记录
              </h3>
              <div className="occ-switch">
                {(['all', 'DOWN', 'UP'] as const).map((k) => (
                  <button key={k} aria-pressed={box === k} onClick={() => setBox(k)}>
                    {k === 'all' ? '全部' : k === 'DOWN' ? '下行' : '上行'}
                  </button>
                ))}
              </div>
            </div>
            <div className="occ-thread" ref={history}>
              {list.map((m) => {
                const show = openId === m.id
                return (
                  <div key={m.id} className={'occ-message' + (show ? ' occ-open-message' : '')}>
                    <button className="occ-line" aria-expanded={show} onClick={() => setOpenId(show ? '' : m.id)}>
                      <span>
                        <b className={'occ-' + kindClass(m)}>{m.dir === 'UP' ? '上行' : '下行'}</b>
                        <strong>{titleOf(m)}</strong>
                        <time>{logTime(updated(m))}</time>
                        <small className={'occ-' + kindClass(m)}>{msgStatus[m.status]}</small>
                        <ChevronDown size={14} />
                      </span>
                      <span>{bodyOf(m)}</span>
                    </button>
                    {show && (
                      <div className="occ-message-times">
                        <span>
                          {m.dir === 'UP' ? '地面' : '机组'}发送 {logTime(m.created)}
                        </span>
                        {m.status === 'DELIVERED' && (
                          <span>
                            {m.dir === 'UP' ? '机组' : '地面'}收到 {logTime(m.updated)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
              {!list.length && <div className="occ-empty">该航班暂无相关报文</div>}
            </div>
          </div>
        </div>
        <form className="occ-composer" onSubmit={submit}>
          <div className="occ-composer-nav">
            <div className="occ-switch">
              <button
                disabled={sending}
                type="button"
                aria-pressed={kind === 'TEXT'}
                onClick={() => setKind('TEXT')}
              >
                ACARS 报文
              </button>
              <button
                disabled={sending}
                type="button"
                aria-pressed={kind === 'OFP'}
                onClick={() => setKind('OFP')}
              >
                飞行资料 OFP
              </button>
            </div>
            <small>收件方　{f.id} 机组</small>
          </div>
          <textarea
            ref={composer}
            aria-label={kind === 'TEXT' ? '地面上行报文' : '飞行资料内容'}
            disabled={sending}
            rows={kind === 'TEXT' ? 2 : 4}
            maxLength={limit}
            placeholder={'向 ' + f.id + ' 机组发送上行报文…'}
            value={draft}
            onChange={(e) => (kind === 'TEXT' ? setText(e.target.value) : setPlan(e.target.value))}
          />
          <div className="occ-submit">
            <small>
              {draft.length} / {limit}
            </small>
            <button className="occ-primary" disabled={!draft.trim() || sending} type="submit">
              <Send size={15} />
              {sending ? '提交中…' : kind === 'TEXT' ? '发送上行报文' : '下发 OFP V' + (f.groundVer + 1)}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

const pageSize = 12
function FlightList({ important, view }: { important: Set<string>; view: View }) {
  const { s, selected } = useLab()
  const [q, search] = useState('')
  const [status, filter] = useState('all')
  const [page, setPage] = useState(0)
  const [grouped, setGrouped] = useState(false)
  const [timeOrder, setTimeOrder] = useState<'none' | 'descending' | 'ascending'>('none')
  const OrderIcon = timeOrder === 'none' ? ArrowUpDown : timeOrder === 'descending' ? ArrowDown : ArrowUp
  const query = q.trim().toUpperCase()
  const rows = s.flights
    .filter((f) => {
      const visible =
        status === 'all' ||
        (status === 'issue'
          ? important.has(f.id)
          : status === 'receipt'
            ? f.groundVer > f.ackVer
            : status === f.ground)
      return (
        visible &&
        [f.id, f.tail, f.from.name, f.to.name, f.from.code, f.to.code, f.type].some((v) =>
          v.toUpperCase().includes(query),
        )
      )
    })
    .sort((a, b) => {
      if (!grouped && timeOrder !== 'none')
        return timeOrder === 'descending' ? b.groundTime - a.groundTime : a.groundTime - b.groundTime
      return (
        Number(important.has(b.id)) - Number(important.has(a.id)) ||
        Number(selected === b.id) - Number(selected === a.id)
      )
    })
  const total = Math.max(1, Math.ceil(rows.length / pageSize)),
    pos = Math.min(total - 1, page)
  return (
    <section className="occ-box occ-list">
      <div className="occ-toolbar">
        <div className="occ-list-view">
          <h2>
            航班动态 <span>{rows.length}</span>
          </h2>
          <div className="occ-switch">
            <button aria-pressed={!grouped} onClick={() => setGrouped(false)}>
              <Rows3 size={14} />
              列表
            </button>
            <button aria-pressed={grouped} onClick={() => setGrouped(true)}>
              <ChartGantt size={15} />
              机队排班
            </button>
          </div>
        </div>
        <div className="occ-searchbar">
          <label>
            <Search size={15} />
            <input
              aria-label="搜索地面航班"
              value={q}
              placeholder="航班号、机号、机场"
              onChange={(e) => {
                search(e.target.value)
                setPage(0)
              }}
            />
            {q && (
              <button
                aria-label="清空搜索"
                onClick={() => {
                  search('')
                  setPage(0)
                }}
              >
                <X size={13} />
              </button>
            )}
          </label>
          <select
            aria-label="筛选地面状态"
            value={status}
            onChange={(e) => {
              filter(e.target.value)
              setPage(0)
            }}
          >
            <option value="all">全部状态</option>
            <option value="issue">需关注</option>
            <option value="receipt">待签收回执</option>
            {sequence.map((item) => (
              <option value={item} key={item}>
                {phases[item]}
              </option>
            ))}
          </select>
        </div>
      </div>
      {rows.length === 0 ? (
        <div className="occ-empty">
          未找到匹配的航班
          <button
            className="occ-link"
            onClick={() => {
              search('')
              filter('all')
              setPage(0)
            }}
          >
            显示全部
          </button>
        </div>
      ) : grouped ? (
        <Rotation rows={rows} view={view} important={important} query={query} />
      ) : (
        <>
          <div className="occ-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>航班号</th>
                  <th>航线</th>
                  <th>机号</th>
                  <th>计划起降</th>
                  <th>地面状态</th>
                  <th aria-sort={timeOrder}>
                    <button
                      className="occ-order"
                      title="按地面动态时间排序"
                      onClick={() => {
                        setPage(0)
                        setTimeOrder(
                          timeOrder === 'none' ? 'descending' : timeOrder === 'descending' ? 'ascending' : 'none',
                        )
                      }}
                    >
                      动态时间 <OrderIcon size={13} />
                    </button>
                  </th>
                  <th>资料回执</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(pos * pageSize, (pos + 1) * pageSize).map((f) => (
                  <tr key={f.id} className={f.id === selected ? 'occ-selected' : ''} onClick={() => view(f.id)}>
                    <td>
                      <button
                        className="occ-number"
                        onClick={(e) => {
                          e.stopPropagation()
                          view(f.id)
                        }}
                      >
                        {f.id}
                        {important.has(f.id) && <CircleAlert size={14} color="#e8841e" aria-label="需关注" />}
                      </button>
                    </td>
                    <td>
                      <div className="occ-locations">
                        {f.from.name}
                        <ArrowRight size={14} />
                        {f.to.name}
                      </div>
                    </td>
                    <td>{f.tail}</td>
                    <td>
                      {time(f.std)} – {time(f.sta)}
                    </td>
                    <td>
                      <Phase f={f} />
                    </td>
                    <td>{logTime(f.groundTime)}</td>
                    <td>
                      {f.groundVer ? (
                        <span className={f.ackVer >= f.groundVer ? 'occ-down' : 'occ-warn'}>
                          V{f.groundVer} {f.ackVer >= f.groundVer ? '已签收' : '待回执'}
                        </span>
                      ) : (
                        '未下发'
                      )}
                    </td>
                    <td>
                      <div className="occ-row-actions">
                        <button
                          className="occ-link"
                          onClick={(e) => {
                            e.stopPropagation()
                            view(f.id, 'TEXT')
                          }}
                        >
                          发报
                        </button>
                        <button
                          className="occ-link"
                          onClick={(e) => {
                            e.stopPropagation()
                            view(f.id, 'OFP')
                          }}
                        >
                          下发资料
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="occ-foot">
            <small>状态按到达地面的事件报告更新</small>
            <div>
              <button aria-label="上一页" disabled={pos === 0} onClick={() => setPage(pos - 1)}>
                <ChevronLeft size={16} />
              </button>
              <span>
                {pos + 1} / {total}
              </span>
              <button aria-label="下一页" disabled={pos === total - 1} onClick={() => setPage(pos + 1)}>
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  )
}

function Rotation({
  rows,
  view,
  important,
  query,
}: {
  rows: Flight[]
  view: View
  important: Set<string>
  query: string
}) {
  const { s } = useLab()
  const scroller = useRef<HTMLDivElement>(null)
  const start = Math.floor(Math.min(s.now, ...rows.map((f) => f.etd)) / 3600)
  const end = Math.ceil(Math.max(s.now, ...rows.map((f) => f.eta)) / 3600) + 1
  const px = 112
  const left = (n: number) => px * (n / 3600 - start)
  const tails = new Map<string, Flight[]>()
  for (const f of rows) {
    const legs = tails.get(f.tail) || []
    legs.push(f)
    tails.set(f.tail, legs)
  }
  useEffect(() => {
    const best = rows.find((f) => f.id === query)
    const el = scroller.current!
    el.scrollLeft = left(best ? best.etd : s.now) - Math.max(40, (el.clientWidth - 96) * 0.35)
  }, [query, start])
  return (
    <div className="occ-rotations" ref={scroller} tabIndex={0} aria-label="机队排班时间图">
      <div style={{ width: 96 + (end - start) * px }}>
        <div className="occ-hour">
          <strong>机号</strong>
          <div>
            {Array.from({ length: end - start }, (_, i) => (
              <span key={i} style={{ width: px }}>
                {time((start + i) * 3600)}
              </span>
            ))}
          </div>
        </div>
        {[...tails].map(([id, legs]) => (
          <div className="occ-tail" key={id}>
            <strong>
              {id}
              <small>{legs[0].type}</small>
            </strong>
            <div style={{ backgroundSize: px + 'px 100%' }}>
              {legs.map((f) => (
                <button
                  key={f.id}
                  className={'occ-phase-' + f.ground}
                  style={{ left: left(f.etd), width: Math.max(38, left(f.eta) - left(f.etd)) }}
                  onClick={() => view(f.id)}
                  title={f.id + ' ' + f.from.name + ' → ' + f.to.name + ' · ' + time(f.etd) + ' – ' + time(f.eta)}
                >
                  <b>
                    {f.id}
                    {important.has(f.id) && <CircleAlert size={12} color="#d7810c" />}
                  </b>
                  <span>
                    {f.from.code} → {f.to.code} · {phaseName(f)}
                  </span>
                </button>
              ))}
              <i style={{ left: left(s.now) }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function Ground() {
  const { s, selected, select, focus } = useLab()
  const [drawer, setDrawer] = useState<DrawerState | null>(() =>
    focus === 'detail' ? { id: selected, mode: 'messages' } : null,
  )
  useEffect(() => {
    setDrawer(focus === 'detail' ? { id: selected, mode: 'messages' } : null)
  }, [s.session, focus])
  const messages = s.messages.filter(visible).sort(recent)
  const important = new Set(
    s.tickets.filter((t) => t.status !== 'closed' && t.status !== 'verified').map((t) => t.flight),
  )
  const airborne = s.flights.filter((f) => f.ground === 'OFF')
  const awaiting = s.flights.find((f) => f.id === selected && f.ground === 'OUT')
  const pending = s.flights.filter((f) => f.groundVer > f.ackVer).length
  const view: View = (id, mode = 'messages', message) => {
    select(id)
    setDrawer({ id, mode, message })
  }
  return (
    <div className="occ-page">
      <div className="occ-heading">
        <div>
          <h1>地面运控</h1>
          <span>OCC</span>
        </div>
        <div className="occ-kpis">
          <span>
            <PlaneTakeoff size={16} />
            已起飞 <b>{airborne.length}</b>
          </span>
          <span>
            <Clock3 size={16} />
            待回执 <b>{pending}</b>
          </span>
          <span>
            <CircleAlert size={16} />
            需关注 <b>{important.size}</b>
          </span>
        </div>
        <button className="occ-primary" onClick={() => view(selected, 'TEXT')}>
          <Mail size={16} />
          联系 {selected}
        </button>
      </div>
      <div className="occ-summary">
        <FlightMap
          reports={airborne.map((f) => ({ ...f, risk: important.has(f.id) }))}
          highlight={selected}
          missingNote={awaiting ? awaiting.id + ' · 尚未收到起飞报告' : ''}
          detail={(id) => view(id)}
        />
        <RadioFeed messages={messages} view={view} />
      </div>
      <FlightList important={important} view={view} />
      {drawer && <GroundDrawer key={drawer.id} entry={drawer} close={() => setDrawer(null)} />}
    </div>
  )
}
