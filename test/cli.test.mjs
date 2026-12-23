import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../server.mjs'

test('loopback terminal logs in, queries the same SQLite file and logs out without echoing passwords', async (t) => {
  const scratch = new URL('../.work/', import.meta.url)
  await mkdir(scratch, { recursive: true })
  const tmp = await mkdtemp(new URL('cli-', scratch))
  const server = createApp({ filename: join(tmp, 'cli.sqlite') })
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    await rm(tmp, { force: true, recursive: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = String(server.address().port)
  async function run(host, input = '') {
    const cli = spawn(process.execPath, [fileURLToPath(new URL('../client.mjs', import.meta.url)), host], {
      env: { ...process.env, PORT: port },
      timeout: 10000,
    })
    let text = ''
    for (const stream of [cli.stdout, cli.stderr])
      stream.setEncoding('utf8').on('data', (s) => {
        text += s
      })
    cli.stdin.end(input)
    const [code] = await once(cli, 'close')
    return { code, text }
  }
  const badHost = await run('example.org')
  assert.equal(badHost.code, 1)
  assert.match(badHost.text, /acars-01/)
  const rejected = await run('db-01', 'wrong-password\n')
  assert.equal(rejected.code, 1)
  assert.doesNotMatch(rejected.text, /wrong-password/)
  const ok = await run(
    'db-01',
    "SkyOps42\nhostname\nhelp\nSELECT flight_no,air_state,ground_state FROM flights WHERE flight_no='3U8633';\nexit\n",
  )
  assert.equal(ok.code, 0, ok.text)
  assert.doesNotMatch(ok.text, /SkyOps42/)
  assert.match(ok.text, /journalctl/)
  assert.match(ok.text, /3U8633 \| OFF \| OUT/)
  const state = await (await fetch('http://127.0.0.1:' + port + '/api/state')).json()
  assert.deepEqual(
    state.audit.filter((row) => row.host === 'db-01').map((row) => row.action),
    ['退出登录', 'SQL 查询', '主机登录'],
  )
})
