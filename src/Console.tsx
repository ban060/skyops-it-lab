import { memo, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import {
  ArrowRight,
  Check,
  ChevronRight,
  CircleAlert,
  Copy,
  Database,
  Download,
  Eraser,
  Eye,
  EyeOff,
  History,
  KeyRound,
  LockKeyhole,
  LogOut,
  Play,
  Server,
  ShieldCheck,
  Table2,
  Terminal,
  UserRound,
} from 'lucide-react'
import { clock, useLab, type Host } from './lab'
import { login, logout, execute, sql, connected } from './client'
import './console.css'

type Line = { cmd: string; text: string; time: string; error?: boolean }
type Result = Awaited<ReturnType<typeof sql>>
const message = (error: unknown) => (error instanceof Error ? error.message : '请求失败，请检查演练服务连接')
const storagePrefix = 'ops.workspace.v3.'

// Only the simulated transcript and SQL drafts are cached, never login credentials.
function recall<T>(key: string, initial: T): T {
  try {
    const result = sessionStorage.getItem(storagePrefix + key)
    return result ? JSON.parse(result) : initial
  } catch {
    return initial
  }
}
function keep(key: string, value: unknown) {
  try {
    sessionStorage.setItem(storagePrefix + key, JSON.stringify(value))
  } catch {
    /* session-only in private browsers */
  }
}
function IconButton({ children, title, onClick }: { children: ReactNode; title: string; onClick: () => void }) {
  return (
    <button type="button" className="cx-icon-button" onClick={onClick} aria-label={title} title={title}>
      {children}
    </button>
  )
}

function HostRail({ active, choose }: { active: string; choose: (host: string) => void }) {
  const { s } = useLab()
  const rail = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = rail.current
    const selected = el?.querySelector<HTMLElement>('[aria-pressed=true]')
    if (el && selected && el.scrollWidth > el.clientWidth) {
      el.scrollLeft +=
        selected.getBoundingClientRect().left -
        el.getBoundingClientRect().left -
        (el.clientWidth - selected.offsetWidth) / 2
    }
  }, [active])
  return (
    <aside className="cx-panel cx-rail" aria-label="选择演练主机">
      <header className="cx-title">
        <Server size={17} />
        主机列表 <span className="cx-count">{s.hosts.length}</span>
      </header>
      <div className="cx-host-list" ref={rail}>
        {s.hosts.map((h) => (
          <button
            type="button"
            key={h.name}
            aria-pressed={active === h.name}
            onClick={() => choose(h.name)}
            title={h.service + ' · ' + h.ip}
          >
            <div>
              <strong>{h.name}</strong>
              <ChevronRight size={15} aria-hidden="true" />
            </div>
            <small>{h.label}</small>
            <code>{h.ip}</code>
          </button>
        ))}
      </div>
    </aside>
  )
}

function Authentication({ host, database, refresh }: { host: Host; database: boolean; refresh: () => void }) {
  const [name, setName] = useState('ops')
  const [password, setPassword] = useState('')
  const [failed, fail] = useState('')
  const [visible, show] = useState(false)
  const [busy, start] = useState(false)
  const pw = useRef<HTMLInputElement>(null)
  async function connect() {
    if (busy) return
    fail('')
    start(true)
    try {
      await login(host.name, name.trim(), password)
      refresh()
    } catch (e) {
      fail(message(e))
      setPassword('')
      pw.current?.focus()
    } finally {
      start(false)
    }
  }
  return (
    <div className="cx-auth">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void connect()
        }}
        autoComplete="off"
      >
        <div className="cx-shield">{database ? <Database size={23} /> : <Terminal size={23} />}</div>
        <h2>登录 {host.name}</h2>
        <p>
          {database ? '建立数据库只读会话' : '连接模拟服务器'} · {host.ip}
        </p>
        <label htmlFor="cx-user">用户名</label>
        <div className="cx-login-field">
          <UserRound size={16} />
          <input
            id="cx-user"
            autoComplete="off"
            required
            autoCapitalize="none"
            spellCheck={false}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <label htmlFor="cx-pwd">密码</label>
        <div className="cx-login-field">
          <KeyRound size={16} />
          <input
            id="cx-pwd"
            ref={pw}
            type={visible ? 'text' : 'password'}
            required
            autoComplete="new-password"
            placeholder="请输入演练密码"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <IconButton title={visible ? '隐藏密码' : '显示密码'} onClick={() => show(!visible)}>
            {visible ? <EyeOff size={16} /> : <Eye size={16} />}
          </IconButton>
        </div>
        {failed && (
          <div role="alert" className="cx-err">
            {failed}
          </div>
        )}
        <button className="cx-btn cx-primary" disabled={busy}>
          {busy ? '正在验证…' : '登录服务器'}
          <ArrowRight size={16} />
        </button>
        <div className="cx-credential">
          <ShieldCheck size={15} />
          演练账号 <strong>ops</strong> <em>/</em> 密码 <strong>SkyOps42</strong>
        </div>
      </form>
    </div>
  )
}

