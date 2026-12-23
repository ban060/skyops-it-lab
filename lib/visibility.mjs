import { hosts, scenes } from './catalog.mjs'

// The unauthenticated workstations get business events only. Never send the
// transport row or an incident-to-host mapping and then hide it with CSS.
export const directory = hosts.map(({ name, ip, label, role, service }) => ({ name, ip, label, role, service }))
export const redact = (s = '') => s.replace(/AC-\d+/gi, '[编号已隐去]')
export function businessMessages(e) {
  const rows = e.all(
    `SELECT k.handle AS id, m.flight_no AS flight, m.direction AS dir, m.kind, m.body AS text,
 m.version, COALESCE(r.handle,'') AS ref, m.created_at AS created,
 CASE WHEN m.status='DELIVERED' THEN m.updated_at ELSE m.created_at END AS updated,
 CASE WHEN m.status='DELIVERED' THEN 'DELIVERED' ELSE 'QUEUED' END AS status
 FROM messages m JOIN ui_keys k ON k.message_id=m.id LEFT JOIN ui_keys r ON r.message_id=m.ref
 WHERE m.created_at>=? OR m.updated_at>=? OR m.source IN ('user','seed')
 OR m.kind IN ('OFP','ACK','OUT','OFF','ON','IN') OR m.status!='DELIVERED'
 ORDER BY m.created_at DESC,m.seq DESC`,
    e.now - 7200,
    e.now - 7200,
  )
  return rows.map((m) => ({ ...m, text: m.kind === 'ACK' ? '机组已签收飞行资料 V' + m.version : redact(m.text) }))
}
export function auditView(rows) {
  return rows.map(({ time, ts, host, action, detail }) => ({
    time: time ?? ts,
    host,
    action,
    detail:
      action === '开始演练'
        ? '值班席已交接'
        : action === '提交报文'
          ? detail.replace(/^AC-\d+ · /i, '')
          : redact(detail),
  }))
}
export function historyView(e) {
  return e.all('SELECT * FROM archives ORDER BY id DESC').map((r) => ({
    id: r.id,
    finished: r.finished,
    records: JSON.parse(r.records).map((t) => ({
      title: scenes.find((s) => s.id === r.scene)?.title || '已归档值班',
      status: t.status,
      notes: redact(t.notes),
    })),
    steps: auditView(JSON.parse(r.steps)),
  }))
}
