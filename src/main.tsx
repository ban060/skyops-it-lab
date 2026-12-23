import { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  ArrowRightLeft,
  ChevronDown,
  CircleHelp,
  Clock3,
  ClipboardList,
  Database,
  History,
  LayoutDashboard,
  ListRestart,
  LoaderCircle,
  Menu,
  Monitor,
  ShieldCheck,
  SquareTerminal,
  TabletSmartphone,
  X,
  Layers3,
} from 'lucide-react'
import { LabContext, clock, type Page, type Snapshot, type SendInput, useLab } from './lab'
import { loadState, api, setSession, afterAction } from './client'
import './base.css'
import Ground from './Ground'
import Efb from './Efb'
import Console from './Console'
import { Dashboard, Trace } from './Monitor'
import { Tickets, Guide, HistoryPage, Scenarios } from './Desk'

const menu: [Page, string, typeof Activity, string?][] = [
  ['home', '值班总览', LayoutDashboard, '运行监控'],
  ['trace', '业务监控', ArrowRightLeft],
  ['tickets', '故障工单', ClipboardList],
  ['ground', '地面运控', Monitor, '业务终端'],
  ['efb', '机载 EFB', TabletSmartphone],
  ['terminal', '服务器终端', SquareTerminal, '运维工具'],
  ['database', '数据库查询', Database],
  ['history', '操作记录', History],
  ['guide', '演练指南', CircleHelp],
]
const pages = menu.map((row) => row[0])
const readPage = () => {
  const name = location.hash.slice(1).split('?')[0] as Page
  return pages.includes(name) ? name : ('home' as Page)
}
function Sidebar({ page, active, close }: { page: Page; active: boolean; close: () => void }) {
  const { go, s } = useLab()
  const count = s.tickets.filter((t) => t.status !== 'closed').length
  return (
    <>
      {active && <button aria-label="关闭菜单" className="rail-mask" onClick={close} />}
      <aside className={'rail' + (active ? ' open' : '')}>
        <button className="identity" onClick={() => go('home')}>
          <svg viewBox="0 0 42 42" width="39" height="39">
            <defs>
              <linearGradient id="wing" x2=".6" y2="1">
                <stop stopColor="#9df4ff" />
                <stop offset="1" stopColor="#4183ff" />
              </linearGradient>
            </defs>
            <path
              fill="url(#wing)"
              d="M1 22.5 35.4 4.1C38 2.8 40 4.6 38.6 7.2L22.8 37l-5.6-11.8L32 10.6 12.3 24.3Z"
            />
            <path fill="#fff" d="m4.1 28.4 9-1.9 4.9 9.9Z" />
          </svg>
          <div>
            云枢运控<small>SKYOPS LAB</small>
          </div>
        </button>
        <nav>
          {menu.map(([p, name, Icon, label]) => (
            <div key={p}>
              {label && <h4>{label}</h4>}
              <button aria-current={page === p ? 'page' : undefined} onClick={() => go(p)}>
                <Icon size={18} />
                {name}
                {p === 'tickets' && count > 0 && <em>{count}</em>}
              </button>
            </div>
          ))}
        </nav>
        <div className="rail-bottom">
          <div className="avatar">运</div>
          <div>
            <strong>运维工程师</strong>
            <small>模拟值班席 · OPS</small>
          </div>
          <ShieldCheck size={17} />
        </div>
      </aside>
    </>
  )
}
function Top({ page, expand, disconnected }: { page: Page; expand: () => void; disconnected: boolean }) {
  const { s, start } = useLab()
  return (
    <header className="bar">
      <div className="bar-heading">
        <button className="nav-toggle" onClick={expand} aria-label="打开菜单">
          <Menu size={21} />
        </button>
        <h1>{menu.find((m) => m[0] === page)?.[1]}</h1>
        <span className="tag training">
          <Layers3 size={13} />
          演练环境
        </span>
      </div>
      <div className="bar-actions">
        <span className={'connection' + (disconnected ? ' problem' : '')}>
          <i />
          {disconnected ? '连接中断' : '服务已连接'}
        </span>
        <div className="now" title="演练时钟 · 北京时间">
          <Clock3 size={16} />
          {clock(s.now, true)}
          <small>CST</small>
        </div>
        <button className="button primary" onClick={start}>
          <ListRestart size={17} />
          <span>切换演练</span>
          <ChevronDown size={14} />
        </button>
      </div>
    </header>
  )
}
function Screen({ page }: { page: Page }) {
  if (page === 'ground') return <Ground />
  if (page === 'efb') return <Efb />
  if (page === 'terminal' || page === 'database') return <Console database={page === 'database'} />
  if (page === 'tickets') return <Tickets />
  if (page === 'history') return <HistoryPage />
  if (page === 'trace') return <Trace />
  if (page === 'guide') return <Guide />
  return <Dashboard />
}
function App() {
  const [s, setS] = useState<Snapshot>()
  const [page, setPage] = useState<Page>(readPage),
    [focus, point] = useState('')
  const [selected, select] = useState('3U8633')
  const [settings, show] = useState(false),
    [mobile, expand] = useState(false)
  const [broken, disconnect] = useState(false),
    [toast, setToast] = useState('')
  const timeout = useRef(0)
  function notify(t: string) {
    setToast(t)
    clearTimeout(timeout.current)
    timeout.current = window.setTimeout(() => setToast(''), 3600)
  }
  function go(p: Page, id?: string, focus = '') {
    if (id) select(id)
    expand(false)
    setPage(p)
    point(focus)
    show(false)
    if (location.hash !== '#' + p) history.pushState({}, '', '#' + p)
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    let alive = true,
      running = false,
      repeat = false,
      last = ''
    async function refresh() {
      if (!alive) return
      if (running) {
        repeat = true
        return
      }
      running = true
      try {
        const snap = await loadState()
        if (!alive) return
        if (last !== snap.session) {
          setSession(snap.session)
          if (last) {
            go('home', '3U8633')
            notify('新演练已加载，主机需要重新登录')
          }
          last = snap.session
        }
        setS((cur) => (cur?.session === snap.session && cur.rev === snap.rev ? cur : snap))
        disconnect(false)
      } catch {
        if (alive) disconnect(true)
      } finally {
        running = false
        if (repeat) {
          repeat = false
          void refresh()
        }
      }
    }
    afterAction(refresh)
    void refresh()
    const timer = setInterval(() => {
      if (!document.hidden) void refresh()
    }, 1250)
    const pop = () => {
      setPage(readPage())
      point('')
      show(false)
      expand(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        expand(false)
        show(false)
      }
    }
    window.addEventListener('popstate', pop)
    window.addEventListener('keydown', key)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      alive = false
      clearInterval(timer)
      window.removeEventListener('popstate', pop)
      window.removeEventListener('keydown', key)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  async function send(input: SendInput) {
    try {
      await api('send', { ...input })
      notify('已提交，请在业务收发记录中核对送达情况')
      return true
    } catch (err) {
      notify((err as Error).message)
      return false
    }
  }
  if (!s)
    return (
      <div className="startup">
        <LoaderCircle size={26} />
        {broken ? '没有连接到演练服务器，将自动重试。请通过服务器地址打开页面。' : '正在接入空地运维环境…'}
      </div>
    )
  return (
    <LabContext.Provider
      value={{
        s,
        selected,
        select,
        flight: s.flights.find((f) => f.id === selected) || s.flights[0],
        go,
        focus,
        notify,
        send,
        start: () => show(true),
      }}
    >
      <Sidebar page={page} active={mobile} close={() => expand(false)} />
      <div className="lab-main">
        <Top page={page} expand={() => expand(true)} disconnected={broken} />
        {broken && (
          <div role="alert" className="lost">
            服务器连接中断，当前为最后一次同步的数据。正在重连。
          </div>
        )}
        <main className="stage" key={s.session}>
          <Screen page={page} />
        </main>
      </div>
      {settings && <Scenarios close={() => show(false)} />}
      {toast && (
        <div className="pop-message" role="status">
          {toast}
          <button onClick={() => setToast('')}>
            <X size={16} />
          </button>
        </div>
      )}
    </LabContext.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