const CommandOutput = memo(function CommandOutput({ text, error }: { text: string; error?: boolean }) {
  return (
    <pre className={error ? 'cx-bad' : ''}>
      {text.split('\n').map((v, j, parts) => (
        <span
          key={j}
          className={
            /\b(ERROR|FATAL|FAIL|FAILED)\b/.test(v) ? 'cx-bad' : /\b(WARN|WARNING)\b/.test(v) ? 'cx-warn' : ''
          }
        >
          {v}
          {j < parts.length - 1 ? '\n' : ''}
        </span>
      ))}
    </pre>
  )
})

function TerminalPane({
  host,
  refresh,
  disconnect,
}: {
  host: Host
  refresh: () => void
  disconnect: () => void
}) {
  const { s, notify } = useLab()
  const key = s.session + '.shell.' + host.name
  const [lines, write] = useState<Line[]>(() => recall(key, []))
  const [history, remember] = useState<string[]>(() => recall(key + '.history', []))
  const [cmd, type] = useState('')
  const [busy, wait] = useState(false)
  const [index, move] = useState(-1)
  const draft = useRef('')
  const prompt = useRef<HTMLInputElement>(null)
  const output = useRef<HTMLDivElement>(null)
  const prefix = 'ops@' + host.name + ':~$'
  useEffect(() => {
    prompt.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    const el = output.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines, busy])
  function clear() {
    write([])
    keep(key, [])
    prompt.current?.focus()
  }
  async function run() {
    const text = cmd.trim()
    if (!text || busy) return
    type('')
    move(-1)
    if (text === 'exit' || text === 'logout') {
      disconnect()
      return
    }
    if (text === 'clear') {
      clear()
      return
    }
    const time = clock(s.now, true)
    const commands = history.at(-1) === text ? history : [...history.slice(-99), text]
    remember(commands)
    keep(key + '.history', commands)
    const row: Line = { cmd: text, text: '', time }
    const kept = lines.slice(-44)
    write([...kept, row])
    wait(true)
    try {
      if (text === 'history') row.text = commands.map((c, i) => String(i + 1).padStart(4) + '  ' + c).join('\n')
      else row.text = await execute(host.name, text)
    } catch (e) {
      row.error = true
      row.text = message(e)
      if (!connected(host.name)) {
        notify(row.text)
        refresh()
      }
    } finally {
      const next = [...kept, row]
      keep(
        key,
        next.slice(-25).map((line) => ({
          ...line,
          text: line.text.length > 10000 ? '…（缓存仅保留末尾）\n' + line.text.slice(-10000) : line.text,
        })),
      )
      write(next)
      wait(false)
      prompt.current?.focus({ preventScroll: true })
    }
  }
  function handleKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      if (index === -1) draft.current = cmd
      const next = Math.max(-1, Math.min(history.length - 1, index + (e.key === 'ArrowUp' ? 1 : -1)))
      const value = next === -1 ? draft.current : history[history.length - 1 - next]
      move(next)
      type(value)
      requestAnimationFrame(() => prompt.current?.setSelectionRange(value.length, value.length))
    } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault()
      if (!busy) clear()
    } else if (
      e.key === 'Escape' ||
      (e.ctrlKey &&
        e.key.toLowerCase() === 'c' &&
        e.currentTarget.selectionStart === e.currentTarget.selectionEnd)
    ) {
      e.preventDefault()
      type('')
      move(-1)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      void run()
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(
        lines.map((line) => prefix + ' ' + line.cmd + '\n' + line.text).join('\n'),
      )
      notify('已复制会话记录')
    } catch {
      notify('浏览器未允许复制，请选中终端文本后复制')
    }
  }
  return (
    <>
      <div className="cx-shell">
        <div className="cx-shell-nav">
          <span>
            <Terminal size={15} />
            {'ops@' + host.name}
          </span>
          <div>
            <IconButton title="复制会话记录" onClick={() => void copy()}>
              <Copy size={15} />
            </IconButton>
            <IconButton
              title="清屏（Ctrl + L）"
              onClick={() => {
                if (!busy) clear()
              }}
            >
              <Eraser size={15} />
            </IconButton>
          </div>
        </div>
        <div
          className="cx-output"
          tabIndex={0}
          ref={output}
          role="log"
          aria-label="命令输出"
          onClick={() => {
            if (!window.getSelection()?.toString()) prompt.current?.focus()
          }}
        >
          <div className="cx-intro">
            <strong>SkyOps</strong> / {host.name} · {host.service}
            <br />
            已连接至模拟主机。输入 <b>help</b> 查看本机命令，<b>exit</b> 退出登录。
          </div>
          {lines.map((line, i) => (
            <div className="cx-entry" key={i}>
              <div>
                <b>{prefix}</b> {line.cmd}
                <time>{line.time}</time>
              </div>
              <CommandOutput text={line.text} error={line.error} />
            </div>
          ))}
          {busy && (
            <div className="cx-intro" aria-live="polite">
              正在执行…
            </div>
          )}
        </div>
        <div className="cx-prompt">
          <label htmlFor="cx-cmd">{prefix}</label>
          <input
            id="cx-cmd"
            aria-label="终端命令"
            ref={prompt}
            value={cmd}
            readOnly={busy}
            maxLength={1024}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => {
              type(e.target.value)
              move(-1)
            }}
            onKeyDown={handleKey}
          />
          <button
            type="button"
            disabled={busy || !cmd.trim()}
            onClick={() => void run()}
            title="执行命令（Enter）"
            aria-label="执行命令"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      <section className="cx-keys" aria-label="终端快捷键">
        <span>
          <kbd>Enter</kbd>执行命令
        </span>
        <span>
          <kbd>↑ ↓</kbd>历史命令
        </span>
        <span>
          <kbd>Esc</kbd>清空输入
        </span>
        <span>
          <kbd>Ctrl + L</kbd>清屏
        </span>
      </section>
    </>
  )
}

