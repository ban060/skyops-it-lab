import { hostByName, stamp, validSetting, problem } from './catalog.mjs'
export function hostState(engine, h) {
  const s = engine.service(h.name)
  return [
    '● ' + s.service + '.service · ' + h.role,
    '   Host: ' + h.name + ' (' + h.ip + ')',
    '   Active: ' +
      (s.state === 'stopped' ? 'inactive (dead)' : 'active (running)') +
      ' since ' +
      stamp(s.restarted),

    '   Config: /etc/' + s.service + '.conf',
    '   Log: /var/log/' + s.service + '.log',
  ].join('\n')
}
function help(h) {
  return [
    '当前节点 ' + h.name + '  /  ' + h.service,
    '主机    hostname   whoami   date   uptime   top   free -m   df -h   ls /var/log',
    '日志    journalctl -u ' + h.service + ' --since HH:MM --until HH:MM | grep <关键字>',
    '        tail -n 50 /var/log/' + h.service + '.log   ·   grep ERROR /var/log/' + h.service + '.log',
    '配置    cat /etc/' + h.service + '.conf   ·   opsctl show',
    '        opsctl set <字段> <值>   ·   opsctl check',
    '服务    systemctl status|start|stop|restart ' + h.service,
    h.name === 'air-01' ? '缓存    cachectl usage   ·   cachectl prune  (仅过期缓存)' : '',
    h.name === 'mq-01' ? '队列    mqctl list   ·   mqctl inspect <报文ID>   ·   mqctl replay <报文ID>' : '',
    h.name === 'db-01' ? '数据    .tables   ·   desc flights   ·   SELECT * FROM flights LIMIT 5;' : '',
    '支持 grep [-i] <关键字>、head -n N、tail -n N 管道。命令只在演练主机内生效。',
  ]
    .filter(Boolean)
    .join('\n')
}
function tokens(value) {
  return (value.match(/'[^']*'|"[^"]*"|\S+/g) || []).map((t) => t.replace(/^['"]|['"]$/g, ''))
}
function count(w, def = 10) {
  const raw = w.find((v, i) => i > 0 && /^-?\d+$/.test(v))
  return raw ? Math.min(5000, Math.max(1, Math.abs(Number(raw)))) : def
}
function filter(lines, words) {
  const [cmd] = words
  if (cmd === 'tail') return lines.slice(-count(words))
  if (cmd === 'head') return lines.slice(0, count(words))
  if (cmd === 'grep') {
    const q = words.slice(1).find((k) => !k.startsWith('-'))
    if (!q) return []
    const fold = words.includes('-i')
    return lines.filter((l) => (fold ? l.toLowerCase().includes(q.toLowerCase()) : l.includes(q)))
  }
  if (cmd === 'wc' && words[1] === '-l') return [String(lines.length)]
  return []
}
export function command(e, name, line) {
  const h = hostByName(name),
    s = e.service(name)
  const pipe = line.trim().split('|').map(tokens)
  const w = pipe.shift()
  if (w[0] === 'sudo') w.shift()
  const [cmd, op, key, value] = w
  const file = '/var/log/' + h.service + '.log',
    conf = '/etc/' + h.service + '.conf'
  const config =
    h.key +
    '=' +
    s.pending +
    '\n# ' +
    h.desc +
    '\n# running: ' +
    s.active +
    ' · ' +
    (s.validated ? 'validated' : 'unchecked')
  const filterable = ['journalctl', 'grep', 'tail', 'head', 'cat', 'ls', 'mqctl', 'systemctl', 'opsctl', 'ps']
  if (
    pipe.length &&
    (!filterable.includes(cmd) ||
      (!['journalctl', 'grep', 'tail', 'head', 'cat', 'ls', 'ps'].includes(cmd) &&
        !['show', 'list', 'status', 'inspect'].includes(op)) ||
      pipe.some((p) => !['grep', 'head', 'tail', 'wc'].includes(p[0])))
  )
    return '仅支持只读命令接入日志筛选管道'
  const modifies =
    (cmd === 'systemctl' && ['start', 'stop', 'restart'].includes(op)) ||
    (cmd === 'opsctl' && ['check', 'set'].includes(op)) ||
    (cmd === 'mqctl' && op === 'replay') ||
    (cmd === 'cachectl' && op === 'prune')
  if (modifies && !e.canMaintain()) return '当前为只读值班会话。请在未关闭的故障工单中核对证据并登记变更。'
  const write = (action, detail) => {
    e.audit(name, action, detail)
    e.log(name, 'INFO', action + ' ' + detail)
    e.run("UPDATE work_orders SET status='working' WHERE status='verified'")
  }
  let out = ''
  if (cmd === 'help' || cmd === 'man' || cmd === '?') return help(h)
  if (cmd === 'whoami') return 'ops'
  if (cmd === 'hostname') return name
  if (cmd === 'pwd') return '/home/ops'
  if (cmd === 'date') return stamp(e.now) + ' CST (模拟时钟)'
  if (cmd === 'uptime') return stamp(e.now) + ' up 12 days, 5:42 · load average 0.34 0.28 0.31'
  if (cmd === 'ls') out = w.includes('/etc') ? conf : file
  else if (cmd === 'df')
    return (
      'Filesystem     Size  Used  Avail  Use%  Mounted on\n/dev/data     100G  ' +
      s.disk_pct +
      'G   ' +
      (100 - s.disk_pct) +
      'G   ' +
      s.disk_pct +
      '%  ' +
      (name === 'air-01' ? '/data/efb' : '/data')
    )
  else if (['top', 'free', 'ps'].includes(cmd)) {
    const p = e.profile().find((p) => p.name === name)
    out =
      cmd === 'free'
        ? 'Mem:   total 8192 MiB · used ' +
          Math.round(p.ram * 81.92) +
          ' MiB · available ' +
          Math.round((100 - p.ram) * 81.92) +
          ' MiB'
        : 'PID    USER      %CPU   %MEM  COMMAND\n' +
          (p.health === 'down' ? '' : '1526   ops       ' + p.load + '     ' + p.ram + '    ' + s.service)
  } else if (cmd === 'cat' && op === conf) out = config
  else if (['journalctl', 'cat', 'grep', 'tail', 'head'].includes(cmd)) {
    const unit = w.indexOf('-u')
    if (unit !== -1 && w[unit + 1]?.replace(/\.service$/, '') !== h.service)
      return 'No entries · 本机服务为 ' + h.service
    if (cmd !== 'journalctl' && w.at(-1) !== file && w.at(-1) !== file.split('/').pop())
      return '未找到日志文件。可用 ls /var/log 查看'
    let lines = e
      .all('SELECT * FROM event_log WHERE host=? ORDER BY ts DESC,id DESC LIMIT 5000', name)
      .reverse()
      .map((r) =>
        [stamp(r.ts), r.host, r.service + '[1526]:', r.level, r.message_id, r.flight_no, r.detail]
          .filter(Boolean)
          .join(' '),
      )
    if (cmd === 'journalctl') {
      for (const arg of ['--since', '--until', '-S', '-U']) {
        const index = w.indexOf(arg)
        if (index === -1) continue
        const time = w[index + 1] || ''
        if (!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time))
          return '时间参数格式为 HH:MM 或 HH:MM:SS，请使用演练时钟'
        const after = arg === '--since' || arg === '-S'
        const end = time.length === 5 ? time + (after ? ':00' : ':59') : time
        lines = lines.filter((line) => (after ? line.slice(0, 8) >= end : line.slice(0, 8) <= end))
      }
      if (w.includes('-p') && ['err', 'error', '3'].includes(w[w.indexOf('-p') + 1]))
        lines = lines.filter((l) => l.includes(' ERROR '))
      const n = w.indexOf('-n')
      lines = lines.slice(-(n === -1 ? 100 : count(['-n', w[n + 1]], 100)))
    } else if (cmd !== 'cat') lines = filter(lines, w)
    for (const p of pipe) lines = filter(lines, p)
    const output = lines.slice(-300).join('\n')
    e.recordLog(name, lines.slice(-300))
    if (output) e.audit(name, '查阅日志', cmd + ' · ' + Math.min(lines.length, 300) + ' 行')
    return output || '-- 无匹配日志 --'
  } else if (cmd === 'opsctl') {
    if (op === 'show') out = config
    else if (op === 'set') {
      if (key !== h.key || !validSetting(h, value ?? '') || w.length !== 4)
        return '配置无效 · ' + h.key + ' · ' + h.desc
      e.run('UPDATE services SET pending=?,validated=0 WHERE host=?', value, name)
      write('暂存配置', key + '=' + value)
      return '已写入暂存配置，运行值未变。请用 opsctl check 校验。'
    } else if (op === 'check') {
      if (name === 'air-01' && s.disk_pct > 95) return '校验失败 · ENOSPC，请检查磁盘占用'
      if (!validSetting(h, s.pending)) return '校验失败 · ' + h.desc
      e.run('UPDATE services SET validated=1 WHERE host=?', name)
      e.audit(name, '校验配置', h.key + '=' + s.pending)
      return '配置格式校验通过。重启 ' + h.service + ' 后生效，业务兼容性需重新核对。'
    } else return '可用子命令 show / set / check'
  } else if (cmd === 'systemctl') {
    if (key?.replace(/\.service$/, '') !== h.service) return 'Unit not found · 本机服务 ' + h.service
    if (op === 'status') out = hostState(e, h)
    else if (op === 'stop') {
      e.run("UPDATE services SET state='stopped' WHERE host=?", name)
      if (['air-01', 'link-01'].includes(name)) e.run('UPDATE devices SET online=0')
      write('停止服务', h.service)
      return 'Stopped ' + h.service + ' · 已暂停本节点报文处理'
    } else if (op === 'restart' || op === 'start') {
      if (op === 'start' && s.state !== 'stopped') return '服务已运行。如需重新载入配置，请使用 restart。'
      if (!s.validated) return '启动被拒绝 · 配置尚未通过 opsctl check'
      if (name === 'air-01' && s.disk_pct > 95) return '启动失败 · ENOSPC，磁盘空间不足'
      e.run("UPDATE services SET active=pending,state='running',restarted=? WHERE host=?", e.now, name)
      const air = e.service('air-01'),
        link = e.service('link-01')
      e.run(
        'UPDATE devices SET online=CASE WHEN tail=? THEN ? ELSE ? END',
        'B-2542',
        Number(!problem(link, 'DOWN') && air.state !== 'stopped'),
        Number(link.state !== 'stopped' && air.state !== 'stopped'),
      )
      write(op === 'start' ? '启动服务' : '重启服务', s.service + ' · ' + h.key + '=' + s.pending)
      const issue = problem(e.service(name), 'UP') || problem(e.service(name), 'DOWN')
      if (issue) e.log(name, 'WARN', 'self-test ' + issue)
      return (
        'Active: running · ' +
        h.service +
        ' · ' +
        (issue ? '自检告警，请复查日志' : '自检通过。历史待重投报文仍保留在 mq-01。')
      )
    } else return '可用操作 status / stop / start / restart'
  } else if (cmd === 'cachectl' && name === 'air-01') {
    if (op === 'usage')
      return (
        'storage ' + s.disk_pct + '% · expired ' + (s.disk_pct > 95 ? 804 : 0) + ' MiB · active OFP protected'
      )
    if (op !== 'prune') return '可用子命令 usage / prune'
    if (s.disk_pct <= 95) return '没有过期缓存'
    e.run("UPDATE services SET disk_pct=43,validated=0 WHERE host='air-01'")
    write('清理缓存', '移除 804 MiB 过期文件')
    return '已清理 804 MiB · 需要执行 opsctl check 并重启同步服务以重新打开缓存。'
  } else if (cmd === 'mqctl' && name === 'mq-01') {
    const q = e.get('SELECT * FROM queue WHERE message_id=?', key || '')
    if (op === 'list') {
      const r = e.all(
        'SELECT q.*,m.flight_no,m.kind FROM queue q JOIN messages m ON q.message_id=m.id ORDER BY m.seq LIMIT 150',
      )
      out = r.length
        ? 'ID         FLIGHT    KIND    NODE       STATE    ATTEMPTS\n' +
          r.map((q) => [q.message_id, q.flight_no, q.kind, q.node, q.state, q.attempts].join('    ')).join('\n')
        : '队列为空'
    } else if (!q) return '未找到报文，请使用 mqctl list 核对报文编号'
    else if (op === 'inspect') out = JSON.stringify(q, null, 2)
    else if (op === 'replay') {
      if (q.state !== 'HELD') return '报文正在传输中，无法重复投递'
      const before = e.get(
        "SELECT older.id FROM messages older JOIN messages m ON m.flight_no=older.flight_no AND m.direction=older.direction WHERE m.id=? AND older.seq<m.seq AND older.status!='DELIVERED' ORDER BY older.seq LIMIT 1",
        key,
      )
      if (before) return '同一航班的前序报文 ' + before.id + ' 尚未送达，请按顺序重投'
      e.run("UPDATE queue SET state='QUEUED' WHERE message_id=?", key)
      e.run("UPDATE messages SET status='QUEUED',updated_at=? WHERE id=?", e.now, key)
      write('重投报文', key + ' · ' + q.node)
      return key + ' 已重新入队。请跟踪投递结果，失败时将重新进入 HELD。'
    } else return '可用子命令 list / inspect / replay'
  } else return '命令不可用 · 输入 help 查看此演练主机支持的命令'
  for (const p of pipe) out = filter(out.split('\n'), p).join('\n')
  return out || '-- 无匹配结果 --'
}
