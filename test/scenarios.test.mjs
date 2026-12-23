import test from 'node:test'
import assert from 'node:assert/strict'
import { Engine } from '../lib/engine.mjs'
import { command } from '../lib/shell.mjs'

const target = '3U8633'
const scope = '对比地面记录及相同时段相邻航班，已知影响本次航班。'
const plan = '先留存日志及当前配置，分步骤恢复，验证失败则回退并升级处理。'
const corrections = {
  'air-01': ['efb-sync', 'cachectl prune', 'ENOSPC'],
  'link-01': ['radio-link', 'opsctl set channel primary', 'NO_CARRIER'],
  'mq-01': ['mq-broker', 'opsctl set consumer running', 'CONSUMER_PAUSED'],
  'occ-01': ['occ-sync', 'opsctl set topic aoc.events', 'TOPIC_MISMATCH'],
  'db-01': ['flight-db', 'opsctl set pool_limit 16', 'POOL_TIMEOUT'],
  'acars-01': ['acars-gw', 'opsctl set schema v2', 'DECODE_FAILED'],
}

function exercise(t, scene) {
  const e = new Engine(':memory:')
  t.after(() => e.db.close())
  e.start(scene)
  const run = (host, cmd) => e.transaction(() => command(e, host, cmd))
  const db = (sql) => {
    const stmt = e.db.prepare(sql)
    stmt.setReturnArrays(true)
    const rows = stmt.all()
    e.transaction(() =>
      e.recordSQL(sql, {
        rows,
        referenceColumns: stmt
          .columns()
          .flatMap((c, i) => (c.column === 'id' || c.column === 'message_id' ? [i] : [])),
      }),
    )
    return rows
  }
  const ticket = (action, notes, fields) => e.transaction(() => e.ticket(action, notes, fields))
  const flight = () => e.get('SELECT * FROM flights WHERE flight_no=?', target)
  const held = () =>
    e.all(`SELECT m.*, q.attempts, q.last_error FROM messages m
    JOIN queue q ON q.message_id=m.id WHERE q.state='HELD' ORDER BY m.seq`)
  const message = (id) => e.get('SELECT * FROM messages WHERE id=?', id)
  const drain = () => {
    // Exercise normal single-hop worker ticks. Do not jump straight to commit.
    for (let i = 0; i < 8; i++) e.tick()
  }
  const send = (dir, kind, extra = {}) =>
    e.transaction(() => e.send({ flight: target, dir, kind, text: '双向送达测试', ...extra }))
  const replay = (id) => {
    run('mq-01', 'mqctl replay ' + id)
    drain()
    return message(id)
  }
  function investigate() {
    ticket('accept')
    assert.throws(() => ticket('verify'))
    ticket('scope', scope)
    const rows = db("SELECT flight_no,air_state,ground_state FROM flights WHERE flight_no='3U8633'")
    assert.equal(rows.length, 1)
    const failures = held()
    for (const fault of failures) {
      const journal = run(fault.node, 'journalctl -p err | grep 3U8633')
      assert.ok(journal.includes(fault.id))
      assert.ok(journal.includes(corrections[fault.node][2]))
    }
    const evidence = { message: failures[0].id, host: failures[0].node }
    assert.throws(() => ticket('change', plan, evidence), 'a flight row is not evidence of a particular message')
    const messages = db(`SELECT m.id,m.flight_no,m.kind,q.node FROM messages m
      JOIN queue q ON q.message_id=m.id WHERE m.flight_no='3U8633' AND m.status='HELD' ORDER BY m.seq`)
    assert.deepEqual(
      messages.map((r) => r[0]),
      failures.map((m) => m.id),
    )
    ticket('change', plan, evidence)
    assert.equal(e.tickets()[0].authorized, true)
  }
  function repair(host) {
    const [unit, change] = corrections[host]
    run(host, change)
    assert.equal(e.health(e.service(host)), 'warn')
    run(host, 'systemctl restart ' + unit)
    assert.equal(e.health(e.service(host)), 'warn', 'a pending change must pass validation first')
    run(host, 'opsctl check')
    run(host, 'systemctl restart ' + unit)
    assert.equal(e.health(e.service(host)), 'ok')
  }
  function sign() {
    const ref = e.get(
      "SELECT id FROM messages WHERE kind='OFP' AND flight_no=? ORDER BY seq DESC LIMIT 1",
      target,
    ).id
    const ack = send('DOWN', 'ACK', { ref })
    assert.throws(() => send('DOWN', 'ACK', { ref }))
    drain()
    assert.equal(message(ack).status, 'DELIVERED')
    assert.equal(flight().ack_ver, flight().ground_ver)
    assert.equal(e.get('SELECT COUNT(*) n FROM receipts WHERE ref=? AND message_id=?', ref, ack).n, 1)
  }
  function close() {
    assert.equal(held().length, 0)
    assert.throws(() => ticket('verify'), 'old traffic should never qualify as a fresh recovery probe')
    const probes = [send('UP', 'TEXT'), send('DOWN', 'TEXT')]
    assert.throws(() => ticket('verify'), 'probes must finish traversing the route')
    drain()
    for (const id of probes) assert.equal(message(id).status, 'DELIVERED')
    db("SELECT * FROM flights WHERE flight_no='3U8633'")
    ticket('verify')
    ticket('close', '核对错误日志与业务数据，恢复配置并补投原报文，验证双向通信正常。')
    assert.equal(e.tickets()[0].status, 'closed')
  }
  return { e, run, db, ticket, flight, held, message, drain, send, replay, investigate, repair, sign, close }
}

