import { useRef, useState, type FormEvent } from 'react'
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock3,
  FileText,
  Inbox,
  MapPin,
  Plane,
  PlaneLanding,
  PlaneTakeoff,
  Radio,
  Route,
  Send,
  Signal,
  Tablet,
  Unplug,
  Users,
} from 'lucide-react'
import {
  clock,
  msgKind,
  msgStatus,
  phases,
  useLab,
  type FlightState,
  type Kind,
  type Message,
  type SendInput,
} from './lab'
import './efb.css'

const reports = ['OUT', 'OFF', 'ON', 'IN'] as const
const stageIcon = { OUT: ArrowRight, OFF: PlaneTakeoff, ON: PlaneLanding, IN: MapPin }
const folders = [
  ['ALL', '全部'],
  ['UP', '收件箱'],
  ['DOWN', '发件箱'],
] as const
type Folder = (typeof folders)[number][0]
type Transmit = (kind: Kind, data?: Pick<SendInput, 'text' | 'ref'>) => Promise<boolean>
const hm = (t: number) => clock(t) + (t >= 86400 ? ' +' + Math.floor(t / 86400) : '')

function FlightStrip() {
  const { s, flight: f, select } = useLab()
  return (
    <>
      <div className="efb-tools">
        <div className="efb-title">
          <Tablet size={21} />
          <h2>机载电子飞行包</h2>
          <span className="efb-code">EFB</span>
        </div>
        <div className={'efb-signal ' + (!f.online ? 'efb-attn' : '')}>
          {f.online ? <Signal size={16} /> : <Unplug size={16} />}
          {f.online ? '终端在线' : '终端离线'}
        </div>
        <span className="efb-crew">
          <Users size={15} />
          机组模拟席
        </span>
      </div>
      <div className="efb-flight">
        <div className="efb-flight-id">
          <label className="efb-choice">
            <b>{f.id}</b>
            <ChevronDown size={17} />
            <select value={f.id} aria-label="选择机载航班" onChange={(e) => select(e.target.value)}>
              {s.flights.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.id}　{q.from.city} → {q.to.city}　{q.tail}
                </option>
              ))}
            </select>
          </label>
          <span>
            {f.type} · {f.tail}
          </span>
        </div>
        <div className="efb-route">
          <div>
            <b>{f.from.code}</b>
            <span>{f.from.name}</span>
          </div>
          <div className="efb-line">
            <svg viewBox="0 0 200 36" preserveAspectRatio="none" aria-hidden="true">
              <path
                d="M3 27 Q100 -18 197 27"
                fill="none"
                stroke="#79caff"
                strokeDasharray="4 4"
                strokeWidth="1.5"
              />
            </svg>
            <i />
            <Plane fill="currentColor" size={20} />
            <i />
          </div>
          <div>
            <b>{f.to.code}</b>
            <span>{f.to.name}</span>
          </div>
        </div>
        <div className="efb-stats">
          <div>
            <span>计划起飞</span>
            <b>{hm(f.std)}</b>
          </div>
          <div>
            <span>计划到达</span>
            <b>{hm(f.sta)}</b>
          </div>
          <div>
            <span>机上状态</span>
            <b className="efb-phase">{phases[f.air]}</b>
          </div>
        </div>
      </div>
    </>
  )
}

function ReportPanel({ messages, send, busy }: { messages: Message[]; send: Transmit; busy: Kind | null }) {
  const { flight: f } = useLab()
  const done = (['PLAN', ...reports] as FlightState[]).indexOf(f.air)
  const next = reports[done]
  const airborne = f.air === 'OFF'
  return (
    <section className="efb-pane efb-report">
      <div className="efb-heading">
        <h3>
          <Route size={18} />
          航段动态报告
        </h3>
        <span className="efb-code">OOOI</span>
      </div>
      <div className="efb-stages">
        {reports.map((kind, i) => {
          const Icon = stageIcon[kind]
          const event = messages.find((m) => m.kind === kind && m.dir === 'DOWN')
          const reported = i < done
          return (
            <div key={kind} className={reported ? 'is-done' : i === done ? 'is-next' : ''}>
              <i>{reported ? <Check size={16} strokeWidth={2.5} /> : <Icon size={16} />}</i>
              <b>
                {msgKind[kind]} <small>{kind}</small>
              </b>
              <span>
                {event
                  ? clock(event.created, true)
                  : i === done
                    ? '下一项'
                    : f.air === kind
                      ? clock(f.airTime, true)
                      : reported
                        ? '已记录'
                        : '待上报'}
              </span>
              {event && <em className={'efb-state-' + event.status}>{msgStatus[event.status]}</em>}
            </div>
          )
        })}
      </div>
      <div className="efb-report-btns">
        {next ? (
          <button className="efb-btn efb-primary" disabled={!!busy} onClick={() => send(next)}>
            <Send size={15} />
            {busy === next ? '提交中' : '上报' + msgKind[next] + ' ' + next}
          </button>
        ) : (
          <span className="efb-good">
            <CircleCheck size={16} />
            本航段已结束
          </span>
        )}
        {airborne && (
          <button className="efb-btn" disabled={!!busy} onClick={() => send('POS')}>
            <MapPin size={15} />
            发送位置报告
          </button>
        )}
        {!airborne && next && <small>{f.air === 'ON' ? '入位后本航段结束' : '起飞后可发送位置报告'}</small>}
      </div>
    </section>
  )
}

