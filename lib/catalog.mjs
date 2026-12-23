// The topology is a training network. Addresses are TEST-NET and are never contacted.
export const hosts = [
  ['air-01', 'efb-sync', '机载终端', 'EFB 同步代理', 'cache_limit', '1024', 'MiB · 缓存配额 512–2048'],
  ['link-01', 'radio-link', '空地链路', '空地路由模拟器', 'channel', 'primary', '可选 primary / backup'],
  ['acars-01', 'acars-gw', '报文网关', 'ACARS 编解码', 'schema', 'v2', '可选 v1 / v2'],
  ['mq-01', 'mq-broker', '消息队列', '双向队列与重投', 'consumer', 'running', '可选 paused / running'],
  ['occ-01', 'occ-sync', '运控服务', '航班动态同步', 'topic', 'aoc.events', '可选 aoc.events / aoc.legacy'],
  ['db-01', 'flight-db', '业务数据库', '航班数据写入代理', 'pool_limit', '16', '连接数 · 1–32'],
].map(([name, service, label, role, key, expected, desc], i) => ({
  name,
  ip: '192.0.2.' + (11 + i),
  service,
  label,
  role,
  key,
  expected,
  desc,
}))
export const hostByName = (name) => hosts.find((h) => h.name === name)
export const paths = { DOWN: hosts.map((h) => h.name), UP: hosts.map((h) => h.name).reverse() }
export const target = '3U8633'
export const phases = ['PLAN', 'OUT', 'OFF', 'ON', 'IN']
export const stamp = (t) =>
  [Math.floor(t / 3600) % 24, Math.floor(t / 60) % 60, Math.floor(t) % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
export const scenes = [
  {
    id: 's1',
    title: '起飞动态未更新',
    level: '入门',
    description: '签派席反馈，机组称约 14:20 已经起飞，值班画面仍显示已推出。请核实动态和影响范围。',
    faults: { 'acars-01': 'v1' },
    type: 'OFF',
  },
  {
    id: 's2',
    title: '飞行资料版本不一致',
    level: '入门',
    description: '签派席反馈，约 14:22 已下发修订资料，机组来电表示仍看到旧版。请核对双方记录。',
    faults: { 'air-01': 'full' },
    type: 'OFP',
  },
  {
    id: 's3',
    title: '机组联络未获回应',
    level: '进阶',
    description: '签派席反馈，14:23 前后多次联系机组没有回音。机组通过其他渠道反映也在等待地面回复。',
    faults: { 'link-01': 'backup' },
    type: 'BOTH',
  },
  {
    id: 's4',
    title: '值班席未收到机组联络',
    level: '进阶',
    description: '机组反馈，14:22 前后连续发送两次联络信息，签派收件箱中均未找到。请协助核实。',
    faults: { 'mq-01': 'paused' },
    type: 'TEXT',
  },
  {
    id: 's5',
    title: '航班动态与现场反馈不符',
    level: '进阶',
    description: '运行监控席反馈，约 14:20 收到离地通知，监控画面仍未更新。请核查实际影响。',
    faults: { 'occ-01': 'aoc.legacy' },
    type: 'OFF',
  },
  {
    id: 's6',
    title: '航迹长时间未刷新',
    level: '进阶',
    description: '运行监控席反馈，14:27 前后核对航迹时，发现飞机位置仍停留在先前的报告点。',
    faults: { 'db-01': '2' },
    type: 'POS',
  },
  {
    id: 's7',
    title: '动态与资料记录不符',
    level: '挑战',
    description: '签派席反馈，约 14:20 收到起飞通知，画面状态没有变化。稍后机组又来电询问新版飞行资料。',
    faults: { 'acars-01': 'v1', 'air-01': 'full' },
    type: 'MIX',
  },
  {
    id: 'blind',
    title: '随机值班',
    level: '随机',
    description: '随机接收一张业务报障，按值班流程调查影响并完成处置。',
  },
  {
    id: 'free',
    title: '正常运行',
    level: '自由',
    description: '双端自由练习。可自行停启模拟服务，观察业务变化。',
    faults: {},
    type: 'NONE',
  },
]
export function validSetting(host, v) {
  switch (host.key) {
    case 'schema':
      return ['v1', 'v2'].includes(v)
    case 'channel':
      return ['primary', 'backup'].includes(v)
    case 'topic':
      return ['aoc.events', 'aoc.legacy'].includes(v)
    case 'consumer':
      return ['paused', 'running'].includes(v)
    case 'cache_limit':
      return /^\d+$/.test(v) && Number(v) >= 512 && Number(v) <= 2048
    case 'pool_limit':
      return /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 32
  }
  return false
}
export function problem(s, dir) {
  if (s.state === 'stopped') return 'E_SERVICE service inactive'
  if (s.service === 'efb-sync' && dir === 'UP' && s.state === 'degraded')
    return 'ENOSPC write failed /data/efb · FS 99% · expired cache 804 MiB · cachectl usage'
  if (s.service === 'radio-link' && s.active !== 'primary')
    return 'NO_CARRIER channel=' + s.active + ' unavailable · primary reachable · fallback disabled'
  if (s.service === 'acars-gw' && dir === 'DOWN' && s.active !== 'v2')
    return 'DECODE_FAILED unexpected header · frame=v2 decoder=' + s.active + ' · flight profile B-2542'
  if (s.service === 'mq-broker' && s.active !== 'running')
    return 'CONSUMER_PAUSED consumer=' + s.active + ' · requested state=running'
  if (s.service === 'occ-sync' && dir === 'DOWN' && s.active !== 'aoc.events')
    return 'TOPIC_MISMATCH received=aoc.events subscribed=' + s.active
  if (s.service === 'flight-db' && dir === 'DOWN' && Number(s.active) < 8)
    return 'POOL_TIMEOUT writer pool_limit=' + s.active + ' exhausted · minimum 8 · approved 16'
  return ''
}