const tables = [
  ['flights', '航班动态'],
  ['messages', '报文流水'],
  ['queue', '传输队列'],
  ['receipts', '签收回执'],
  ['event_log', '服务日志'],
  ['services', '服务状态'],
  ['devices', '终端设备'],
  ['flight_events', '航班事件'],
  ['work_orders', '运维工单'],
]
function saveCsv(result: Result) {
  function escapeCell(cell: unknown) {
    const s = String(cell ?? '')
    return (
      '"' + (/^\s*[=+@\-\t\r]/.test(s) && typeof cell !== 'number' ? "'" : '') + s.replaceAll('"', '""') + '"'
    )
  }
  const rows = [result.columns, ...result.rows].map((row) => row.map(escapeCell).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF' + rows], { type: 'text/csv;charset=utf-8;' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'SkyOps-query.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
function SqlCell({ column, value }: { column: string; value: string | number | null }) {
  if (value === null)
    return (
      <td>
        <em>NULL</em>
      </td>
    )
  if (
    typeof value === 'number' &&
    /^(?:ts|(?:air|ground|event)_time|(?:updated|created|received|closed)_at)$/i.test(column)
  ) {
    const time = clock(value, true)
    return (
      <td title={'自模拟日零点起 ' + value + ' 秒'}>
        {value}
        <small className="cx-time">{time}</small>
      </td>
    )
  }
  return <td>{String(value)}</td>
}
function SqlPane({ refresh }: { refresh: () => void }) {
  const { s, notify } = useLab()
  const key = s.session + '.sql'
  const [draft, edit] = useState<string>(() => recall(key + '.draft', ''))
  // An explicit schema lookup can temporarily occupy the editor without discarding a draft.
  const [schemaQuery, preview] = useState('')
  const input = schemaQuery || draft
  const [history, remember] = useState<string[]>(() => recall(key + '.history', []))
  const [result, receive] = useState<Result>()
  const [last, setLast] = useState('')
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [elapsed, measure] = useState(0)
  const editor = useRef<HTMLTextAreaElement>(null)
  const numbers = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  function fill(text: string) {
    preview('')
    edit(text)
    keep(key + '.draft', text)
    editor.current?.focus()
    if (editor.current) editor.current.scrollTop = 0
  }
  async function run() {
    const statement = input.trim()
    if (!statement || busy) return
    const started = performance.now()
    wait(true)
    fail('')
    receive(undefined)
    setLast(statement)
    const next = [statement, ...history.filter((item) => item !== statement)].slice(0, 20)
    remember(next)
    keep(key + '.history', next)
    try {
      const data = await sql(statement)
      receive(data)
      if (scroll.current) {
        scroll.current.scrollLeft = 0
        scroll.current.scrollTop = 0
      }
    } catch (e) {
      fail(message(e))
      if (!connected('db-01')) {
        notify(message(e))
        refresh()
      }
    } finally {
      wait(false)
      measure(Math.round(performance.now() - started))
    }
  }
  return (
    <div className="cx-sql">
      <aside className="cx-tables">
        <div className="cx-schema">
          <strong>业务数据表</strong>
          <small>点击表名填入字段查询</small>
        </div>
        <div>
          {tables.map(([name, label]) => (
            <div className="cx-table-name" key={name}>
              <button
                type="button"
                title={'填入 DESC ' + name}
                onClick={() => {
                  preview('DESC ' + name)
                  editor.current?.focus()
                }}
              >
                <Table2 size={15} />
                <span>
                  {name}
                  <small>{label}</small>
                </span>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      </aside>
      <div className="cx-query">
        <div className="cx-query-head">
          <span>
            <Terminal size={16} /> SQL 编辑器
          </span>
          <label>
            <History size={14} />
            <select
              aria-label="查询历史"
              value=""
              disabled={!history.length}
              onChange={(e) => fill(e.target.value)}
            >
              <option disabled value="">
                查询历史
              </option>
              {history.map((item) => (
                <option key={item} value={item}>
                  {item.replace(/\s+/g, ' ').slice(0, 70)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="cx-editor">
          <div ref={numbers} aria-hidden="true">
            {input.split('\n').map((_, i) => (
              <span key={i}>{i + 1}</span>
            ))}
          </div>
          <textarea
            ref={editor}
            aria-label="SQL 查询语句"
            wrap="off"
            value={input}
            spellCheck={false}
            maxLength={4096}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            placeholder="输入一条 SELECT 查询语句"
            onChange={(e) => {
              preview('')
              edit(e.target.value)
              keep(key + '.draft', e.target.value)
            }}
            onScroll={(e) => {
              if (numbers.current) numbers.current.scrollTop = e.currentTarget.scrollTop
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void run()
              }
            }}
          />
        </div>
        <div className="cx-query-tools">
          <small>
            <LockKeyhole size={13} />
            只读 · Ctrl + Enter
          </small>
          <div>
            <button className="cx-btn" onClick={() => (schemaQuery ? preview('') : fill(''))}>
              {schemaQuery && draft ? '返回草稿' : '清空'}
            </button>
            <button className="cx-btn cx-primary" disabled={!input.trim() || busy} onClick={() => void run()}>
              <Play size={13} fill="currentColor" />
              {busy ? '查询中…' : '执行查询'}
            </button>
          </div>
        </div>
        <p className="cx-query-note">
          每次执行一条语句，最多显示 150 行。时间字段以北京时间当日零点为起点，单位为秒。
        </p>
        <div className="cx-result-header">
          <span title={last}>{last && input.trim() !== last ? '上次查询结果' : '查询结果'}</span>
          {result && (
            <>
              <small>
                <Check size={14} />
                {result.rows.length} 行 · {elapsed} ms{result.truncated ? ' · 结果已截断' : ''}
              </small>
              <button type="button" className="cx-save" onClick={() => saveCsv(result)}>
                <Download size={14} />
                CSV
              </button>
            </>
          )}
        </div>
        <div ref={scroll} className="cx-results" aria-live="polite">
          {error ? (
            <div className="cx-query-error" role="alert">
              <CircleAlert size={17} />
              {error}
            </div>
          ) : result ? (
            <>
              <table>
                <thead>
                  <tr>
                    {result.columns.map((name, i) => (
                      <th key={i}>{name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row, i) => (
                    <tr key={i}>
                      {row.map((v, j) => (
                        <SqlCell key={j} column={result.columns[j]} value={v} />
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!result.rows.length && <div className="cx-no-rows">查询成功，未找到匹配记录</div>}
            </>
          ) : (
            <div className="cx-no-rows">{busy ? '正在查询…' : '执行查询后将在这里显示结果'}</div>
          )}
        </div>
      </div>
    </div>
  )
}

function Session({ host, database }: { host: Host; database: boolean }) {
  const { notify, go } = useLab()
  const [, redraw] = useState(0)
  const refresh = () => redraw((n) => n + 1)
  const online = connected(host.name)
  async function disconnect() {
    try {
      await logout(host.name)
    } catch (e) {
      notify(message(e))
    } finally {
      refresh()
    }
  }
  return (
    <div className="cx-panel cx-session">
      <div className="cx-head">
        <div className="cx-host-head">
          <span>{database ? <Database size={19} /> : <Terminal size={19} />}</span>
          <div>
            <strong>{database ? '航班业务库' : host.name}</strong>
            <small>
              {database ? 'db-01 · SQLite' : host.service} · {host.ip}
            </small>
          </div>
        </div>
        <div className="cx-head-actions">
          {database ? (
            <button className="cx-btn" onClick={() => go('terminal', undefined, 'db-01')}>
              <Terminal size={15} />
              主机终端
            </button>
          ) : (
            <button className="cx-btn" onClick={() => go('database')}>
              <Database size={15} />
              SQL 查询
            </button>
          )}
          {online && (
            <button type="button" className="cx-btn" onClick={() => void disconnect()}>
              <LogOut size={14} />
              退出登录
            </button>
          )}
        </div>
      </div>
      {!online ? (
        <Authentication host={host} database={database} refresh={refresh} />
      ) : database ? (
        <SqlPane refresh={refresh} />
      ) : (
        <TerminalPane host={host} refresh={refresh} disconnect={() => void disconnect()} />
      )}
    </div>
  )
}

function Workspace({ database }: { database: boolean }) {
  const { s, focus } = useLab()
  const key = s.session + '.selectedHost'
  const requested = s.hosts.find((h) => h.name === focus)?.name
  const [choice, select] = useState(() => requested ?? recall<string>(key, s.hosts[0]?.name))
  useEffect(() => {
    if (requested && !database) {
      select(requested)
      keep(key, requested)
    }
  }, [database, requested, key])
  const host = s.hosts.find((h) => h.name === (database ? 'db-01' : choice)) ?? s.hosts[0]
  if (!host) return null
  return (
    <div className={'cx-console' + (database ? ' cx-db' : '')}>
      {!database && (
        <HostRail
          active={host.name}
          choose={(name) => {
            select(name)
            keep(key, name)
          }}
        />
      )}
      <Session key={host.name} host={host} database={database} />
    </div>
  )
}
export default function Console({ database }: { database: boolean }) {
  const { s } = useLab()
  return <Workspace key={s.session + String(database)} database={database} />
}