test('s1 · an out-of-sequence position cannot mask a missing departure event', (t) => {
  const x = exercise(t, 's1')
  x.investigate()
  const [off] = x.held()
  x.repair('acars-01')
  const pos = x.send('DOWN', 'POS')
  x.drain()
  assert.equal(x.message(pos).status, 'HELD')
  assert.match(x.run('mq-01', 'mqctl inspect ' + pos), /SEQUENCE_GAP/)
  assert.equal(x.flight().ground_state, 'OUT')
  x.replay(off.id)
  x.replay(pos)
  assert.equal(x.flight().progress, x.message(pos).position)
  x.close()
})

test('s2 · EFB cache clean-up neither signs nor delivers the missing dispatch package', (t) => {
  const x = exercise(t, 's2')
  x.investigate()
  const [ofp] = x.held()
  assert.equal(ofp.kind, 'OFP')
  assert.equal(x.flight().air_ver, 1)
  assert.equal(x.flight().ground_ver, 2)
  assert.match(x.run('air-01', 'df -h'), /99%/)
  assert.match(x.run('air-01', 'opsctl check'), /ENOSPC/)
  assert.throws(() => x.send('DOWN', 'ACK', { ref: ofp.id }))
  x.repair('air-01')
  assert.equal(x.flight().air_ver, 1)
  assert.equal(x.replay(ofp.id).status, 'DELIVERED')
  assert.equal(x.flight().air_ver, 2)
  assert.equal(x.flight().ack_ver, 1)
  x.sign()
  x.close()
})

test('s3 · a link outage queues both directions and preserves failed attempts until recovery', (t) => {
  const x = exercise(t, 's3')
  x.investigate()
  const [down, up] = x.held()
  assert.deepEqual([down.direction, up.direction], ['DOWN', 'UP'])
  const device = () => x.e.snapshot().flights.find((f) => f.id === target)
  assert.equal(device().online, false)
  assert.equal(x.replay(down.id).status, 'HELD')
  assert.equal(x.held()[0].attempts, down.attempts + 1)
  x.repair('link-01')
  assert.equal(device().online, true)
  x.replay(down.id)
  assert.deepEqual(
    x.held().map((m) => m.id),
    [up.id],
  )
  x.replay(up.id)
  x.close()
})

test('s4 · a paused consumer requires individual replay without duplicate delivery', (t) => {
  const x = exercise(t, 's4')
  x.investigate()
  const originals = x.held()
  assert.equal(originals.length, 2)
  x.repair('mq-01')
  x.drain()
  assert.equal(x.held().length, 2)
  const refused = x.run('mq-01', 'mqctl replay ' + originals[1].id)
  assert.ok(refused.includes(originals[0].id), 'blocked replay should identify the prerequisite')
  assert.equal(x.message(originals[1].id).status, 'HELD')
  for (const { id, body } of originals) {
    assert.equal(x.replay(id).body, body)
    x.replay(id)
    const commits = x.e.get(
      "SELECT COUNT(*) n FROM event_log WHERE message_id=? AND detail LIKE '%committed%'",
      id,
    )
    assert.equal(commits.n, 1)
  }
  x.close()
})

test('s5 · OCC subscription replay records the event with the original OFF time', (t) => {
  const x = exercise(t, 's5')
  x.investigate()
  const [off] = x.held()
  assert.equal(x.flight().ground_state, 'OUT')
  assert.equal(x.flight().air_state, 'OFF')
  x.repair('occ-01')
  assert.equal(x.flight().ground_state, 'OUT')
  x.replay(off.id)
  const stored = x.e.get('SELECT * FROM flight_events WHERE message_id=?', off.id)
  assert.equal(stored.event, 'OFF')
  assert.equal(stored.event_time, off.created_at)
  assert.ok(stored.received_at > stored.event_time)
  assert.equal(x.flight().ground_time, off.created_at)
  assert.equal(x.flight().ground_state, 'OFF')
  x.close()
})

