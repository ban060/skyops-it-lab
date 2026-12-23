import { useEffect, useState } from 'react'
import {
  ArrowRight,
  ArrowRightLeft,
  CheckCheck,
  ChevronRight,
  Circle,
  CircleCheck,
  Database,
  FileDown,
  History,
  Info,
  ListChecks,
  Monitor,
  PenLine,
  RadioTower,
  Save,
  Search,
  Server,
  ShieldCheck,
  SquareTerminal,
  X,
} from 'lucide-react'
import { clock, phases, useLab, type Snapshot } from './lab'
import { api } from './client'
import { ticketNames } from './Monitor'
import './desk.css'

export function Scenarios({ close }: { close: () => void }) {
  const { s, notify } = useLab()
  const [id, set] = useState(s.scene),
    [saving, save] = useState(false)
  async function commit() {
    save(true)
    try {
      await api('start', { scene: id })
      close()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      save(false)
    }
  }
  return (
    <div
      className="overlay-lab"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section className="sheet panel scenario-sheet" role="dialog" aria-label="选择演练">
        <div className="panel-heading">
          <h2>选择演练</h2>
          <button className="close-x" aria-label="关闭" onClick={close}>
            <X size={18} />
          </button>
        </div>
        <div className="sheet-body">
          <div className="scene-grid">
            {s.scenes.map((c) => (
              <button key={c.id} aria-pressed={c.id === id} onClick={() => set(c.id)}>
                <div>
                  <span
                    className={'tag ' + (c.level === '入门' ? 'green' : c.level === '进阶' ? 'blue' : 'amber')}
                  >
                    {c.level}
                  </span>
                  <strong>{c.title}</strong>
                  {c.id === id && <CircleCheck size={16} />}
                </div>
                <p>{c.description}</p>
              </button>
            ))}
          </div>
          <div className="briefing">
            <Info size={16} />
            开始新一轮会归档当前工单和操作记录，重置业务数据并退出主机。所有连接到此服务器的窗口将一起切换。
          </div>
          <div className="action-set">
            <button className="button" onClick={close}>
              取消
            </button>
            <button disabled={saving} className="button primary" onClick={commit}>
              {id === s.scene ? '归档并重新演练' : '开始新演练'}
              <ArrowRight size={15} />
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}
function useDraft(key: string, initial = '') {
  const [value, set] = useState(() => {
    try {
      return sessionStorage.getItem(key) ?? initial
    } catch {
      return initial
    }
  })
  function edit(next: string) {
    set(next)
    try {
      sessionStorage.setItem(key, next)
    } catch {}
  }
  function discard() {
    try {
      sessionStorage.removeItem(key)
    } catch {}
  }
  return [value, edit, discard] as const
}
export function Tickets() {
  const { s, go, notify, start } = useLab()
  const t = s.tickets[0]
  const [pending, doing] = useState(false)
  const [amend, changeScope] = useState(false)
  const draft = 'ops.field.v3.' + s.session + '.'
  const [notes, edit, clearNotes] = useDraft(draft + 'notes', t?.notes)
  const [scope, writeScope, clearScope] = useDraft(draft + 'scope', t?.scope)
  const [message, writeMessage, clearMessage] = useDraft(draft + 'message')
  const [host, writeHost, clearHost] = useDraft(draft + 'host')
  const [plan, writePlan, clearPlan] = useDraft(draft + 'plan')
  const [feedback, explain] = useState('')
  if (!t)
    return (
      <div className="quiet panel">
        <CheckCheck size={24} />
        当前为正常运行场景，暂未分派故障工单。
        <button className="button primary" onClick={start}>
          选择演练
        </button>
      </div>
    )
  const f = s.flights.find((v) => v.id === t.flight)!
  const closed = t.status === 'closed',
    open = t.status === 'open'
  const { authorized } = t
  async function submit(action: string) {
    if (pending) return
    doing(true)
    explain('')
    try {
      await api('ticket', {
        action,
        notes: action === 'scope' ? scope : action === 'change' ? plan : notes,
        ...(action === 'change' ? { message, host } : {}),
      })
      if (action === 'change') {
        clearMessage()
        clearHost()
        clearPlan()
      }
      if (action === 'scope') {
        clearScope()
        changeScope(false)
      }
      if (action === 'save' || action === 'close') clearNotes()
      const msg: Record<string, string> = {
        accept: '已接手，请从地面业务记录核对影响范围',
        scope: '影响范围已记录',
        change: '变更已登记。请登录相应主机手动执行。',
        save: '处置记录已保存',
        verify: '核验通过，请提交处置记录',
        close: '工单已关闭，操作记录已归档',
      }
      notify(msg[action])
    } catch (err) {
      const text = (err as Error).message
      if (action === 'change') explain(text)
      else notify(text)
    } finally {
      doing(false)
    }
  }
  return (
    <div className="ticket-layout">
      <div className="desk-column">
        <section className="panel assignment">
          <div className="meta">
            <span className={'tag ' + (t.severity === 'P1' ? 'red' : 'amber')}>{t.severity}</span>
            <code>{t.id}</code>
            <span className={'tag ' + (closed ? 'green' : 'blue')}>{ticketNames[t.status]}</span>
            <time>{clock(t.time, true)} 报障</time>
          </div>
          <h2>
            {t.flight} · {t.title}
          </h2>
          <p>{t.description}</p>
          <div className="f-pair">
            <div>
              <b>{f.tail}</b>
              <span>
                {f.from.name} → {f.to.name}
              </span>
            </div>
            <button onClick={() => go('ground', f.id, 'detail')}>
              <span>
                <Monitor size={15} />
                地面记录
              </span>
              <strong>{phases[f.ground]}</strong>
              <ChevronRight size={15} />
            </button>
            <div className="dispatch-ts">
              <span>动态时间 · CST</span>
              <b>{clock(f.groundTime, true)}</b>
            </div>
          </div>
          <div className="action-set">
            <button className="button" onClick={() => go('ground', f.id, 'detail')}>
              <Monitor size={15} />
              核查航班
            </button>
            <button className="button" onClick={() => go('trace', f.id)}>
              <ArrowRightLeft size={15} />
              业务监控
            </button>
            {open ? (
              <button className="button primary" onClick={() => submit('accept')} disabled={pending}>
                接手工单
                <ArrowRight size={15} />
              </button>
            ) : closed ? (
              <button className="button primary" onClick={start}>
                下一轮演练
              </button>
            ) : null}
          </div>
        </section>
        <section className="panel review-block">
          <div className="panel-heading">
            <h2>
              <Search size={17} />
              影响范围
            </h2>
            {t.scope && !amend && !closed ? (
              <button
                className="link"
                onClick={() => {
                  writeScope(t.scope)
                  changeScope(true)
                }}
              >
                补充记录
              </button>
            ) : (
              <small>
                {open ? '待接手' : closed ? '已记录' : !t.scope || amend ? scope.length + ' / 600' : '已记录'}
              </small>
            )}
          </div>
          <div className="note-area">
            {t.scope && !amend ? (
              <p className="closed-notes">{t.scope}</p>
            ) : (
              <>
                <p className="field-guide">
                  先看地面记录，再对照相近时段、同类业务的其他航班。区分已核实的事实和仍待确认的情况。
                </p>
                <textarea
                  disabled={open || pending || closed}
                  aria-label="影响范围"
                  value={scope}
                  maxLength={600}
                  placeholder="写下受影响的航班、席位、时间和对照依据，至少 8 字。"
                  onChange={(e) => writeScope(e.target.value)}
                />
                <div className="action-set">
                  {amend && (
                    <button className="button" onClick={() => changeScope(false)}>
                      取消
                    </button>
                  )}
                  <button
                    className="button primary"
                    disabled={pending || open || closed || scope.trim().length < 8}
                    onClick={() => submit('scope')}
                  >
                    <Save size={15} />
                    记录影响范围
                  </button>
                </div>
              </>
            )}
          </div>
        </section>
        {!open && t.scope && !authorized && (
          <section className="panel review-block">
            <div className="panel-heading">
              <h2>
                <ShieldCheck size={17} />
                变更登记
              </h2>
              <span className="tag muted">只读排查中</span>
            </div>
            <div className="note-area">
              <p className="field-guide">
                在主机日志里查到原始异常的 ERROR 记录，再用 SQL
                查询同一条报文。结果中需保留编号列。请手动填写你核对过的证据。
              </p>
              <div className="case-fields">
                <label>
                  报文编号
                  <input
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="输入查询到的编号"
                    maxLength={48}
                    value={message}
                    onChange={(e) => {
                      writeMessage(e.target.value)
                      explain('')
                    }}
                  />
                </label>
                <label>
                  节点主机名
                  <input
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="输入产生日志的主机名"
                    maxLength={48}
                    value={host}
                    onChange={(e) => {
                      writeHost(e.target.value)
                      explain('')
                    }}
                  />
                </label>
              </div>
              <label className="plan-label">
                变更与回退方案
                <textarea
                  value={plan}
                  maxLength={600}
                  placeholder="拟调整什么、有哪些影响、如何验证和回退，至少 12 字。"
                  onChange={(e) => writePlan(e.target.value)}
                />
              </label>
              {feedback && (
                <p role="alert" className="case-error">
                  {feedback}
                </p>
              )}
              <div className="action-set">
                <button
                  className="button primary"
                  disabled={pending || !message.trim() || !host.trim() || plan.trim().length < 12}
                  onClick={() => submit('change')}
                >
                  登记变更
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          </section>
        )}
        {authorized && (
          <section className="panel desk-form">
            <div className="panel-heading">
              <h2>
                <PenLine size={17} />
                处置记录
              </h2>
              <small>{closed ? '归档于 ' + clock(t.closed!, true) : notes.length + ' / 2000'}</small>
            </div>
            <div className="note-area">
              {closed ? (
                <p className="closed-notes">{t.notes}</p>
              ) : (
                <>
                  <p className="field-guide">
                    变更已登记。请手动执行维护，核对业务数据，并在最后一次维护后复测双向通信。
                  </p>
                  <textarea
                    value={notes}
                    maxLength={2000}
                    aria-label="处置记录"
                    onChange={(e) => edit(e.target.value)}
                    placeholder="记录影响、排查依据、实际变更和验证结果。"
                  />
                  <div className="action-set">
                    <button className="button" disabled={pending} onClick={() => submit('save')}>
                      <Save size={15} />
                      保存记录
                    </button>
                    <button
                      className="button primary"
                      disabled={pending || t.status !== 'verified' || notes.trim().length < 12}
                      onClick={() => submit('close')}
                    >
                      提交并关闭工单
                    </button>
                  </div>
                  <small>通过恢复核验且填写至少 12 字后才可关闭。</small>
                </>
              )}
            </div>
          </section>
        )}
      </div>
      <div className="desk-column">
        <section className="panel audit-checks">
          <div className="panel-heading">
            <h2>
              <ListChecks size={18} />
              值班流程
            </h2>
            <span className="tag blue">
              {t.checks.filter((c) => c.done).length} / {t.checks.length}
            </span>
          </div>
          <div className="verify-list">
            {t.checks.map((check, i) => (
              <div key={i} className={check.done ? 'pass' : ''}>
                {check.done ? <CircleCheck size={16} /> : <Circle size={16} />}
                <span>{check.label}</span>
              </div>
            ))}
            {!closed && authorized && (
              <>
                <button className="button primary" onClick={() => submit('verify')} disabled={pending}>
                  <ShieldCheck size={16} />
                  验证恢复
                </button>
                <small>核验只检查已有结果，不执行任何维护操作。</small>
              </>
            )}
          </div>
        </section>
        <section className="panel tools-panel">
          <div className="panel-heading">
            <h2>
              <Server size={18} />
              排查工具
            </h2>
          </div>
          <div className="action-set">
            <button className="button" onClick={() => go('terminal')}>
              <SquareTerminal size={15} />
              登录主机
            </button>
            <button className="button" onClick={() => go('database')}>
              <Database size={15} />
              查数据库
            </button>
          </div>
          <div className="duty-status">
            <Info size={15} />
            <span>
              {closed
                ? '工单已关闭，本轮终端只读。'
                : authorized
                  ? '已开放维护权限。操作将记入本轮值班记录。'
                  : '登记变更前可登录查询。主机和数据库需分别认证。'}
            </span>
          </div>
        </section>
      </div>
    </div>
  )
}
interface Archive {
  id: number
  finished: number
  records: { notes: string; title: string; status: string }[]
  steps: Snapshot['audit']
}
function exportLog(list: Snapshot['audit']) {
  const cell = (v: string) => '"' + (/^[\s]*[=+@-]/.test(v) ? "'" : '') + v.replaceAll('"', '""') + '"'
  const b = new Blob(
    [
      '\uFEFF时间,节点,操作,说明\r\n' +
        list.map((a) => [clock(a.time, true), a.host, a.action, a.detail].map(cell).join(',')).join('\r\n'),
    ],
    { type: 'text/csv;charset=utf-8' },
  )
  const href = URL.createObjectURL(b),
    a = document.createElement('a')
  a.href = href
  a.download = 'SkyOps-演练记录.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(href), 1200)
}
export function HistoryPage() {
  const { s, notify } = useLab()
  const [archives, store] = useState<Archive[]>([]),
    [id, choose] = useState(0),
    [q, search] = useState('')
  useEffect(() => {
    api('archives')
      .then(store)
      .catch((e) => notify(e.message))
  }, [s.session])
  const arc = archives.find((a) => a.id === id)
  const filtered = (arc?.steps || s.audit).filter((a) =>
    [a.host, a.action, a.detail].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
  )
  return (
    <section className="panel audit-console">
      <div className="panel-heading">
        <h2>
          <History size={18} />
          操作记录 <small>{filtered.length}</small>
        </h2>
        <div className="trace-filters">
          <select aria-label="切换历史记录" value={id} onChange={(e) => choose(+e.target.value)}>
            <option value="0">当前演练</option>
            {archives.map((a) => (
              <option key={a.id} value={a.id}>
                归档 #{a.id} · {a.records[0]?.title || '自由演练'}
              </option>
            ))}
          </select>
          <label>
            <Search size={15} />
            <input placeholder="搜索主机或操作" value={q} onChange={(e) => search(e.target.value)} />
          </label>
          <button className="button" onClick={() => exportLog(filtered)} disabled={!filtered.length}>
            <FileDown size={15} />
            导出 CSV
          </button>
        </div>
      </div>
      {arc && (
        <div className="briefing">
          归档时间 {clock(arc.finished, true)} ·{' '}
          {arc.records[0]?.status === 'closed' ? '已关闭' : '切换演练时归档'}　{arc.records[0]?.notes}
        </div>
      )}
      <div className="audit-rows">
        {filtered.map((a, i) => (
          <div key={i}>
            <time>{clock(a.time, true)}</time>
            <strong>{a.host}</strong>
            <b>{a.action}</b>
            <span>{a.detail}</span>
          </div>
        ))}
        {!filtered.length && <div className="quiet">暂无匹配的操作记录</div>}
      </div>
      <div className="audit-footer">
        每轮保留最近 800 条操作，最多可查 25 轮归档。节点服务日志请登录对应主机查看。
      </div>
    </section>
  )
}
export function Guide() {
  const { s, go, start } = useLab()
  return (
    <div className="lab-guide">
      <section className="panel guide-intro">
        <span className="tag blue">值班手册</span>
        <h2>地面运控应用保障</h2>
        <p>
          从签派反馈出发，核对地面业务记录、主机日志和数据库。演练账号为 <code>ops</code>，密码为{' '}
          <code>SkyOps42</code>。仅使用演练账号。
        </p>
        <div className="action-set">
          <button className="button primary" onClick={() => go('tickets')}>
            打开故障工单
            <ArrowRight size={15} />
          </button>
          <button className="button" onClick={start}>
            选择演练
          </button>
        </div>
      </section>
      <div className="guide-columns">
        <section className="panel guide-card">
          <h2>
            <ListChecks size={18} />
            从接报到交班
          </h2>
          <ol>
            <li>
              <b>接手工单。</b>
              区分报障人的描述和已核实的事实。记下航班、机号、航段、时间及影响的席位。涉及关键运行保障时，应按所在单位的流程及时上报并协调备用渠道。
            </li>
            <li>
              <b>确认影响范围。</b>
              在地面运控查看航班最后动态，在业务监控按方向、时段、类型寻找对照航班。在工单记录依据和不确定性，至少
              8 字。
            </li>
            <li>
              <b>独立取证。</b>登录演练主机，定位原始报障对应的 ERROR 日志。登录数据库主机写 SQL
              交叉核实。结果须包含同一条原始报文的编号列，可选 messages.id、queue.message_id 或
              event_log.message_id。只在查询条件里写编号无法完成核对。
            </li>
            <li>
              <b>登记变更。</b>
              自行填写核实的编号和节点主机名，写明变更、验证与回退方案。登记只开放演练维护权限。多处异常可先凭一组证据登记，仍需逐项恢复。正常运行场景支持自由练习。
            </li>
            <li>
              <b>恢复业务。</b>
              按证据选择措施。配置调整需暂存、校验并重启对应服务。若发现数据滞留，先排除重复处理风险，再按航班、方向和发送顺序逐条操作。
            </li>
            <li>
              <b>验证交班。</b>
              最后一次维护后在故障航班新发并核对双向业务消息。若下发过新版飞行资料，核实签收回执。重查业务数据，在工单验证恢复并提交处置记录。
            </li>
          </ol>
        </section>
        <section className="panel guide-card">
          <h2>
            <SquareTerminal size={18} />
            只读排查与维护命令
          </h2>
          <p>先输入 help 熟悉当前主机。以下只列命令格式，请自己替换尖括号里的参数。</p>
          <pre>{`hostname
systemctl status <服务名>
journalctl -u <服务名> -n <行数>
journalctl --since HH:MM --until HH:MM
grep <关键字> /var/log/<服务名>.log
df -h
opsctl show
opsctl set <字段> <值>
opsctl check
systemctl restart <服务名>
mqctl list
mqctl inspect <报文编号>
mqctl replay <报文编号>`}</pre>
          <h3>查询业务库</h3>
          <p>
            在数据库查询页输入 .tables 列出数据表，使用 DESC 表名 查看字段，自己编写 SELECT 或 WITH
            查询。一次执行一条语句。演练时间为北京时间，时间字段是当日零点以来的秒数。
          </p>
          <p>
            终端可使用 grep、head、tail 管道。网页与本地命令行共享演练数据。终端只执行模拟命令，不访问真实主机。
          </p>
        </section>
      </div>
      <section className="panel guide-card">
        <h2>
          <RadioTower size={18} />
          资产目录与演练分工
        </h2>
        <div className="guide-hosts">
          {s.hosts.map((h) => (
            <button key={h.name} onClick={() => go('terminal', undefined, h.name)}>
              <b>{h.name}</b> {h.role}
              <code>{h.service}</code>
            </button>
          ))}
        </div>
        <p>
          地面运控与机载 EFB
          是独立的业务模拟席，可以在多个窗口分别操作。机组席用于复现和验证收发，不代表地面运维有权访问飞行中的机载设备。上行为地面发往机上，下行方向相反。
        </p>
        <p>
          32 个航班使用训练数据，飞行阶段手动上报。服务器模拟各节点和通信处理，业务查询使用只读 SQLite。仅供 IT
          运维演练，不能用于实际导航、放行或维护。地形底图来自 NOAA ETOPO 和 Natural Earth。
        </p>
      </section>
    </div>
  )
}
