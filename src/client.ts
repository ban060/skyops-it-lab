import type { Snapshot } from './lab'
let session = ''
let revisionListener = () => {}
export function afterAction(callback: () => void) {
  revisionListener = callback
}
export function setSession(id: string) {
  session = id
}
function key(host: string) {
  return 'skyops.login.v3.' + session + '.' + host
}
const mem = new Map<string, string>()
function token(host: string) {
  try {
    return sessionStorage.getItem(key(host)) || ''
  } catch {
    return mem.get(key(host)) || ''
  }
}
function remember(host: string, value: string) {
  try {
    sessionStorage.setItem(key(host), value)
  } catch {
    mem.set(key(host), value)
  }
}
export function connected(host: string) {
  return !!token(host)
}
export async function api(path: string, body?: Record<string, unknown>, host?: string) {
  const response = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(host ? { Authorization: 'Bearer ' + token(host) } : {}) },
    body: body ? JSON.stringify({ ...body, session }) : undefined,
    signal: AbortSignal.timeout(9000),
  })
  const json = await response.json()
  if (!response.ok) {
    if (host && response.status === 401) remember(host, '')
    throw Error(json.error || '接口未响应')
  }
  if (body) revisionListener()
  return json
}
export const loadState = (): Promise<Snapshot> => api('state')
export async function login(host: string, user: string, password: string) {
  const r = await api('login', { host, user, password })
  remember(host, r.token)
}
export async function logout(host: string) {
  try {
    await api('logout', {}, host)
  } finally {
    remember(host, '')
  }
}
export async function execute(host: string, command: string): Promise<string> {
  return (await api('exec', { command }, host)).output
}
export async function sql(
  statement: string,
): Promise<{ columns: string[]; rows: (string | number | null)[][]; truncated: boolean }> {
  return api('sql', { statement }, 'db-01')
}
