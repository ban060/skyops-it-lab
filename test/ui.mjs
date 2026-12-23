// Run after npm run build. Exercise only the UI, using a disposable server and SQLite file.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createApp } from '../server.mjs'

const scratch = new URL('../.work/', import.meta.url)
await mkdir(scratch, { recursive: true })
const temp = await mkdtemp(new URL('ui-', scratch))
const errors = []
let browser, server, page
const button = (scope, name) => scope.getByRole('button', { name, exact: typeof name === 'string' })
const click = (name, scope = page) => button(scope, name).click()
const nav = (name) => click(name, page.locator('.rail nav'))
const ticket = () => nav(/^故障工单/)
async function logIn() {
  assert.equal(await page.locator('#cx-user').inputValue(), 'ops')
  await page.locator('#cx-pwd').fill('SkyOps42')
  await click('登录服务器')
}
async function host(name) {
  await page.locator('.cx-host-list button').filter({ hasText: name }).click()
  await page.locator('.cx-host-head strong').filter({ hasText: name }).waitFor()
}
async function run(text) {
  const input = page.getByLabel('终端命令', { exact: true })
  const list = page.locator('.cx-output .cx-entry pre')
  const n = await list.count()
  await input.fill(text)
  await input.press('Enter')
  const pre = list.nth(n).filter({ hasText: /\S/ })
  await pre.waitFor()
  return pre.innerText()
}
async function query(statement) {
  const editor = page.getByLabel('SQL 查询语句', { exact: true })
  await editor.fill(statement)
  await click('执行查询')
  const results = page.locator('.cx-results')
  await results.locator('tbody, .cx-query-error').waitFor()
  assert.equal(await results.locator('.cx-query-error').count(), 0, await results.innerText())
  return results
    .locator('tbody tr')
    .evaluateAll((rows) => rows.map((row) => Array.from(row.cells, (td) => td.innerText)))
}
try {
  server = createApp({ filename: join(temp, 'db.sqlite'), tickMs: 50 })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium', headless: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 } })
  context.setDefaultTimeout(7000)
  context.on('page', (tab) => tab.on('pageerror', (e) => errors.push(e.message)))
  page = await context.newPage()
  await page.goto(url)
  await ticket()
  const flight = '3U8633'
  const checkPublic = async () => {
    const content = await page.locator('body').innerHTML()
    assert.doesNotMatch(content, /AC-\d{5}|待重投|故障节点|一键排故|报文追踪|自检告警|获取排查提示|DECODE_FAILED/)
  }
  await checkPublic()
  await click('接手工单')
  await page.locator('.assignment .meta').filter({ hasText: '处理中' }).waitFor()
  for (const name of [
    '值班总览',
    '地面运控',
    '机载 EFB',
    '操作记录',
    '演练指南',
    '服务器终端',
    '数据库查询',
    '业务监控',
  ]) {
    await nav(name)
    await checkPublic()
  }
  await page.getByLabel('类型', { exact: true }).selectOption('OFF')
  await page.locator('.lab-table tbody').filter({ hasText: 'ZH9105' }).waitFor()
  assert.ok(!(await page.locator('.lab-table tbody').innerText()).includes(flight))
  await ticket()
  await page
    .getByLabel('影响范围', { exact: true })
    .fill('同一时段另有两个航班更新，当前仅该班报障，其他席位待核实。')
  await click('记录影响范围')
  await page.getByLabel('报文编号', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('报文编号', { exact: true }).inputValue(), '')
  assert.equal(await page.getByLabel('节点主机名').inputValue(), '')
  await checkPublic()
  await nav('服务器终端')
  await host('acars-01')
  await page.locator('#cx-pwd').fill('incorrect')
  await click('登录服务器')
  await page.getByRole('alert').filter({ hasText: '演练账号或密码错误' }).waitFor()
  await logIn()
  const logs = await run('journalctl -u acars-gw --since 14:15 --until 14:25 | grep ' + flight)
  const ref = logs
    .split('\n')
    .find((line) => line.includes('ERROR'))
    ?.match(/AC-\d{5}/)?.[0]
  assert.ok(ref)
  assert.match(await run('systemctl restart acars-gw'), /只读/)
  assert.ok(logs.includes(ref) && logs.includes('DECODE_FAILED'), logs)
  await nav('数据库查询')
  await logIn()
  const state =
    "SELECT m.id, f.flight_no, f.air_state, f.ground_state, m.status FROM flights f JOIN messages m ON f.flight_no=m.flight_no WHERE m.id='" +
    ref +
    "'"
  const held = [[ref, flight, 'OFF', 'OUT', 'HELD']]
  assert.deepEqual(await query(state), held)
  await ticket()
  await page.getByLabel('报文编号', { exact: true }).fill(ref)
  await page.getByLabel('节点主机名').fill('air-01')
  await page.getByLabel('变更与回退方案').fill('保留现有配置快照，调整后复查，如不通过则恢复原配置。')
  await click('登记变更')
  await page.locator('.case-error').filter({ hasText: '证据未匹配' }).waitFor()
  await page.getByLabel('节点主机名').fill('acars-01')
  await click('登记变更')
  await page.getByLabel('处置记录', { exact: true }).waitFor()
  assert.equal(await button(page, '提交并关闭工单').isDisabled(), true)
  console.log('Ticket, per-host login, gateway diagnosis and SQLite mismatch verified')

  await nav('服务器终端')
  await host('acars-01')
  assert.match(await run('systemctl restart acars-gw'), /自检告警/)
  await nav('数据库查询')
  assert.deepEqual(await query(state), held)
  await nav('服务器终端')
  assert.match(await run('opsctl set schema v2'), /暂存/)
  assert.match(await run('opsctl check'), /校验通过/)
  assert.match(await run('systemctl restart acars-gw'), /自检通过/)
  await nav('数据库查询')
  assert.deepEqual(await query(state), held)
  await nav('服务器终端')
  await host('mq-01')
  await logIn()
  assert.ok((await run('mqctl list')).includes(ref))
  assert.match(await run('mqctl replay ' + ref), /重新入队/)
  await ticket()
  await page.locator('.f-pair button').filter({ hasText: '地面记录' }).filter({ hasText: '已起飞' }).waitFor()
  await nav('数据库查询')
  assert.deepEqual(await query(state), [[ref, flight, 'OFF', 'OFF', 'DELIVERED']])
  await ticket()
  await click('验证恢复')
  await page.getByRole('status').filter({ hasText: '尚未满足' }).waitFor()
  console.log(
    'Restart alone did not fix data. Manual configuration, validation and replay restored the OFF report',
  )

  const efb = await context.newPage()
  await efb.goto(url + '#efb')
  assert.equal(await efb.getByLabel('选择机载航班').inputValue(), flight)
  await page.bringToFront()
  await click(/地面记录/)
  const up = '运控上行检查，请机组确认'
  const down = '机组已收到，确认下行正常'
  await page.getByLabel('地面上行报文').fill(up)
  await click('发送上行报文')
  await page.locator('.occ-line').filter({ hasText: up }).waitFor()
  await efb.bringToFront()
  await efb.locator('.efb-uplink').filter({ hasText: up }).filter({ hasText: '已接收' }).waitFor()
  await efb.getByLabel('机组报文', { exact: true }).fill(down)
  await click('发送报文', efb)
  await efb.locator('.efb-msg').filter({ hasText: down }).filter({ hasText: '已送达' }).waitFor()
  await page.bringToFront()
  await click('下行', page.locator('.occ-history'))
  await page.locator('.occ-line').filter({ hasText: down }).filter({ hasText: '已送达' }).waitFor()
  await click('关闭航班详情')
  await ticket()
  await click('验证恢复')
  await page.locator('.assignment .meta').filter({ hasText: '已验证' }).waitFor()
  const notes = '网关解析版本不一致，已修正并重投 ' + ref + '。机地状态一致，新报文双向收发正常。'
  await page.getByLabel('处置记录', { exact: true }).fill(notes)
  await click('提交并关闭工单')
  await page.locator('.closed-notes').waitFor()
  await page.reload()
  await page.locator('.assignment .meta').filter({ hasText: '已关闭' }).waitFor()
  assert.equal(await page.locator('.desk-form .closed-notes').innerText(), notes.replace(ref, '[编号已隐去]'))
  assert.deepEqual(errors, [])
  console.log('Two-tab OCC / EFB delivery, manual closure and reload persistence passed')

  // Switch the running lab from the OCC tab. The already-open EFB must follow the new session.
  await click('切换演练')
  const chooser = page.getByRole('dialog', { name: '选择演练' })
  await click(/正常运行/, chooser)
  await click('开始新演练', chooser)
  await page.locator('.bar h1').filter({ hasText: '值班总览' }).waitFor()
  await efb.bringToFront()
  await efb.locator('.bar h1').filter({ hasText: '值班总览' }).waitFor()
  await click('机载 EFB', efb.locator('.rail nav'))
  await efb
    .locator('.efb-docmeta')
    .filter({ hasText: flight + ' / OFP V1' })
    .waitFor()
  await page.bringToFront()
  await nav('地面运控')
  const flightRow = page.locator('tbody tr').filter({ hasText: flight })
  await click('下发资料', flightRow)
  const plan = '航段资料第二版 · ' + flight + ' · 请核对后回执'
  await page.getByLabel('飞行资料内容').fill(plan)
  await click('下发 OFP V2')
  const versionTwo = page.locator('.occ-ofp').filter({ hasText: 'V2' })
  await versionTwo.filter({ hasText: '已送达机上' }).filter({ hasText: '待签收回执' }).waitFor()
  await efb.bringToFront()
  await efb
    .locator('.efb-docmeta')
    .filter({ hasText: flight + ' / OFP V2' })
    .waitFor()
  assert.equal(await efb.locator('.efb-content').innerText(), plan)
  assert.doesNotMatch(await efb.locator('body').innerHTML(), /AC-\d{5}/)
  await click('签收并发送回执', efb)
  await efb.locator('.efb-doc-actions').filter({ hasText: '回执已送达' }).waitFor()
  await page.bringToFront()
  await versionTwo.filter({ hasText: '机组已签收' }).waitFor()
  await click('下行', page.locator('.occ-history'))
  await page.locator('.occ-line').filter({ hasText: '机组已签收飞行资料 V2' }).waitFor()
  await click('关闭航班详情')
  await flightRow.filter({ hasText: 'V2 已签收' }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Normal operation: OFP V2 delivered to EFB, signed, and matched to its receipt at OCC')
} catch (error) {
  if (page) console.error(errors, (await page.locator('body').innerText()).slice(-1700))
  throw error
} finally {
  await browser?.close()
  if (server?.listening) {
    const closed = once(server, 'close')
    server.close()
    await closed
  }
  await rm(temp, { recursive: true, force: true })
}
