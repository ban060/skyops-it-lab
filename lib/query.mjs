import { fork } from 'node:child_process'
import { resolve } from 'node:path'

const worker = new URL('./sql-worker.mjs', import.meta.url)
const maxQueries = 4
let active = 0

// Only the server supplies the SQLite filename. No shell, SQL or credentials in argv.
export async function query(path, sql, trackColumns = false) {
  if (typeof path !== 'string' || !path.trim() || /^(?:file:|:memory:)/i.test(path) || path.includes('\0')) {
    throw new Error('数据库必须使用服务端指定的本地文件')
  }
  if (typeof sql !== 'string' || !sql.trim()) throw new Error('请输入查询语句')
  if (sql.length > 4096 || sql.includes('\0')) throw new Error('单条查询最多 4096 个字符，不能含空字符')
  if (active >= maxQueries) throw new Error('查询席位繁忙，请稍后重试')
  active++
  try {
    return await new Promise((ok, fail) => {
      // Isolating each query allows us to terminate a native SQLite query even
      // while the JS event loop in its process is blocked by a large join.
      const child = fork(worker, [], {
        env: {},
        execArgv: ['--max-old-space-size=48', '--no-addons', '--no-warnings'],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      })
      let settled = false
      const timer = setTimeout(() => finish({ error: '查询超时，请缩小时间范围或减少联表数量' }), 2000)
      function finish({ error, result }) {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
        if (result) ok(result)
        else fail(new Error(error || '查询未完成，请简化 SQL 后重试'))
      }
      child.once('error', () => finish({ error: '查询进程暂不可用，请稍后重试' }))
      child.once('exit', () => finish({}))
      child.once('message', finish)
      child.send({ path: resolve(path), sql, trackColumns }, (err) => {
        if (err) finish({ error: '无法启动查询，请稍后重试' })
      })
    })
  } finally {
    active--
  }
}
