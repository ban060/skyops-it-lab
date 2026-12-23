import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createApp } from '../server.mjs'

// Inspect serialized HTTP data, not just rendered labels. An opaque correlation
// key must still be usable for an OFP receipt without disclosing the real ID.
const privateId = /AC-\d{5}/i
const faultMarkers =
  /DECODE_FAILED|TOPIC_MISMATCH|CONSUMER_PAUSED|POOL_TIMEOUT|NO_CARRIER|ENOSPC|SEQUENCE_GAP|failed node=/
const hostNames =
  /\b(?:air|link|acars|mq|occ|db)-01\b|\b(?:efb-sync|radio-link|acars-gw|mq-broker|occ-sync|flight-db)\b/
function assertNoSolution(data) {
  const text = JSON.stringify(data)
  // Do not include the entire flight deck in failing test output.
  assert.equal(text.match(privateId)?.[0], undefined, 'a real message identifier escaped the diagnostic session')
  assert.equal(text.match(faultMarkers)?.[0], undefined, 'a fault marker escaped the diagnostic session')
}
function assertPublic(snapshot) {
  assertNoSolution(snapshot)
  assert.equal(snapshot.hosts.length, 6)
  for (const host of snapshot.hosts) {
    assert.deepEqual(Object.keys(host).sort(), ['ip', 'label', 'name', 'role', 'service'])
  }
  assert.equal(new Set(snapshot.messages.map((m) => m.id)).size, snapshot.messages.length)
  for (const m of snapshot.messages) {
    assert.ok(m.id)
    assert.ok(['QUEUED', 'DELIVERED'].includes(m.status), 'internal delivery state was exposed')
    for (const k of ['node', 'hop', 'source', 'attempts', 'last_error']) assert.ok(!(k in m), k)
  }
  for (const ticket of snapshot.tickets) {
    for (const key of ['ref', 'node', 'host', 'faults']) assert.ok(!(key in ticket), key)
  }
}

// Exercise the same HTTP API and persistent SQLite file as the workstations.
// A separate loopback port and throwaway directory isolate each training run.
async function fixture(t) {
  const scratch = new URL('../.work/', import.meta.url)
  await mkdir(scratch, { recursive: true })
  const dir = await mkdtemp(new URL('integration-', scratch))
  const filename = join(dir, 'lab.sqlite')
  let server, url
  async function stop() {
    if (!server?.listening) return
    server.close()
    await once(server, 'close')
  }
  t.after(async () => {
    await stop()
    await rm(dir, { recursive: true, force: true })
  })
  async function start() {
    server = createApp({ filename, tickMs: 30 })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    url = 'http://127.0.0.1:' + server.address().port + '/api/'
  }
  await start()

  let session
  async function request(path, body, token) {
    const headers = { 'Content-Type': 'application/json' }
    if (token) headers.Authorization = 'Bearer ' + token
    const res = await fetch(url + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify({ session, ...body }) : undefined,
      signal: AbortSignal.timeout(5000),
    })
    const data = await res.json()
    if (!res.ok) {
      assert.ok(data.error, path + ' must explain the error')
      throw new Error(path + ' (' + res.status + ') ' + data.error)
    }
    return data
  }
  const state = () => request('state')
  const initial = await state()
  session = initial.session
  const login = async (host) => {
    const { token } = await request('login', { host, user: 'ops', password: 'SkyOps42' })
    assert.ok(token)
    return token
  }
  const exec = async (token, command) => (await request('exec', { command }, token)).output
  const rows = async (token, statement) => (await request('sql', { statement }, token)).rows
  const send = async (message) => {
    const response = await request('send', message)
    assertNoSolution(response)
    const { id } = response
    assert.ok(id)
    return id
  }
  const switchTo = async (scene) => {
    const result = await request('start', { scene })
    assertNoSolution(result)
    session = result.session
    return state()
  }
  async function delivery(id) {
    const deadline = Date.now() + 5000
    let message
    do {
      const snapshot = await state()
      message = snapshot.messages.find((m) => m.id === id)
      if (message?.status === 'DELIVERED') return message
      await sleep(40)
    } while (Date.now() < deadline)
    assert.fail('Expected delivery of ' + id + ', got ' + JSON.stringify(message))
  }
  return { initial, state, request, login, exec, rows, send, delivery, start, stop, switchTo }
}

