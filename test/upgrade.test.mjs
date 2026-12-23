import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Engine } from '../lib/engine.mjs'

test('V2 upgrade preserves the active round, resolves legacy references privately and is idempotent', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'skyops-migration-')),
    path = join(dir, 'old.db')
  t.after(() => rm(dir, { recursive: true, force: true }))
  const v2 = new Engine(path)
  const session = v2.session
  const item = v2.get("SELECT * FROM queue WHERE state='HELD'")
  const oldNotes = '已接报，继续值班。'
  v2.run(
    "UPDATE work_orders SET status='working',notes=?,ref=?,title='原始标题',description='旧版提示'",
    oldNotes,
    item.message_id,
  )
  v2.run("UPDATE messages SET source='seed' WHERE id=?", item.message_id)
  v2.db.exec('DROP TRIGGER ui_key_created; DROP TABLE ui_keys; DROP TABLE investigation; DROP TABLE evidence;')
  v2.db.close()
  let count
  for (let n = 0; n < 2; n++) {
    const lab = new Engine(path)
    try {
      const state = lab.snapshot(),
        tkt = state.tickets[0]
      assert.equal(state.session, session)
      assert.equal(tkt.status, 'working')
      assert.equal(tkt.notes, oldNotes)
      assert.notEqual(tkt.description, '旧版提示')
      assert.doesNotMatch(JSON.stringify(state), /AC-\d{5}/)
      assert.deepEqual(lab.get("SELECT * FROM queue WHERE state='HELD'"), item)
      assert.equal(lab.get('SELECT message_id FROM evidence').message_id, item.message_id)
      assert.equal(lab.get('SELECT ref FROM work_orders').ref, '')
      if (n) assert.equal(state.messages.length, count)
      count = state.messages.length
      assert.equal(
        lab.get(
          "SELECT count(*) n FROM messages WHERE kind='OFF' AND status='DELIVERED' AND created_at BETWEEN 51300 AND 52199",
        ).n,
        3,
      )
    } finally {
      lab.db.close()
    }
  }
})