function FlightPlan({ messages, send, busy }: { messages: Message[]; send: Transmit; busy: Kind | null }) {
  const { flight: f } = useLab()
  const docs = messages.filter((m) => m.kind === 'OFP' && m.dir === 'UP').sort((a, b) => b.version - a.version)
  const [version, setVersion] = useState('')
  const doc = docs.find((d) => String(d.version) === version) ?? docs[0]
  const older = doc && doc.version < f.airVer
  const ack = doc && messages.find((m) => m.kind === 'ACK' && m.dir === 'DOWN' && m.ref === doc.id)
  const signed = doc && (!!ack || doc.version === f.signedVer)
  return (
    <section className="efb-pane efb-ofp">
      <div className="efb-heading">
        <h3>
          <FileText size={18} />
          运行飞行计划
        </h3>
        {docs.length > 1 ? (
          <label className="efb-versions">
            V{doc.version}
            {older ? ' · 历史' : ' · 最新'}
            <ChevronDown size={14} />
            <select aria-label="选择飞行计划版本" value={version} onChange={(e) => setVersion(e.target.value)}>
              {docs.map((d, i) => (
                <option key={d.id} value={i === 0 ? '' : d.version}>
                  V{d.version} · {clock(d.updated, true)}
                  {i === 0 ? '（最新）' : ''}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="efb-code">{doc ? 'OFP V' + doc.version : 'OFP'}</span>
        )}
      </div>
      {doc ? (
        <div className="efb-document">
          <div className="efb-docmeta">
            <span>
              {f.id} / OFP V{doc.version}
            </span>
            <span>接收于 {clock(doc.updated, true)}</span>
          </div>
          {older && (
            <button className="efb-link" onClick={() => setVersion('')}>
              查看最新版本 V{f.airVer}
              <ChevronRight size={14} />
            </button>
          )}
          <div className="efb-content">{doc.text}</div>
          <div className="efb-doc-actions">
            <span className="efb-doc-flight">
              {f.from.code} → {f.to.code}
            </span>
            {signed ? (
              ack ? (
                <span className={'efb-receipt efb-state-' + ack.status}>
                  <CheckCheck size={16} />
                  已签收 · 回执{msgStatus[ack.status]}
                </span>
              ) : (
                <span className="efb-good">
                  <CheckCheck size={16} />
                  本机已签收
                </span>
              )
            ) : (
              !older && (
                <button
                  className="efb-btn efb-primary"
                  disabled={!!busy}
                  onClick={() => send('ACK', { ref: doc.id })}
                >
                  <Check size={16} />
                  {busy === 'ACK' ? '提交中' : '签收并发送回执'}
                </button>
              )
            )}
          </div>
        </div>
      ) : (
        <div className="efb-empty">
          <FileText size={25} />
          <b>尚未收到飞行计划</b>
          <span>地面下发的文件送达后可在此签收</span>
        </div>
      )}
    </section>
  )
}

function Communication({ messages, send, busy }: { messages: Message[]; send: Transmit; busy: Kind | null }) {
  const [folder, swap] = useState<Folder>('ALL')
  const [draft, write] = useState('')
  const [expand, show] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const view = messages.filter((m) => folder === 'ALL' || m.dir === folder)
  function move(to: Folder) {
    swap(to)
    listRef.current?.scrollTo(0, 0)
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!draft.trim() || busy) return
    const ok = await send('TEXT', { text: draft.trim() })
    if (ok) {
      write('')
      move(folder === 'DOWN' ? 'DOWN' : 'ALL')
    }
  }
  return (
    <section className="efb-pane efb-acars">
      <div className="efb-heading">
        <h3>
          <Radio size={18} />
          空地通信
        </h3>
        <span className="efb-code">ACARS</span>
      </div>
      <div className="efb-folders">
        {folders.map(([dir, label]) => (
          <button key={dir} aria-pressed={folder === dir} onClick={() => move(dir)}>
            {label}
            <span>{dir === 'ALL' ? messages.length : messages.filter((m) => m.dir === dir).length}</span>
          </button>
        ))}
      </div>
      <div ref={listRef} className="efb-inbox" aria-label="机载报文记录" role="log">
        {view.map((m) => {
          const incoming = m.dir === 'UP',
            Icon = incoming ? ArrowDownLeft : ArrowUpRight
          const open = expand === m.id
          return (
            <article key={m.id} className={incoming ? 'efb-uplink' : ''}>
              <span className="efb-msg-icon">
                <Icon size={16} strokeWidth={2.5} />
              </span>
              <div className="efb-msg">
                <div className="efb-msgtop">
                  <b>{incoming ? '运控' : '机组'}</b>
                  <span>
                    {msgKind[m.kind]}
                    {m.version > 0 && ' V' + m.version}
                  </span>
                  <time>{clock(incoming ? m.updated : m.created, true)}</time>
                </div>
                <button
                  className={'efb-body' + (open ? ' is-expanded' : '')}
                  onClick={() => show(open ? '' : m.id)}
                  aria-expanded={open}
                  title={open ? '收起报文' : '展开报文详情'}
                >
                  {m.kind === 'ACK' ? '机组已签收飞行资料 V' + m.version : m.text || msgKind[m.kind]}
                </button>
                {open && (
                  <div className="efb-inline-info">
                    <span>发送 {clock(m.created, true)}</span>
                    {m.status === 'DELIVERED' && <span>送达 {clock(m.updated, true)}</span>}
                  </div>
                )}
                <div className="efb-msgfoot">
                  <span className="efb-correspondent">{incoming ? '地面 → 机组' : '机组 → 地面'}</span>
                  {incoming ? (
                    <span className="efb-good">
                      <CheckCheck size={14} />
                      已接收
                    </span>
                  ) : (
                    <span className={'efb-state-' + m.status}>
                      {m.status === 'DELIVERED' ? <CheckCheck size={14} /> : <Clock3 size={13} />}
                      {msgStatus[m.status]}
                    </span>
                  )}
                </div>
              </div>
            </article>
          )
        })}
        {!view.length && (
          <div className="efb-empty">
            <Inbox size={26} />
            <b>{folder === 'UP' ? '暂未收到报文' : folder === 'DOWN' ? '暂未发送报文' : '暂无空地报文'}</b>
            <span>此处仅显示本航班的机载记录</span>
          </div>
        )}
      </div>
      <form className="efb-compose" onSubmit={submit}>
        <textarea
          rows={2}
          aria-label="机组报文"
          value={draft}
          placeholder="输入发送至地面运控的报文…"
          maxLength={500}
          onChange={(e) => write(e.target.value)}
          readOnly={busy === 'TEXT'}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing)
              e.currentTarget.form?.requestSubmit()
          }}
        />
        <div>
          <span>{draft.length} / 500</span>
          <button className="efb-btn efb-primary" disabled={!!busy || !draft.trim()}>
            <Send size={15} />
            {busy === 'TEXT' ? '提交中' : '发送报文'}
          </button>
        </div>
      </form>
    </section>
  )
}

