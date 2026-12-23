import { constants as sqlite, DatabaseSync } from 'node:sqlite'

const tables = new Set([
  'flights',
  'messages',
  'receipts',
  'event_log',
  'services',
  'devices',
  'queue',
  'work_orders',
  'flight_events',
])
const functions = new Set(
  (
    'abs avg count group_concat max min sum total round ceil floor sqrt ' +
    'coalesce concat concat_ws ifnull iif nullif instr length lower upper ' +
    'ltrim rtrim trim substr substring replace typeOf unicode like glob ' +
    'date datetime time strftime julianday unixepoch timediff current_date current_time current_timestamp ' +
    'row_number rank dense_rank lag lead first_value last_value ' +
    'json_extract json_type json_valid json_array_length -> ->>'
  )
    .toLowerCase()
    .split(' '),
)

function authorize(action, object, detail, schema) {
  switch (action) {
    case sqlite.SQLITE_SELECT:
    case sqlite.SQLITE_RECURSIVE:
      return sqlite.SQLITE_OK
    case sqlite.SQLITE_READ:
      // COUNT(*) may report a null database name. The table is still mandatory.
      if ((!schema || schema === 'main') && tables.has(object?.toLowerCase())) return sqlite.SQLITE_OK
      break
    case sqlite.SQLITE_FUNCTION:
      if (functions.has(detail?.toLowerCase())) return sqlite.SQLITE_OK
      break
  }
  return sqlite.SQLITE_DENY
}

function result(stmt, ...parameters) {
  stmt.setReturnArrays(true)
  stmt.setReadBigInts(true)
  const columns = stmt.columns().map((c) => c.name)
  if (columns.length > 48) throw new Error('返回列过多，请指定所需字段')
  const rows = []
  let truncated = false
  let remaining = 192 * 1024
  for (const row of stmt.iterate(...parameters)) {
    if (rows.length === 150) {
      truncated = true
      break
    }
    const values = row.map((value) => {
      if (typeof value === 'bigint') return Number.isSafeInteger(Number(value)) ? Number(value) : String(value)
      if (value instanceof Uint8Array) return '[二进制 ' + value.length + ' 字节]'
      if (typeof value === 'string' && value.length > 2048) {
        truncated = true
        return value.slice(0, 2048) + '…'
      }
      if (typeof value === 'number' && !Number.isFinite(value)) return String(value)
      return value
    })
    remaining -= Buffer.byteLength(JSON.stringify(values))
    if (remaining < 0) {
      truncated = true
      break
    }
    rows.push(values)
  }
  return { columns, rows, truncated }
}

function requireTable(name) {
  const table = name.toLowerCase()
  if (!tables.has(table)) throw new Error('无权查看此表，请执行 .tables 查看可用业务表')
  return table
}

function run(db, input, trackColumns) {
  const sql = input.trim()
  // These fixed introspection commands never execute user SQL. Do not grant
  // SELECT permissions on sqlite_schema or generic PRAGMA to the query path.
  const list = /^(?:\.tables|show\s+tables)\s*;?$/i.test(sql)
  const schema = /^\.schema(?:\s+(\w+))?\s*;?$/i.exec(sql)
  if (list || schema) {
    const names = schema?.[1] ? [requireTable(schema[1])] : [...tables]
    const fields = list ? 'name' : 'name,sql'
    const stmt = db.prepare(
      'SELECT ' +
        fields +
        " FROM sqlite_schema WHERE type IN ('table','view') AND name IN (" +
        names.map(() => '?').join(',') +
        ') ORDER BY name',
    )
    return result(stmt, ...names)
  }
  const desc = /^(?:desc|describe)\s+(`?)(\w+)\1\s*;?$/i.exec(sql)
  const info = /^pragma\s+table_info\s*\(\s*(["'`]?)(\w+)\1\s*\)\s*;?$/i.exec(sql)
  if (desc || info) {
    const table = requireTable((desc || info)[2])
    return result(db.prepare('PRAGMA table_info("' + table + '")'))
  }
  if (!/^(?:select|with)\b/i.test(sql)) {
    throw new Error('只读会话仅支持 SELECT、WITH、.tables、.schema、DESC 和 PRAGMA table_info')
  }
  db.setAuthorizer(authorize)
  const stmt = db.prepare(sql)
  // SQLite stops at the first parsed statement. Allow literal semicolons in
  // text, but reject a second statement before stepping the cursor.
  if (sql.slice(stmt.sourceSQL.length).trim()) throw new Error('请一次执行一条 SQL')
  const data = result(stmt)
  // A typed literal or an aggregate isn't evidence of having read the source record.
  if (trackColumns)
    data.referenceColumns = stmt
      .columns()
      .flatMap(({ table, column }, index) =>
        (table === 'messages' && column === 'id') ||
        (['queue', 'event_log', 'flight_events', 'receipts'].includes(table) && column === 'message_id')
          ? [index]
          : [],
      )
  return data
}

function execute({ path, sql, trackColumns }) {
  const db = new DatabaseSync(path, {
    readOnly: true,
    allowExtension: false,
    enableDoubleQuotedStringLiterals: false,
    timeout: 400,
  })
  try {
    db.enableDefensive(true)
    db.exec(
      'PRAGMA hard_heap_limit=16777216; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-1024; PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;',
    )
    return run(db, sql, trackColumns)
  } finally {
    db.close()
  }
}

function friendly(e) {
  const m = e.message
  if (/not authorized|prohibited|authorization denied/i.test(m))
    return '只读权限不足，表、操作或函数不在演练允许范围内'
  if (/out of memory|too large|too many|too complex/i.test(m)) return '查询超出资源限制，请简化 SQL'
  if (/locked|busy/i.test(m)) return '数据库正忙，请稍后重试'
  if (/unable to open|readonly database/i.test(m)) return '数据库暂时不可用，请检查演练环境'
  if (e.code === 'ERR_SQLITE_ERROR') return 'SQL 查询失败 · ' + m.slice(0, 240)
  return /^[\u4e00-\u9fff]/.test(m) ? m : '查询失败，请检查语句和字段'
}

process.once('message', (input) => {
  let response
  try {
    response = { result: execute(input) }
  } catch (error) {
    response = { error: friendly(error) }
  }
  process.send(response, () => process.disconnect())
})
