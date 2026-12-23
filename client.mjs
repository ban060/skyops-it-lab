import { createInterface } from 'node:readline'
import { request } from 'node:http'
import { Writable } from 'node:stream'
import { stripVTControlCharacters } from 'node:util'
import { stdin, stdout } from 'node:process'
import { hosts, hostByName } from './lib/catalog.mjs'

const port = Number(process.env.PORT || 3000)
const host = process.argv[2]
const clean = (s) => stripVTControlCharacters(String(s)).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
let session, token

// Fixed loopback endpoint, no environment proxy, remote URL, redirect or local process execution.
function api(path, data) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port,
        agent: false,
        path: '/api/' + path,
        method: data ? 'POST' : 'GET',
        signal: AbortSignal.timeout(6000),
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          body += chunk
        })
        res.on('error', () => reject(new Error('连接中断，请检查本地演练服务器。')))
        res.on('end', () => {
          try {
            const obj = JSON.parse(body)
            if (res.statusCode === 200) resolve(obj)
            else
              reject(
                Object.assign(
                  new Error(res.statusCode === 409 ? '演练已切换，请重新登录。' : obj.error || '请求失败'),
                  { status: res.statusCode },
                ),
              )
          } catch {
            reject(new Error('没有收到演练服务的有效响应，请核对 PORT。'))
          }
        })
      },
    )
    req.on('error', () => reject(new Error('无法连接本地演练服务器，请先运行 node server.mjs 并核对 PORT。')))
    req.end(data ? JSON.stringify({ ...data, session }) : undefined)
  })
}

async function main() {
  if (process.argv.length !== 3 || !hostByName(host)) {
    console.log('用法  node client.mjs <主机名>\n可用的演练主机')
    for (const h of hosts) console.log(h.name.padEnd(12), h.label, h.service)
    if (host) process.exitCode = 1
    return
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须是 1 至 65535 的整数')
  session = (await api('state')).session
  if (!session) throw new Error('没有找到本地演练，请核对 PORT。')
  console.log('云枢运控 · 本地演练终端 · 仅使用演练密码')
  let hidden = true,
    interrupted = false
  const output = new Writable({
    write(chunk, encoding, done) {
      if (hidden) done()
      else stdout.write(chunk, done)
    },
  })
  Object.defineProperty(output, 'columns', { get: () => stdout.columns })
  const rl = createInterface({ input: stdin, output, terminal: !!stdin.isTTY, historySize: 0, prompt: '' })
  const stop = () => {
    interrupted = true
    rl.close()
  }
  rl.on('SIGINT', stop)
  process.on('SIGINT', stop)
  const lines = rl[Symbol.asyncIterator]()
  try {
    stdout.write('ops@' + host + ' 密码（输入不回显） ')
    const password = await lines.next()
    stdout.write('\n')
    if (password.done || interrupted) return
    const login = api('login', { host, user: 'ops', password: password.value })
    password.value = ''
    token = (await login).token
    if (!token) throw new Error('演练登录失败')
    hidden = false
    console.log('已登录 ' + host + '。输入 help 查看命令，exit 或 Ctrl+C 退出。')
    rl.setPrompt('ops@' + host + ':~$ ')
    while (!interrupted) {
      if (stdin.isTTY) rl.prompt()
      const next = await lines.next()
      if (next.done || interrupted) break
      const command = next.value.trim()
      if (!command) continue
      if (['exit', 'logout', 'quit'].includes(command)) break
      try {
        const result = await api('exec', { command })
        console.log(clean(result.output))
      } catch (err) {
        if (![400, 403].includes(err.status)) throw err
        console.error(clean(err.message))
      }
    }
  } finally {
    rl.close()
    if (token) {
      await api('logout', {}).catch(() => {})
      token = undefined
      console.log('\n演练终端已关闭。')
    }
    process.off('SIGINT', stop)
  }
}
main().catch((err) => {
  console.error(clean(err.message))
  process.exitCode = 1
})