function Aircraft() {
  const { s, flight: f, send, notify } = useLab()
  const [busy, posting] = useState<Kind | null>(null)
  const pending = useRef(false)
  const messages = s.messages
    .filter((m) => m.flight === f.id && (m.dir === 'DOWN' || m.status === 'DELIVERED'))
    .sort((a, b) => (b.dir === 'UP' ? b.updated : b.created) - (a.dir === 'UP' ? a.updated : a.created))
  const transmit: Transmit = async (kind, data) => {
    if (pending.current) return false
    pending.current = true
    posting(kind)
    try {
      return await send({ flight: f.id, dir: 'DOWN', kind, ...data })
    } catch (e) {
      notify(e instanceof Error ? e.message : '报文提交失败，请检查连接')
      return false
    } finally {
      pending.current = false
      posting(null)
    }
  }
  const count = messages.filter((m) => m.dir === 'DOWN' && m.status !== 'DELIVERED').length
  return (
    <div className="efb-display">
      <FlightStrip />
      {!f.online && (
        <div className="efb-alert">
          <CircleAlert size={16} />
          <span>机上通信暂不可用，请留意发件箱的送达状态。</span>
        </div>
      )}
      <div className="efb-grid">
        <div className="efb-left">
          <ReportPanel messages={messages} busy={busy} send={transmit} />
          <FlightPlan messages={messages} busy={busy} send={transmit} />
        </div>
        <Communication messages={messages} busy={busy} send={transmit} />
      </div>
      <div className="efb-footer">
        <span>
          终端 {f.device}　·　{f.tail}
          {'　·　EFB ' + f.appVersion}
        </span>
        <span>下行待送达 {count} 条</span>
        <span>机上模拟环境 · 仅供运维演练</span>
      </div>
    </div>
  )
}
export default function Efb() {
  const { s, flight } = useLab()
  return (
    <div className="efb-shell">
      <Aircraft key={s.session + flight.id} />
    </div>
  )
}