test('s6 · syntactically valid but undersized writer pool still blocks a position report', (t) => {
  const x = exercise(t, 's6')
  x.investigate()
  const [pos] = x.held()
  const start = x.flight().progress
  x.run('db-01', 'opsctl set pool_limit 4')
  x.run('db-01', 'opsctl check')
  x.run('db-01', 'systemctl restart flight-db')
  assert.equal(x.e.service('db-01').active, '4')
  assert.equal(x.replay(pos.id).status, 'HELD')
  assert.equal(x.flight().progress, start)
  x.repair('db-01')
  x.replay(pos.id)
  assert.ok(x.flight().progress > start)
  assert.equal(x.flight().progress, pos.position)
  x.close()
})

test('s7 · fixing the ground parser leaves the aircraft-side failure and pending receipt outstanding', (t) => {
  const x = exercise(t, 's7')
  x.investigate()
  const [off, ofp] = x.held()
  x.repair('acars-01')
  x.replay(off.id)
  assert.equal(x.flight().ground_state, 'OFF')
  assert.equal(x.replay(ofp.id).status, 'HELD')
  assert.equal(x.flight().air_ver, 1)
  assert.throws(() => x.ticket('verify'))
  x.repair('air-01')
  x.replay(ofp.id)
  assert.equal(x.flight().ack_ver, 1)
  x.sign()
  x.close()
})

test('s7 · logs and SQL must describe the same failed message, not two unrelated findings', (t) => {
  const x = exercise(t, 's7')
  x.ticket('accept')
  x.ticket('scope', scope)
  const [a, b] = x.held()
  const evidence = (m) => ({ host: m.node, message: m.id })
  const query = (id) => x.db("SELECT id,flight_no,status FROM messages WHERE id='" + id + "'")
  assert.ok(x.run(a.node, 'journalctl -p err | grep ' + a.id).includes(a.id))
  assert.equal(query(b.id)[0][0], b.id)
  assert.throws(() => x.ticket('change', plan, evidence(a)))
  assert.throws(() => x.ticket('change', plan, evidence(b)))
  assert.throws(() => x.ticket('change', plan, { message: b.id, host: a.node }))
  assert.equal(x.e.tickets()[0].authorized, false)
  const before = x.e.service(b.node)
  x.run(b.node, corrections[b.node][1])
  assert.deepEqual(x.e.service(b.node), before)
  query(a.id)
  x.ticket('change', plan, evidence(a))
  assert.equal(x.e.tickets()[0].authorized, true)
})

test('blind · follow the observed evidence in a random assignment with no hint access', (t) => {
  const x = exercise(t, 'blind')
  const snapshot = x.e.snapshot()
  assert.equal(snapshot.scene, 'blind')
  assert.throws(() => x.ticket('hint'))
  assert.ok(!x.e.tickets()[0].hint)
  assert.doesNotMatch(JSON.stringify(snapshot.tickets[0]), /AC-\d{5}|\b[a-z]+-01\b/i)
  x.investigate()
  const failures = x.held()
  assert.ok(failures.length > 0)
  for (const node of new Set(failures.map((m) => m.node))) x.repair(node)
  for (const { id } of failures) assert.equal(x.replay(id).status, 'DELIVERED')
  if (x.flight().ground_ver > x.flight().ack_ver) x.sign()
  x.close()
})

test('free · a host stop impacts other aircraft too, and switching exercises archives and isolates state', (t) => {
  const x = exercise(t, 'free')
  assert.equal(x.e.tickets().length, 0)
  assert.ok(x.e.profile().every((h) => h.health === 'ok'))
  x.run('link-01', 'systemctl stop radio-link')
  const id = x.send('DOWN', 'TEXT', { flight: 'CA1501', text: '临时链路演练' })
  x.drain()
  assert.equal(x.message(id).status, 'HELD')
  x.run('link-01', 'systemctl start radio-link')
  assert.equal(x.replay(id).status, 'DELIVERED')
  const previous = x.e.session
  x.e.start('s2')
  assert.notEqual(x.e.session, previous)
  assert.equal(x.held().length, 1)
  assert.equal(x.held()[0].kind, 'OFP')
  assert.equal(x.e.get("SELECT count(*) n FROM messages WHERE body='临时链路演练'").n, 0)
  assert.ok(x.e.get('SELECT steps FROM archives WHERE session=?', previous).steps.includes('radio-link'))
})
