import { createServer } from 'node:http'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { Engine, ensure, BadRequest } from './lib/engine.mjs'
import { hostByName } from './lib/catalog.mjs'
import { historyView } from './lib/visibility.mjs'
import { query } from './lib/query.mjs'
import { command } from './lib/shell.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}
function reply(req, res, body, code = 200, type = 'application/json; charset=utf-8') {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))
  const compress =
    data.length > 2048 &&
    /\bgzip\b/.test(req.headers['accept-encoding'] || '') &&
    !type.startsWith('image/') &&
    !type.startsWith('font/')
  const output = compress ? gzipSync(data, { level: 2 }) : data
  res.writeHead(code, {
    'Content-Type': type,
    'Content-Length': output.length,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'same-origin',
    ...(compress ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
  })
  res.end(output)
}
async function body(req) {
  ensure(req.headers['content-type']?.includes('application/json'), '只接受 JSON 请求', 415)
  ensure(req.headers['sec-fetch-site'] !== 'cross-site', '拒绝跨站请求', 403)
  const data = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    ensure(size <= 24000, '请求过大', 413)
    data.push(chunk)
  }
  try {
    const ob = JSON.parse(Buffer.concat(data))
    if (ob && typeof ob === 'object' && !Array.isArray(ob)) return ob
  } catch {}
  throw new BadRequest('请求格式异常')
}
export function createApp({
  filename = process.env.SKYOPS_DB || resolve(root, 'data/ops.sqlite'),
  tickMs = 420,
} = {}) {
  mkdirSync(dirname(filename), { recursive: true })
  const e = new Engine(filename)
  const keys = new Map()
  let lastAccess = 0,
    lastSec = Date.now()
  const timer = setInterval(() => {
    const now = Date.now()
    const advance = now - lastAccess < 5000 && now - lastSec >= 1000
    if (advance) lastSec = now - lastSec > 2000 ? now : lastSec + 1000
    try {
      e.tick(advance)
    } catch (err) {
      console.error('Worker failure', err)
    }
  }, tickMs)
  timer.unref()
  async function api(req, res, path) {
    const ok = (o) => reply(req, res, o)
    lastAccess = Date.now()
    if (req.method === 'GET' && path === 'state') return ok(e.snapshot())
    if (req.method === 'GET' && path === 'archives') return ok(historyView(e))
    ensure(req.method === 'POST', '请求方法不支持', 405)
    const b = await body(req)
    ensure(b.session === e.session, '演练已切换，请等待数据刷新后重试', 409)
    if (path === 'start') {
      e.start(b.scene)
      keys.clear()
      return ok({ session: e.session })
    }
    if (path === 'ticket') return ok(e.transaction(() => e.ticket(b.action, b.notes, b)))
    if (path === 'send')
      return ok(
        e.transaction(() => {
          let ref = ''
          if (b.kind === 'ACK') {
            ensure(typeof b.ref === 'string', '请重新选择需要签收的资料')
            ref = e.get('SELECT message_id FROM ui_keys WHERE handle=?', b.ref)?.message_id
            ensure(ref, '请重新选择需要签收的资料')
          }
          const internal = e.send({ ...b, ref })
          return { id: e.get('SELECT handle FROM ui_keys WHERE message_id=?', internal).handle }
        }),
      )
    if (path === 'login') {
      ensure(hostByName(b.host) && b.user === 'ops' && b.password === 'SkyOps42', '演练账号或密码错误', 401)
      const token = randomBytes(32).toString('hex')
      if (keys.size >= 120) keys.delete(keys.keys().next().value)
      keys.set(token, { host: b.host, expires: Date.now() + 3_600_000 })
      e.transaction(() => e.audit(b.host, '主机登录', 'ops · 训练会话'))
      return ok({ token })
    }
    const token = req.headers.authorization?.replace(/^Bearer /, '')
    const auth = keys.get(token)
    ensure(auth && auth.expires > Date.now(), '主机会话已失效，请重新登录', 401)
    const name = auth.host
    auth.expires = Date.now() + 3_600_000
    if (path === 'logout') {
      keys.delete(token)
      e.transaction(() => e.audit(name, '退出登录', 'ops'))
      return ok({ ok: true })
    }
    const cmd = path === 'exec' && typeof b.command === 'string' ? b.command.trim() : ''
    if (
      path === 'sql' ||
      (path === 'exec' &&
        /^(?:select\b|with\b|\.tables|\.schema|desc\b|describe\b|show tables|pragma\b)/i.test(cmd))
    ) {
      ensure(name === 'db-01', '请在 db-01 上使用只读 SQL', 403)
      const stmt = path === 'sql' ? b.statement : cmd
      let result
      try {
        result = await query(e.filename, stmt, true)
      } catch (err) {
        throw new BadRequest(err.message)
      }
      ensure(e.session === b.session && keys.has(token), '登录已失效', 401)
      e.transaction(() => e.recordSQL(stmt, result))
      delete result.referenceColumns
      if (path === 'sql') return ok(result)
      return ok({
        output:
          [result.columns, ...result.rows]
            .map((r) => r.map((c) => (c === null ? 'NULL' : String(c))).join(' | '))
            .join('\n') +
          '\n(' +
          result.rows.length +
          ' rows' +
          (result.truncated ? '，已截断' : '') +
          ')',
      })
    }
    if (path === 'exec') {
      ensure(cmd.length > 0 && cmd.length <= 1024 && !/[\n\r\0]/.test(cmd), '每次输入一条命令，长度不超过 1024')
      return ok({ output: e.transaction(() => command(e, name, cmd)) })
    }
    throw new BadRequest('未知操作', 404)
  }
  const server = createServer(async (req, res) => {
    try {
      const path = (req.url || '').split('?')[0]
      if (path.startsWith('/api/')) return await api(req, res, path.slice(5))
      const p = path === '/' ? '/index.html' : path
      ensure(
        (req.method === 'GET' || req.method === 'HEAD') &&
          (/^\/assets\/[a-zA-Z0-9_.-]+$/.test(p) || p === '/index.html') &&
          mime[extname(p)],
        '未找到资源',
        404,
      )
      const file = resolve(root, 'dist' + p)
      let buf
      try {
        buf = readFileSync(file)
      } catch {
        throw new BadRequest('未找到构建资源，请先 npm run build', 404)
      }
      reply(req, res, buf, 200, mime[extname(p)])
    } catch (error) {
      if (!(error instanceof BadRequest)) console.error(error)
      if (!res.headersSent)
        reply(
          req,
          res,
          { error: error instanceof BadRequest ? error.message : '服务内部错误' },
          error.status || 500,
        )
    }
  })
  server.on('close', () => {
    clearInterval(timer)
    e.db.close()
  })
  return server
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000)
  const host = process.argv.includes('--cloud') ? '0.0.0.0' : '127.0.0.1'
  createApp().listen(port, host, () => console.log('SkyOps Lab · http://127.0.0.1:' + port))
}
