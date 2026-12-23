import { directory, auditView, businessMessages, redact } from './visibility.mjs'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { randomUUID, randomInt } from 'node:crypto'
import { hosts, hostByName, paths, phases, scenes, problem, stamp, target } from './catalog.mjs'

const plans = JSON.parse(readFileSync(new URL('./plans.json', import.meta.url), 'utf8'))
const START = 14 * 3600 + 1800
const selected = plans.find((p) => p.id === target)
Object.assign(selected, { std: 51480, etd: 51540, sta: 59880, eta: 59940 })
// Comparable departures on both sides of the report window.
for (const [flight, off] of [
  ['CA1236', START - 900],
  ['ZH9105', START - 540],
  ['CA1294', START - 300],
]) {
  const plan = plans.find((p) => p.id === flight),
    delta = off - plan.etd
  for (const key of ['std', 'etd', 'sta', 'eta']) plan[key] += delta
}
const byId = (code) => plans.find((f) => f.id === code)
const allowedKinds = { UP: ['TEXT', 'OFP'], DOWN: ['TEXT', 'POS', 'ACK', ...phases.slice(1)] }
export class BadRequest extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}
export function ensure(ok, message, status = 400) {
  if (!ok) throw new BadRequest(message, status)
}
const visibleScenes = scenes.map(({ id, title, description, level }) => ({ id, title, description, level }))
function point(f, t) {
  const bx = f.to.lon - f.from.lon,
    by = f.to.lat - f.from.lat,
    b = 4 * f.bend * t * (1 - t)
  return { lon: f.from.lon + bx * t - by * b, lat: f.from.lat + by * t + bx * b }
}
export class Engine {
  constructor(filename) {
    this.filename = filename
    this.db = new DatabaseSync(filename)
    this.db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
    const saved = this.get('SELECT * FROM runtime WHERE id=1')
    if (!saved) this.start('s1')
    else {
      this.now = saved.clock
      this.rev = saved.revision
      this.session = saved.session
      this.scene = saved.scene
      this.scenario = scenes.find((q) => q.id === saved.scenario)
      // Upgrade an existing lab in place; do not replace its session, queue,
      // configuration, clock, reports, notes, or completed work.
      if (!this.get('SELECT id FROM investigation WHERE id=1'))
        this.transaction(() => {
          this.run(
            "UPDATE work_orders SET title=?,description=?,ref='',hints=0",
            this.scene === 'blind' ? '空地数据异常' : this.scenario.title,
            this.scenario.description,
          )
          this.installCase(true)
        })
    }
    this.pulse = 0
  }
  get(q, ...p) {
    return this.db.prepare(q).get(...p)
  }
  all(q, ...p) {
    return this.db.prepare(q).all(...p)
  }
  run(q, ...p) {
    return this.db.prepare(q).run(...p)
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      this.rev++
      this.run('UPDATE runtime SET revision=?,clock=? WHERE id=1', this.rev, this.now)
      this.db.exec('COMMIT')
      return value
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  audit(host, action, detail = '') {
    this.run('INSERT INTO audit(ts,host,action,detail) VALUES(?,?,?,?)', this.now, host, action, detail)
  }
  log(host, level, detail, id = '', flight = '', t = this.now) {
    this.run(
      'INSERT INTO event_log(ts,host,service,level,message_id,flight_no,detail) VALUES(?,?,?,?,?,?,?)',
      t,
      host,
      hostByName(host).service,
      level,
      id,
      flight,
      detail,
    )
  }
  installCase(upgrade = false) {
    this.run('INSERT INTO investigation(id) VALUES(1)')
    const t = this.get('SELECT status FROM work_orders')
    if (upgrade && t && ['closed', 'verified'].includes(t.status)) {
      this.run("UPDATE investigation SET scope='升级前已通过恢复核验', plan='已按历史流程核验'")
    }
    for (const row of this.all("SELECT id FROM messages WHERE source='seed'")) {
      const failure = this.get(
        "SELECT host FROM event_log WHERE message_id=? AND level='ERROR' ORDER BY id LIMIT 1",
        row.id,
      )
      if (failure) this.run('INSERT INTO evidence(message_id,host) VALUES(?,?)', row.id, failure.host)
    }
    // Never label which message is the exercise in user-queryable tables.
    this.run("UPDATE messages SET source='user' WHERE source='seed'")
    for (const plan of plans) {
      const f = this.get('SELECT * FROM flights WHERE flight_no=?', plan.id)
      if (
        upgrade &&
        ['CA1236', 'ZH9105', 'CA1294'].includes(plan.id) &&
        f.air_state === 'OFF' &&
        f.ground_state === 'OFF' &&
        !this.get("SELECT 1 FROM messages WHERE flight_no=? AND source='user'", plan.id)
      ) {
        this.run(
          'UPDATE flights SET air_time=?,ground_time=?,progress=? WHERE flight_no=?',
          plan.etd,
          plan.etd,
          (START - plan.etd) / (plan.eta - plan.etd),
          plan.id,
        )
      }
      if (f.ground_state === 'PLAN') continue
      for (const kind of ['OUT', 'OFF']) {
        const at = plan.etd - (kind === 'OUT' ? 960 : 0)
        if (at < START - 2000 || at > START || (kind === 'OFF' && f.ground_state === 'OUT')) continue
        if (this.get('SELECT 1 FROM messages WHERE flight_no=? AND kind=?', plan.id, kind)) continue
        const mid = this.history(
          plan.id,
          'DOWN',
          kind,
          plan.id + ' / ' + plan.tail + ' ' + kind + ' ' + stamp(at) + ' CST',
          at,
        )
        this.run('INSERT INTO flight_events VALUES(?,?,?,?,?)', mid, plan.id, kind, at, at + 4)
      }
    }
  }
  start(id) {
    let scene = scenes.find((q) => q.id === id)
    ensure(scene, '未知演练场景')
    if (id === 'blind') scene = scenes[randomInt(7)]
    this.transaction(() => {
      if (this.session) {
        this.run(
          'INSERT INTO archives(session,scene,finished,records,steps) VALUES(?,?,?,?,?)',
          this.session,
          this.scene,
          this.now,
          JSON.stringify(this.all('SELECT * FROM work_orders')),
          JSON.stringify(this.all('SELECT * FROM audit ORDER BY id DESC LIMIT 800')),
        )
        this.run('DELETE FROM archives WHERE id NOT IN (SELECT id FROM archives ORDER BY id DESC LIMIT 25)')
      }
      for (const name of [
        'investigation',
        'evidence',
        'runtime',
        'queue',
        'messages',
        'flights',
        'devices',
        'services',
        'flight_events',
        'receipts',
        'event_log',
        'audit',
        'work_orders',
      ])
        this.db.exec('DELETE FROM ' + name)
      this.session = randomUUID()
      this.scene = id
      this.scenario = scene
      this.now = START
      this.rev = 0
      this.run('INSERT INTO runtime VALUES(1,?,?,?,?,?)', this.session, id, scene.id, this.now, 0)
      for (const [i, h] of hosts.entries()) {
        const v = scene.faults[h.name],
          full = v === 'full',
          active = v && !full ? v : h.expected
        this.run(
          'INSERT INTO services VALUES(?,?,?,?,?,?,?,?)',
          h.name,
          h.service,
          full ? 'degraded' : 'running',
          full ? 99 : 32 + i * 6,
          active,
          active,
          1,
          START - 6200,
        )
        this.log(h.name, 'INFO', 'start ' + h.service + ' · profile=AOC · ready', '', '', START - 6200)
      }
      for (const [i, p] of plans.entries()) {
        let state = p.etd < START ? 'OFF' : p.etd <= START + 11 * 60 ? 'OUT' : 'PLAN'
        if (p.id === target && ['OFF', 'MIX'].includes(scene.type)) state = 'OUT'
        const ts = state === 'PLAN' ? START - 3000 : state === 'OFF' ? p.etd : p.etd - 960
        // In the write-timeout incident, OCC only knows the previous position.
        const observedAt = scene.type === 'POS' && p.id === target ? START - 480 : START
        const fraction = state === 'OFF' ? Math.max(0, (observedAt - p.etd) / (p.eta - p.etd)) : 0
        this.run(
          'INSERT INTO flights VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
          p.id,
          p.tail,
          p.from.code,
          p.to.code,
          state,
          state,
          ts,
          ts,
          1,
          1,
          1,
          1,
          fraction,
        )
        this.run(
          'INSERT INTO devices VALUES(?,?,?,?)',
          'EFB-' + p.tail.slice(2),
          p.tail,
          Number(!(scene.faults['link-01'] && p.id === target)),
          p.id === target ? '5.2.0' : '5.1.' + (i % 5),
        )
      }
      // Generate traceable historical traffic. Historical reports do not mutate the already seeded flight snapshot.
      for (const [i, p] of plans.entries()) {
        const ts = START - 7000 + 9 * i
        const ref = this.history(
          p.id,
          'UP',
          'OFP',
          p.id +
            ' / ' +
            p.from.code +
            ' → ' +
            p.to.code +
            ' · ' +
            p.type +
            ' · ' +
            p.tail +
            ' · 计划 ' +
            stamp(p.std).slice(0, 5) +
            ' 起飞 · 初始飞行资料',
          ts,
          1,
        )
        this.history(p.id, 'DOWN', 'ACK', '机组已签收飞行资料 V1', ts + 20, 1, ref)
      }
      let j = 1
      for (let bucket = 30; bucket >= 1; bucket--) {
        const count = 4 + ((bucket * 27 + bucket * bucket) % 9)
        for (let i = 0; i < count; i++) {
          const p = plans[(j * 7 + 2) % plans.length],
            dir = (j * 13) % 11 < 4 ? 'UP' : 'DOWN'
          const at = START - bucket * 60 + Math.floor((54 * i) / count)
          if (p.id !== target || at < START - 720)
            this.history(
              p.id,
              dir,
              'TEXT',
              dir === 'UP'
                ? [
                    '区域运行信息已更新，请留意后续通知。',
                    '最新航班计划已同步，请核对。',
                    '航班保障信息已更新。',
                    '地面呼叫，请确认通信状态。',
                    '运行通告已发布，请查看。',
                  ][j % 5]
                : [
                    '机组通信检查，收到请回复。',
                    '已核对航段信息。',
                    '航前资料已装载。',
                    '已收运行通告。',
                    '机组确认收到最新航班计划。',
                  ][j % 5],
              at,
            )
          j++
        }
      }
      if (scene.type !== 'NONE') {
        const op = scene.type
        const emit = (dir, kind, t, text = '') => {
          const saved = this.now
          this.now = t
          const id = this.send({ flight: target, dir, kind, text }, 'seed')
          this.process(id, true)
          this.now = saved
          return id
        }
        if (op === 'OFF' || op === 'MIX') emit('DOWN', 'OFF', selected.etd)
        if (op === 'MIX' || op === 'OFP')
          emit('UP', 'OFP', START - 496, '更新飞行资料 · TFU → LXA · 版本 2 · 请核对航班信息并签收。')
        if (op === 'TEXT' || op === 'BOTH') {
          emit('DOWN', 'TEXT', START - 470, '3U8633 机组呼叫，请确认收到报文。')
          emit(
            op === 'TEXT' ? 'DOWN' : 'UP',
            'TEXT',
            START - 415,
            op === 'TEXT' ? '机组二次联络。' : '地面呼叫机组，请回报通信情况。',
          )
        }
        if (op === 'POS') emit('DOWN', 'POS', START - 182)
        this.run(
          "INSERT INTO work_orders(id,flight_no,title,description,severity,created_at,status,ref,notes) VALUES(?,?,?,?,?,?,'open',?,'')",
          'INC-2407',
          target,
          id === 'blind' ? '空地数据异常' : scene.title,
          scene.description,
          op === 'MIX' || op === 'BOTH' ? 'P1' : 'P2',
          START - 120,
          '',
        )
      }
      this.installCase()
      this.audit('值班台', '开始演练', id === 'blind' ? '随机值班' : scene.title)
    })
  }
  history(flight, dir, kind, text, time, ver = 0, ref = '') {
    const id = this.nextId(),
      route = paths[dir]
    this.run(
      "INSERT INTO messages(id,flight_no,direction,kind,body,version,ref,created_at,updated_at,node,status,source,position) VALUES(?,?,?,?,?,?,?,?,?,?,'DELIVERED','history',0)",
      id,
      flight,
      dir,
      kind,
      text,
      ver,
      ref,
      time,
      time + 4,
      route.at(-1),
    )
    for (const [idx, name] of route.entries())
      this.log(
        name,
        'INFO',
        dir + ' ' + kind + ' ' + (idx === 5 ? 'committed' : 'forwarded'),
        id,
        flight,
        time + Math.min(4, idx),
      )
    if (kind === 'ACK') this.run('INSERT INTO receipts VALUES(?,?,?,?,?)', id, ref, flight, ver, time + 4)
    return id
  }
  nextId() {
    // Sequence, not the transport reference, determines chronological order.
    let id
    do {
      id = 'AC-' + randomInt(10000, 100000)
    } while (this.get('SELECT 1 FROM messages WHERE id=?', id))
    return id
  }
  send({ flight, kind, dir, text = '', ref = '' }, source = 'user') {
    const plan = byId(flight),
      f = this.get('SELECT * FROM flights WHERE flight_no=?', String(flight))
    ensure(plan && f, '找不到指定航班')
    ensure((dir === 'UP' || dir === 'DOWN') && allowedKinds[dir].includes(kind), '此方向不支持该报文')
    ensure(typeof text === 'string' && text.length <= (kind === 'OFP' ? 1500 : 500), '报文长度或格式有误')
    ensure(typeof ref === 'string' && ref.length < 64, '无效的关联编号')
    text = text.trim()
    let version = 0,
      pos = f.progress
    if (kind === 'TEXT') ensure(text, '请输入报文')
    if (kind === 'OFP') {
      version = f.ground_ver + 1
      if (!text) text = flight + ' · ' + plan.from.name + ' → ' + plan.to.name + ' · 运行资料 V' + version
      this.run('UPDATE flights SET ground_ver=? WHERE flight_no=?', version, flight)
    } else if (kind === 'ACK') {
      const orig = this.get(
        "SELECT * FROM messages WHERE id=? AND flight_no=? AND kind='OFP' AND status='DELIVERED'",
        ref,
        flight,
      )
      ensure(orig && orig.version === f.air_ver && orig.version > f.signed_ver, '请选择机上最新的未签收资料')
      version = orig.version
      text = '机组已签收飞行资料 V' + version
      this.run('UPDATE flights SET signed_ver=? WHERE flight_no=?', version, flight)
    } else if (phases.includes(kind)) {
      ensure(
        phases[phases.indexOf(f.air_state) + 1] === kind,
        '航班阶段已变化，请按推出、起飞、落地、入位顺序发送',
      )
      text = flight + ' / ' + plan.tail + ' ' + kind + ' ' + stamp(this.now) + ' CST'
      this.run('UPDATE flights SET air_state=?,air_time=? WHERE flight_no=?', kind, this.now, flight)
      pos = kind === 'OUT' ? 0 : kind === 'OFF' ? 0.01 : 1
    } else if (kind === 'POS') {
      ensure(f.air_state === 'OFF', '仅在飞行中可发送位置报告')
      pos = Math.min(0.98, Math.max(f.progress + 0.001, (this.now - plan.etd) / (plan.eta - plan.etd)))
      const xy = point(plan, pos)
      text = flight + ' POS ' + xy.lat.toFixed(4) + 'N ' + xy.lon.toFixed(4) + 'E · ' + stamp(this.now)
    }
    const id = this.nextId(),
      node = paths[dir][0]
    this.run(
      "INSERT INTO messages(id,flight_no,direction,kind,body,version,ref,created_at,updated_at,node,status,source,position) VALUES(?,?,?,?,?,?,?,?,?,?,'QUEUED',?,?)",
      id,
      flight,
      dir,
      kind,
      text,
      version,
      ref,
      this.now,
      this.now,
      node,
      source,
      pos,
    )
    this.run("INSERT INTO queue VALUES(?,?,0,'','QUEUED',0)", id, node)
    this.log(node, 'INFO', dir + ' ' + kind + ' accepted', id, flight)
    if (source === 'user')
      this.audit(dir === 'UP' ? '地面运控' : '机载 EFB', '提交报文', id + ' · ' + flight + ' · ' + kind)
    return id
  }
  process(id, drain = false) {
    const m = this.get('SELECT * FROM messages WHERE id=?', id)
    const q = this.get('SELECT * FROM queue WHERE message_id=?', id)
    if (!q || q.state === 'HELD') return
    const route = paths[m.direction]
    for (let hop = q.hop; hop < route.length; hop++) {
      const name = route[hop],
        last = hop === route.length - 1
      const service = this.get('SELECT * FROM services WHERE host=?', name)
      // Configurable nodes are the dedicated B-2542 lane. Stopping a whole host affects every flight.
      let error = m.flight_no === target || service.state === 'stopped' ? problem(service, m.direction) : ''
      if (!error && last && phases.includes(m.kind)) {
        const f = this.get('SELECT ground_state FROM flights WHERE flight_no=?', m.flight_no)
        if (phases.indexOf(f.ground_state) + 1 !== phases.indexOf(m.kind))
          error = 'SEQUENCE_GAP previous event not committed, ground=' + f.ground_state
      }
      if (!error && last && m.kind === 'POS') {
        const { ground_state } = this.get('SELECT ground_state FROM flights WHERE flight_no=?', m.flight_no)
        if (['PLAN', 'OUT'].includes(ground_state))
          error = 'SEQUENCE_GAP missing OFF before position, ground=' + ground_state
      }
      if (error) {
        this.run(
          "UPDATE queue SET state='HELD',attempts=attempts+1,last_error=?,node=?,hop=? WHERE message_id=?",
          error,
          name,
          hop,
          id,
        )
        this.run("UPDATE messages SET status='HELD',updated_at=?,node=? WHERE id=?", this.now, name, id)
        this.log(name, 'ERROR', m.kind + ' ' + error, id, m.flight_no)
        this.log('mq-01', 'WARN', 'hold for manual replay · failed node=' + name, id, m.flight_no)
        return
      }
      this.log(
        name,
        'INFO',
        m.direction + ' ' + m.kind + (last ? ' committed' : ' forwarded next=' + route[hop + 1]),
        id,
        m.flight_no,
      )
      if (last) {
        this.commit(m)
        this.run('DELETE FROM queue WHERE message_id=?', id)
        this.run("UPDATE messages SET status='DELIVERED',updated_at=?,node=? WHERE id=?", this.now, name, id)
        return
      }
      this.run("UPDATE queue SET node=?,hop=?,state='TRANSIT' WHERE message_id=?", route[hop + 1], hop + 1, id)
      this.run(
        "UPDATE messages SET status='TRANSIT',node=?,updated_at=? WHERE id=?",
        route[hop + 1],
        this.now,
        id,
      )
      if (!drain) return
    }
  }
  commit(m) {
    const f = m.flight_no
    if (phases.includes(m.kind)) {
      this.run('INSERT INTO flight_events VALUES(?,?,?,?,?)', m.id, f, m.kind, m.created_at, this.now)
      this.run(
        'UPDATE flights SET ground_state=?,ground_time=?,progress=? WHERE flight_no=?',
        m.kind,
        m.created_at,
        m.position,
        f,
      )
    }
    if (m.kind === 'POS')
      this.run(
        "UPDATE flights SET progress=MAX(progress,?) WHERE flight_no=? AND ground_state='OFF'",
        m.position,
        f,
      )
    if (m.kind === 'OFP') this.run('UPDATE flights SET air_ver=MAX(air_ver,?) WHERE flight_no=?', m.version, f)
    if (m.kind === 'ACK') {
      this.run('INSERT INTO receipts VALUES(?,?,?,?,?)', m.id, m.ref, f, m.version, this.now)
      this.run('UPDATE flights SET ack_ver=MAX(ack_ver,?) WHERE flight_no=?', m.version, f)
    }
  }
  tick(advance = false) {
    this.pulse++
    const any = this.get("SELECT 1 AS n FROM queue WHERE state!='HELD' LIMIT 1")
    if (!any && !advance) return
    this.transaction(() => {
      if (advance) {
        this.now++
        if (this.now % 16 === 0) {
          const pool = this.all("SELECT flight_no FROM flights WHERE flight_no!=? AND air_state='OFF'", target)
          if (pool.length && this.get('SELECT COUNT(*) n FROM queue').n < 30) {
            const id = pool[Math.floor(this.now / 16) % pool.length].flight_no
            if (this.now % 48 === 0)
              this.send({ flight: id, dir: 'UP', kind: 'TEXT', text: '例行联络 · 运行信息同步。' }, 'auto')
            else this.send({ flight: id, dir: 'DOWN', kind: 'POS' }, 'auto')
          }
        }
      }
      const current = this.all(
        "SELECT q.message_id FROM queue q JOIN messages m ON q.message_id=m.id WHERE q.state!='HELD' ORDER BY m.seq LIMIT 32",
      )
      for (const q of current) this.process(q.message_id)
    })
  }
  service(name) {
    return this.get('SELECT * FROM services WHERE host=?', name)
  }
  health(row) {
    if (row.state === 'stopped') return 'down'
    if (problem(row, 'DOWN') || problem(row, 'UP') || !row.validated || row.active !== row.pending) return 'warn'
    return 'ok'
  }
  profile() {
    return hosts.map((h, i) => {
      const row = this.service(h.name)
      const backlog = this.get("SELECT COUNT(*) n FROM queue WHERE node=? AND state='HELD'", h.name).n
      const health = this.health(row)
      const wave = Math.round(Math.sin(this.now / 17 + i) * 3)
      return {
        ...{ name: h.name, ip: h.ip, service: h.service, label: h.label, role: h.role },
        health,
        backlog,
        load: health === 'down' ? 0 : 12 + i * 4 + wave + (health === 'warn' ? 25 : 0),
        ram: 37 + i * 5 + wave,
        disk: row.disk_pct,
      }
    })
  }
  flags() {
    const ticket = this.get('SELECT * FROM work_orders')
    if (!ticket) return []
    const f = this.get('SELECT * FROM flights WHERE flight_no=?', target)
    const healthy = this.all('SELECT * FROM services').every((row) => this.health(row) === 'ok')
    const back = this.get(
      "SELECT COUNT(*) n FROM queue WHERE state='HELD' OR message_id IN (SELECT id FROM messages WHERE flight_no=?)",
      target,
    ).n
    const lastRetry = this.get(
      "SELECT COALESCE(MAX(id),0) n FROM audit WHERE action IN ('重投报文','启动服务','重启服务','停止服务','暂存配置','清理缓存')",
    ).n
    const probe = (dir) =>
      !!this.get(
        "SELECT id FROM audit WHERE id>? AND action='提交报文' AND detail LIKE ? AND host=? AND SUBSTR(detail,1,8) IN (SELECT id FROM messages WHERE status='DELIVERED')",
        lastRetry,
        '%' + target + '%',
        dir === 'UP' ? '地面运控' : '机载 EFB',
      )
    const { scope, plan } = this.get('SELECT * FROM investigation')
    const answer = [
      ['接手签派报障', ticket.status !== 'open'],
      ['核查业务并记录影响范围', scope],
      ['核对日志与 SQL 证据，登记变更', plan],
      ['确认服务和业务数据恢复一致', healthy && !back && f.air_state === f.ground_state],
      ['维护后新发上行消息并确认送达', probe('UP')],
      ['维护后新发下行消息并确认送达', probe('DOWN')],
    ]
    if (f.ground_ver > 1) answer.push(['签收最新飞行资料并确认地面收到回执', f.ground_ver === f.ack_ver])
    return answer.map(([label, done]) => ({ label, done: !!done }))
  }
  tickets() {
    const t = this.get('SELECT * FROM work_orders')
    if (!t) return []
    const { scope, plan } = this.get('SELECT * FROM investigation')
    const checks = this.flags()
    if (t.status === 'closed') checks.forEach((o) => (o.done = true))
    return [
      {
        id: t.id,
        flight: t.flight_no,
        title: t.title,
        description: t.description,
        severity: t.severity,
        time: t.created_at,
        status: t.status,
        scope: redact(scope),
        authorized: !!plan,
        notes: redact(t.notes),
        closed: t.closed_at,
        checks,
      },
    ]
  }
  canMaintain() {
    const t = this.get('SELECT status FROM work_orders')
    return !t || (t.status !== 'closed' && !!this.get('SELECT plan FROM investigation').plan)
  }
  ticket(action, notes, details = {}) {
    const t = this.get('SELECT * FROM work_orders')
    ensure(t && t.status !== 'closed', '当前没有可处理的工单')
    if (action === 'accept') {
      ensure(t.status === 'open', '工单已接手')
      this.run("UPDATE work_orders SET status='working'")
      this.audit('值班台', '接手工单', t.id)
    } else if (action === 'scope') {
      ensure(t.status !== 'open', '请先接手工单')
      ensure(
        typeof notes === 'string' && notes.trim().length >= 8 && notes.length <= 600,
        '请用 8–600 字记录已核实的业务影响和对照依据',
      )
      this.run('UPDATE investigation SET scope=?', notes.trim())
      this.audit('值班台', '登记影响范围', notes.trim())
    } else if (action === 'change') {
      const review = this.get('SELECT * FROM investigation')
      ensure(t.status === 'working' && review.scope, '请先接手工单并记录影响范围')
      ensure(!review.plan, '本轮已登记变更')
      ensure(
        typeof notes === 'string' && notes.trim().length >= 12 && notes.length <= 600,
        '请用 12–600 字写明变更与回退方案',
      )
      const message = typeof details.message === 'string' ? details.message.trim().toUpperCase() : ''
      const host = typeof details.host === 'string' ? details.host.trim().toLowerCase() : ''
      const match = this.get(
        'SELECT 1 FROM evidence WHERE message_id=? AND host=? AND log_seen=1 AND sql_seen=1',
        message,
        host,
      )
      ensure(match, '证据未匹配。请核对原始报障时段的 ERROR 日志、SQL 返回的编号和填写的主机名。')
      this.run('UPDATE investigation SET plan=?', notes.trim())
      this.audit('值班台', '登记变更', notes.trim())
    } else if (action === 'save') {
      ensure(typeof notes === 'string' && notes.length <= 2000, '记录最多 2000 字')
      this.run('UPDATE work_orders SET notes=?', notes)
      this.audit('值班台', '保存排查记录', t.id)
    } else if (action === 'verify' || action === 'close') {
      ensure(t.status !== 'open', '请先接手工单')
      const remain = this.flags().filter((c) => !c.done)
      ensure(!remain.length, '尚未满足 · ' + remain.map((c) => c.label).join(' / '))
      if (action === 'verify') {
        this.run("UPDATE work_orders SET status='verified'")
        this.audit('值班台', '恢复验证通过', t.id)
      } else {
        ensure(t.status === 'verified', '请先验证恢复情况')
        ensure(
          typeof notes === 'string' && notes.trim().length >= 12 && notes.length <= 2000,
          '请填写 12–2000 字的故障原因、操作和恢复依据',
        )
        this.run("UPDATE work_orders SET status='closed',notes=?,closed_at=?", notes.trim(), this.now)
        this.audit('值班台', '关闭工单', t.id + ' · ' + notes.trim())
      }
    } else throw new BadRequest('不支持的工单操作')
    return { ok: true }
  }
  recordLog(host, lines) {
    for (const { message_id: id } of this.all(
      'SELECT message_id FROM evidence WHERE host=? AND log_seen=0',
      host,
    )) {
      if (lines.some((line) => line.includes(' ERROR ' + id + ' ' + target + ' '))) {
        this.run('UPDATE evidence SET log_seen=1 WHERE message_id=?', id)
        this.run('UPDATE work_orders SET log_read=1')
      }
    }
  }
  recordSQL(statement, result) {
    for (const { message_id: id } of this.all('SELECT message_id FROM evidence WHERE sql_seen=0')) {
      if (result.rows.some((row) => result.referenceColumns?.some((index) => row[index] === id))) {
        this.run('UPDATE evidence SET sql_seen=1 WHERE message_id=?', id)
        this.run('UPDATE work_orders SET db_read=1')
      }
    }
    this.audit('db-01', 'SQL 查询', '只读会话 · ' + result.rows.length + ' 行')
  }
  snapshot() {
    const flights = this.all(
      'SELECT f.*,d.device_id,d.online,d.app_version FROM flights f JOIN devices d ON d.tail=f.tail',
    ).map((f) => {
      const plan = byId(f.flight_no)
      return {
        ...plan,
        air: f.air_state,
        ground: f.ground_state,
        airTime: f.air_time,
        groundTime: f.ground_time,
        airVer: f.air_ver,
        groundVer: f.ground_ver,
        signedVer: f.signed_ver,
        ackVer: f.ack_ver,
        ...point(plan, f.progress),
        progress: f.progress,
        device: f.device_id,
        appVersion: f.app_version,
        online: !!f.online,
      }
    })
    const msg = businessMessages(this)
    return {
      now: this.now,
      rev: this.rev,
      session: this.session,
      scene: this.scene,
      scenes: visibleScenes,
      flights,
      messages: msg,
      hosts: directory,
      tickets: this.tickets(),
      audit: auditView(this.all('SELECT ts AS time,host,action,detail FROM audit ORDER BY id DESC LIMIT 800')),
    }
  }
}