test('all dispatch reports, host lists, scene selectors and archives withhold diagnostic answers', async (t) => {
  const { initial, request, switchTo, state, login, exec, rows } = await fixture(t)
  const stale = await login('db-01')
  const directory = initial.hosts
  for (const scene of initial.scenes) {
    const snapshot = await switchTo(scene.id)
    assertPublic(snapshot)
    assert.deepEqual(snapshot.hosts, directory, 'the directory cannot be sorted by the fault')
    assert.doesNotMatch(JSON.stringify([snapshot.scenes, snapshot.tickets]), hostNames)
    if (scene.id !== 'free') {
      assert.equal(snapshot.tickets.length, 1)
      assert.equal(snapshot.tickets[0].authorized, false)
      assert.equal(snapshot.tickets[0].scope, '')
      await assert.rejects(request('ticket', { action: 'hint' }), /ticket \(4/)
      assertPublic(await state())
    }
    const archives = await request('archives')
    assertNoSolution(archives)
    for (const arc of archives) {
      assert.doesNotMatch(JSON.stringify(arc.records), hostNames)
      assert.ok(arc.records.every((r) => !r.ref))
    }
  }
  await assert.rejects(exec(stale, 'hostname'), /exec \(4/)
  await switchTo('s1')
  const db = await login('db-01')
  const ticketRows = await rows(db, 'SELECT * FROM work_orders')
  assert.equal(ticketRows.length, 1)
  assertNoSolution(ticketRows)
  assert.doesNotMatch(JSON.stringify(ticketRows), hostNames)
})

test('host login is enforced, scoped to one machine and invalidated by logout', async (t) => {
  const { request, exec, login, rows } = await fixture(t)
  await assert.rejects(request('login', { host: 'acars-01', user: 'ops', password: 'wrong' }), /login \(4/)
  await assert.rejects(exec(null, 'hostname'), /exec \(4/)
  const gw = await login('acars-01')
  const db = await login('db-01')
  assert.notEqual(gw, db)
  assert.match(await exec(gw, 'hostname'), /acars-01/)
  await assert.rejects(rows(gw, 'SELECT 1'), /sql \(4/)
  await request('logout', {}, gw)
  await assert.rejects(exec(gw, 'hostname'), /exec \(4/)
  assert.deepEqual(await rows(db, 'SELECT 1'), [[1]])
})

test('a healthy aircraft receives a new OFP and returns its versioned signed receipt while another is held', async (t) => {
  const { initial, state, request, send, delivery, login, rows } = await fixture(t)
  const flight = 'CA1501'
  const current = (s) => s.flights.find((f) => f.id === flight)
  const version = current(initial).groundVer + 1
  const text = '训练用飞行资料 · PEK → SHA'
  const up = await send({ flight, dir: 'UP', kind: 'OFP', text })
  const delivered = await delivery(up)
  assert.equal(delivered.version, version)
  assert.equal(delivered.text, text)
  assert.equal(current(await state()).airVer, version)
  await assert.rejects(request('send', { flight: '3U8633', dir: 'DOWN', kind: 'ACK', ref: up }), /send \(4/)
  const down = await send({ flight, dir: 'DOWN', kind: 'ACK', ref: up })
  assert.equal((await delivery(down)).ref, up)
  const snapshot = await state()
  assertPublic(snapshot)
  const f = current(snapshot)
  assert.deepEqual([f.signedVer, f.ackVer], [version, version])
  const db = await login('db-01')
  const receipt = await rows(
    db,
    `SELECT r.flight_no,r.version,r.ref,r.message_id
    FROM receipts r JOIN messages m ON m.id=r.ref
    WHERE m.kind='OFP' AND r.flight_no='${flight}' AND r.version=${version}`,
  )
  assert.equal(receipt.length, 1)
  assert.deepEqual(receipt[0].slice(0, 2), [flight, version])
  assert.match(receipt[0][2], privateId)
  assert.match(receipt[0][3], privateId)
  assert.notEqual(receipt[0][2], up)
  assert.notEqual(receipt[0][3], down)
  assert.deepEqual(await rows(db, "SELECT status FROM messages WHERE flight_no='3U8633' AND kind='OFF'"), [
    ['HELD'],
  ])
})

test('an incident requires diagnosis, configuration, replay, bilateral verification and a closing report', async (t) => {
  const { initial, state, request, login, exec, rows, send, delivery, start, stop, switchTo } = await fixture(t)
  const flight = '3U8633'
  const incident = (s) => s.messages.find((m) => m.flight === flight && m.kind === 'OFF')
  const ticket = (action, notes, fields = {}) => request('ticket', { action, notes, ...fields })
  const scope = '核查签派席航班动态及同一时段对照航班，初判单班受影响。'
  const plan = '备份当前配置，核对后按范围调整，若自检失败恢复原配置并复核。'
  const phases = async () => {
    const f = (await state()).flights.find((row) => row.id === flight)
    return [f.air, f.ground]
  }
  assert.deepEqual(await phases(), ['OFF', 'OUT'])
  assertPublic(initial)
  assert.equal(incident(initial).status, 'QUEUED')
  await assert.rejects(ticket('scope', scope), /ticket \(4/)
  await ticket('accept')
  await assert.rejects(ticket('scope', '未知'), /ticket \(4/)
  await ticket('scope', scope)
  assert.equal((await state()).tickets[0].scope, scope)
  await assert.rejects(ticket('verify'), /ticket \(4/)
  await assert.rejects(ticket('close', '尚未排障，不应该可以直接关闭工单。'), /ticket \(4/)

  const gateway = await login('acars-01')
  const mq = await login('mq-01')
  const db = await login('db-01')
  const before = await exec(gateway, 'opsctl show')
  await exec(gateway, 'opsctl set schema v2')
  assert.equal(await exec(gateway, 'opsctl show'), before, 'writes must wait for change registration')
  const log = await exec(gateway, 'journalctl -u acars-gw -n 100 | grep 3U8633')
  const error = log.split('\n').find((line) => line.includes('ERROR') && line.includes('OFF'))
  const ref = error?.match(privateId)?.[0]
  assert.ok(ref, 'the assigned operator must discover the identifier in the journal')
  assert.notEqual(ref, incident(initial).id)
  const evidence = { message: ref, host: 'acars-01' }
  await assert.rejects(ticket('change', plan, evidence), /ticket \(4/)
  await exec(mq, 'mqctl replay ' + ref)
  assert.deepEqual(
    await rows(
      db,
      `SELECT m.id,f.air_state,f.ground_state,m.status,q.attempts FROM flights f
      JOIN messages m ON m.flight_no=f.flight_no JOIN queue q ON q.message_id=m.id
      WHERE f.flight_no='3U8633' AND m.id='${ref}'`,
    ),
    [[ref, 'OFF', 'OUT', 'HELD', 1]],
  )
  for (const [notes, attempt] of [
    ['备份', evidence],
    [plan, { ...evidence, host: 'link-01' }],
    [plan, { ...evidence, message: incident(initial).id }],
  ]) {
    await assert.rejects(ticket('change', notes, attempt), (err) => {
      assert.match(err.message, /ticket \(4/)
      assertNoSolution(err.message)
      assert.doesNotMatch(err.message, hostNames)
      return true
    })
  }
  assert.equal((await state()).tickets[0].authorized, false)
  assertPublic(await state())
  await ticket('change', plan, evidence)
  assert.equal((await state()).tickets[0].authorized, true)
  await assert.rejects(rows(db, "UPDATE flights SET ground_state='OFF' WHERE flight_no='3U8633'"), /sql \(4/)

  // A restart does not repair a mismatched parser, and fixing the parser
  // does not silently repost or erase the original held report.
  await exec(gateway, 'systemctl restart acars-gw')
  assert.deepEqual(await phases(), ['OFF', 'OUT'])
  await exec(gateway, 'opsctl set schema v2')
  await exec(gateway, 'opsctl check')
  await exec(gateway, 'systemctl restart acars-gw')
  assert.equal(incident(await state()).status, 'QUEUED')
  assert.ok((await exec(mq, 'mqctl list')).includes(ref))
  await exec(mq, 'mqctl replay ' + ref)
  await delivery(incident(initial).id)
  assert.deepEqual(await phases(), ['OFF', 'OFF'])
  await assert.rejects(ticket('verify'), /ticket \(4/)

  for (const dir of ['UP', 'DOWN']) {
    const text = '恢复检查 ' + dir
    const id = await send({ flight, dir, kind: 'TEXT', text })
    assert.equal((await delivery(id)).text, text)
  }
  const result = await request('sql', { statement: "SELECT * FROM flights WHERE flight_no='3U8633'" }, db)
  assert.equal(result.rows[0][result.columns.indexOf('ground_state')], 'OFF')
  await ticket('verify')
  assert.equal((await state()).tickets[0].status, 'verified')
  await assert.rejects(ticket('close', 'done'), /ticket \(4/)
  const notes = '核实网关解析版本异常，更新配置并重投起飞报文，双向通信已验证。'
  await ticket('close', notes)

  // Reopening the same file should retain recovery and not reuse the old token.
  await stop()
  await start()
  const restored = await state()
  assert.equal(restored.tickets[0].status, 'closed')
  assert.equal(incident(restored).status, 'DELIVERED')
  assert.deepEqual(await phases(), ['OFF', 'OFF'])
  await assert.rejects(exec(gateway, 'hostname'), /exec \(4/)
  assertPublic(restored)
  await switchTo('s1')
  assertNoSolution(await request('archives'))
  assert.equal((await state()).tickets[0].authorized, false)
})

test('a time-bounded investigation must return the exact source ID, not a constant or a count', async (t) => {
  const { request, login, exec, rows, state } = await fixture(t)
  const ticket = (action, notes, fields = {}) => request('ticket', { action, notes, ...fields })
  await ticket('accept')
  await ticket('scope', '核对了地面同类业务，其他席位尚待确认。')
  const host = await login('acars-01'),
    db = await login('db-01')
  const timed = (window) => exec(host, 'journalctl -u acars-gw ' + window + ' | grep 3U8633')
  const ref = (await rows(db, "SELECT id FROM messages WHERE flight_no='3U8633' AND kind='OFF'"))[0][0]
  const fields = { host: 'acars-01', message: ref }
  const plan = '确认影响并记录当前运行值，校验后调整，异常则回退。'
  assert.ok(!(await timed('--since 14:20 --until 14:25')).includes(ref))
  await assert.rejects(ticket('change', plan, fields))
  assert.ok((await timed('--since 14:18 --until 14:19')).includes(ref))
  await ticket('change', plan, fields)
  assert.equal((await state()).tickets[0].authorized, true)
  const second = await fixture(t)
  const gw = await second.login('acars-01'),
    sq = await second.login('db-01')
  await second.request('ticket', { action: 'accept' })
  await second.request('ticket', { action: 'scope', notes: '已记录签派反映的单班异常，范围尚待核实。' })
  const id = (await second.exec(gw, 'journalctl -p err | grep 3U8633')).match(privateId)[0]
  for (const statement of ['SELECT count(*) FROM messages', "SELECT '" + id + "' as id FROM messages LIMIT 1"]) {
    await second.rows(sq, statement)
    await assert.rejects(
      second.request('ticket', { action: 'change', notes: plan, host: 'acars-01', message: id }),
    )
  }
  await second.rows(sq, "SELECT id AS 报文 FROM messages WHERE id='" + id + "'")
  await second.request('ticket', { action: 'change', notes: plan, host: 'acars-01', message: id })
  assertPublic(await second.state())
})
