import { createContext, useContext } from 'react'
export type Page = 'home' | 'ground' | 'efb' | 'trace' | 'terminal' | 'database' | 'tickets' | 'history' | 'guide'
export type FlightState = 'PLAN' | 'OUT' | 'OFF' | 'ON' | 'IN'
export const phases: Record<FlightState, string> = {
  PLAN: '计划',
  OUT: '已推出',
  OFF: '已起飞',
  ON: '已落地',
  IN: '已入位',
}
export const sequence: FlightState[] = ['PLAN', 'OUT', 'OFF', 'ON', 'IN']
export interface Airport {
  code: string
  name: string
  city: string
  lon: number
  lat: number
}
export interface Flight {
  id: string
  tail: string
  type: string
  from: Airport
  to: Airport
  pax: number
  std: number
  sta: number
  etd: number
  eta: number // seconds since local midnight
  air: FlightState
  ground: FlightState
  airTime: number
  groundTime: number
  airVer: number
  groundVer: number
  signedVer: number
  ackVer: number // received, dispatched, local signed & confirmed by ground
  progress: number
  lon: number
  lat: number // last reported ground position; 0..1 progress
  bend: number
  device: string
  appVersion: string
  online: boolean
}
export type Kind = 'OUT' | 'OFF' | 'ON' | 'IN' | 'POS' | 'TEXT' | 'OFP' | 'ACK'
export type Direction = 'UP' | 'DOWN' // UP ground -> plane; DOWN plane -> ground
export type Message = {
  id: string
  flight: string
  dir: Direction
  kind: Kind
  text: string
  version: number
  ref: string
  created: number
  updated: number
  status: 'QUEUED' | 'DELIVERED'
}
export type Host = {
  name: string
  ip: string
  service: string
  label: string
  role: string
}
export type Ticket = {
  id: string
  flight: string
  title: string
  description: string
  severity: string
  time: number
  status: 'open' | 'working' | 'verified' | 'closed'
  scope: string
  authorized: boolean
  notes: string
  closed: number | null
  checks: { label: string; done: boolean }[]
}
export type Scene = { id: string; title: string; description: string; level: string }
export type Snapshot = {
  now: number
  session: string
  rev: number
  flights: Flight[]
  messages: Message[]
  hosts: Host[]
  tickets: Ticket[]
  scenes: Scene[]
  scene: string
  audit: { time: number; host: string; action: string; detail: string }[]
}
export type SendInput = { flight: string; dir: Direction; kind: Kind; text?: string; ref?: string }
export interface Lab {
  s: Snapshot
  flight: Flight
  selected: string
  select: (id: string) => void
  go: (page: Page, flightId?: string, focus?: string) => void
  focus: string
  notify: (message: string) => void
  send: (input: SendInput) => Promise<boolean> // handles notifications
  start: () => void // open new scenario dialog
}
export const LabContext = createContext<Lab>(null!)
export const useLab = () => useContext(LabContext)
export function clock(t: number, seconds = false) {
  return [Math.floor(t / 3600) % 24, Math.floor(t / 60) % 60, ...(seconds ? [Math.floor(t) % 60] : [])]
    .map((n) => ('0' + n).slice(-2))
    .join(':')
}
export const msgStatus = { DELIVERED: '已送达', QUEUED: '等待确认' }
export const msgKind: Record<Kind, string> = {
  OUT: '推出',
  OFF: '起飞',
  ON: '落地',
  IN: '入位',
  POS: '位置报告',
  TEXT: '自由报文',
  OFP: '飞行资料',
  ACK: '签收回执',
}
