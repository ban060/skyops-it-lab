import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { query } from '../lib/query.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'ops-sql-test-'))
const file = join(scratch, 'training.sqlite')
const source = new DatabaseSync(file)
const sql = (statement) => query(file, statement)

before(() => {
  source.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE flights (id TEXT PRIMARY KEY, ground TEXT);
    CREATE TABLE messages (id INTEGER PRIMARY KEY, flight TEXT, kind TEXT);
    CREATE TABLE private_table (internal TEXT);
    INSERT INTO private_table VALUES ('do not expose');
    INSERT INTO flights VALUES ('3U8633','OUT'), ('CA1501','OFF');
    INSERT INTO messages VALUES (11,'3U8633','OFF'), (12,'3U8633','POS'), (13,'CA1501','TEXT');
  `)
})
after(() => {
  source.close()
  rmSync(scratch, { recursive: true, force: true })
})

test('WAL queries support real joins, CTEs, grouping, aliases and duplicate columns', async () => {
  const q = await sql(`WITH a AS (SELECT * FROM flights WHERE ground='OUT')
    SELECT a.id AS 航班, count(*) AS 数量, max(m.id) AS 最后报文
    FROM a JOIN messages m ON m.flight=a.id WHERE a.id LIKE '3U%' GROUP BY a.id;`)
  assert.deepEqual(q, { columns: ['航班', '数量', '最后报文'], rows: [['3U8633', 2, 12]], truncated: false })
  assert.deepEqual((await sql("SELECT 1 AS k, 2 AS k, null, 3.5, 'A;B'")).rows, [[1, 2, null, 3.5, 'A;B']])
  source.exec("UPDATE flights SET ground='OFF' WHERE id='3U8633'")
  assert.deepEqual((await sql("select ground from flights where id='3U8633'")).rows, [['OFF']])
  assert.deepEqual((await sql('select count(*) from flights')).rows, [[2]])
})
test('metadata only exposes approved business tables and columns', async () => {
  const tables = await sql('.tables')
  assert.deepEqual(tables.rows, [['flights'], ['messages']])
  assert.deepEqual(await sql('SHOW TABLES;'), tables)
  assert.match((await sql('.schema flights')).rows[0][1], /CREATE TABLE flights/)
  assert.equal((await sql('.schema')).rows.length, 2)
  const info = await sql('desc messages')
  assert.deepEqual(
    info.rows.map((r) => r[1]),
    ['id', 'flight', 'kind'],
  )
  assert.deepEqual(info, await sql("PRAGMA table_info('messages');"))
  assert.deepEqual(info, await sql('describe messages;'))
})
test('limits rows, large fields and long queries', async () => {
  const result = await sql(
    'WITH RECURSIVE x(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM x WHERE i<300) SELECT * FROM x',
  )
  assert.equal(result.rows.length, 150)
  assert.equal(result.truncated, true)
  const text = await sql("SELECT '" + 'x'.repeat(2100) + "' AS txt")
  assert.equal(text.truncated, true)
  assert.ok(text.rows[0][0].length < 2100)
  await assert.rejects(sql('x'.repeat(4097)), /4096/)
  await assert.rejects(sql('select 1\0'), /空字符/)
  await assert.rejects(query(':memory:', 'select 1'), /本地文件/)
})
test('no writes, auxiliary databases, unapproved reads, unsafe functions or multiple statements', async () => {
  for (const task of [
    'delete from flights',
    'WITH attempt as (SELECT 1) DELETE FROM flights',
    'pragma journal_mode',
    "ATTACH DATABASE ':memory:' AS scratch",
    'SELECT * FROM sqlite_schema',
    'SELECT * FROM private_table',
    'SELECT count(*) FROM private_table',
    "SELECT * FROM pragma_table_info('private_table')",
    '.schema private_table',
    'pragma table_info(private_table)',
    'SELECT 1; DELETE FROM flights',
    'SELECT 1; SELECT 2',
    "select load_extension('ignored')",
    'select randomblob(1024)',
  ])
    await assert.rejects(sql(task), undefined, task)
  assert.equal(source.prepare('SELECT count(*) FROM flights').get()['count(*)'], 2)
})
test('bounded subprocess terminates an unbounded native query without blocking subsequent work', async () => {
  await assert.rejects(
    sql('WITH RECURSIVE r(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM r) SELECT max(n) FROM r'),
    /超时|超出资源限制/,
  )
  assert.deepEqual((await sql('select 1')).rows, [[1]])
})
