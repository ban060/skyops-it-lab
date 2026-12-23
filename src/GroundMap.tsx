import { useEffect, useRef, useState } from 'react'
import { Layers, Maximize, Minimize, Plus, Minus, LocateFixed, Check, ChevronDown, Radar } from 'lucide-react'
import base from '../assets/basemap.webp'
import './ground-map.css'

interface Stop {
  code: string
  name: string
  city: string
  lat: number
  lon: number
}
export type Plot = {
  id: string
  from: Stop
  to: Stop
  lat: number
  lon: number
  progress: number
  risk: boolean
}

// Every map marker is an actual ground observation. No clock extrapolation of missing reports.
function track(f: Plot, t: number) {
  const u = Math.max(0.01, Math.min(0.99, f.progress))
  const b = (t * (1 - t)) / (u * (1 - u))
  function value(k: 'lat' | 'lon') {
    const line = (n: number) => f.from[k] + (f.to[k] - f.from[k]) * n
    return line(t) + (f[k] - line(u)) * b
  }
  return { lat: value('lat'), lon: value('lon') }
}
const plane =
  'M0,-12 C1.4,-12 1.9,-9 1.9,-7 L1.9,-3.7 10.8,2 10.8,4.4 1.8,1.6 1.3,8 4.2,10 4.2,11.5 0,10.6 -4.2,11.5 -4.2,10 -1.3,8 -1.8,1.6 -10.8,4.4 -10.8,2 -1.9,-3.7 -1.9,-7 C-1.9,-9 -1.4,-12 0,-12Z'
export function PlaneIcon({
  size = 16,
  color = 'currentColor',
  rotate = 45,
}: {
  size?: number
  color?: string
  rotate?: number
}) {
  return (
    <svg width={size} height={size} viewBox="-13 -13 26 26" aria-hidden="true">
      <path fill={color} d={plane} transform={'rotate(' + rotate + ')'} />
    </svg>
  )
}
const view0 = { lon: 110.7, lat: 31.1, k: 1 }
const layers = {
  routes: '航线轨迹',
  airports: '机场名称',
  labels: '航班号',
  alert: '仅看异常',
}
const labelAt: Record<string, [number, number]> = {
  PEK: [0, -15],
  SHA: [22, 6],
  CAN: [-17, 12],
  KMG: [-18, 12],
  SZX: [18, 10],
  TFU: [-16, -11],
  XIY: [-2, 16],
  WUH: [0, -13],
  CKG: [3, 16],
  HAK: [0, 16],
  SYX: [-18, 3],
  XMN: [23, 5],
  SHE: [19, 0],
  HGH: [22, 7],
  TAO: [21, -4],
  LHW: [-14, 13],
  LXA: [0, 16],
  URC: [20, 9],
}
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(x, max))
export function FlightMap({
  reports,
  detail,
  highlight,
  missingNote,
}: {
  reports: Plot[]
  detail: (id: string) => void
  highlight: string
  missingNote: string
}) {
  const holder = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState([940, 410])
  const [full, setFull] = useState(false),
    [panel, setPanel] = useState(false)
  const [flags, setFlags] = useState({
    routes: true,
    airports: true,
    labels: false,
    alert: false,
  })
  const [view, setView] = useState(view0),
    [hover, setHover] = useState('')
  const drag = useRef<{ x: number; y: number; v: typeof view0; dist: number } | null>(null)
  const [w, h] = size
  useEffect(() => {
    const ro = new ResizeObserver(([en]) => {
      let r = en.contentRect
      setSize([Math.max(100, r.width), Math.max(100, r.height)])
    })
    ro.observe(holder.current!)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.occ-backdrop')) {
        if (panel) setPanel(false)
        else setFull(false)
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [panel])
  const narrow = w < 620
  const k = view.k,
    scaleX = (w / (narrow ? 34 : 42)) * k,
    scaleY = (h / (narrow ? 31 : 29.4)) * k
  const convert = (a: { lon: number; lat: number }) => ({
    x: w / 2 + (a.lon - view.lon) * scaleX,
    y: h / 2 + (view.lat - a.lat) * scaleY,
  })
  const corner = convert({ lon: 65, lat: 58 })
  function update(lon: number, lat: number, k: number) {
    k = clamp(k, 0.72, 4.5)
    setView({
      lon: clamp(lon, 65 + (narrow ? 17 : 21) / k, 155 - (narrow ? 17 : 21) / k),
      lat: clamp(lat, 8 + (narrow ? 15.5 : 14.7) / k, 58 - (narrow ? 15.5 : 14.7) / k),
      k,
    })
  }
  const risk = (f: Plot) => f.risk
  const flights = reports.filter((f) => !flags.alert || f.risk)
  const selected = flights.find((f) => f.id === hover) || flights.find((f) => f.id === highlight)
  const sorted = flights.slice().sort((a, b) => Number(a === selected) - Number(b === selected))
  function path(f: Plot, start = 0, end = 1) {
    const t = (start + end) / 2,
      a = convert(track(f, start)),
      b = convert(track(f, t)),
      c = convert(track(f, end))
    return (
      'M' +
      a.x +
      ' ' +
      a.y +
      'Q' +
      (2 * b.x - (a.x + c.x) / 2) +
      ' ' +
      (2 * b.y - (a.y + c.y) / 2) +
      ' ' +
      c.x +
      ' ' +
      c.y
    )
  }
  const stops = new Map<string, string>()
  const airports: Record<string, Stop> = {}
  for (const f of flights)
    for (const a of [f.from, f.to]) {
      airports[a.code] = a
      if (!stops.has(a.city)) stops.set(a.city, a.code)
    }
  // Keep the active tag inside the viewport and clear of neighboring aircraft.
  function tagOffset(f: Plot, x: number, y: number) {
    const planes = flights.filter((q) => q !== f).map(convert)
    const costs = [
      [20, -20],
      [20, -8],
      [21, 2],
      [-105, -20],
      [-42, -63],
      [-42, 20],
      [18, 13],
      [-103, 4],
    ].map(([dx, dy], rank) => {
      const left = x + dx,
        top = y + dy
      let cost = rank
      if (left < 5 || left + 90 > w || top < 4 || top + 47 > h) cost += 1000
      if (top < 48 && (left < 155 || left + 85 > w - 166)) cost += 100
      if (top + 43 > h - 55 && left < 237) cost += 100
      for (const p of planes) if (Math.abs(p.x - left - 42) < 53 && Math.abs(p.y - top - 21) < 34) cost += 30
      for (const c of stops.values()) {
        const p = convert(airports[c])
        if (Math.abs(p.x - left - 42) < 58 && Math.abs(p.y - top - 21) < 35) cost += 9
      }
      return { dx, dy, cost }
    })
    return costs.sort((a, b) => a.cost - b.cost)[0]
  }
  return (
    <section className={'occ-flight-map' + (full ? ' occ-expanded' : '')} ref={holder} aria-label="航班态势地图">
      <div
        className="occ-geo-board"
        style={{
          backgroundImage: 'url(' + base + ')',
          backgroundPosition: corner.x + 'px ' + corner.y + 'px',
          backgroundSize: 90 * scaleX + 'px ' + 50 * scaleY + 'px',
        }}
        onPointerDown={(e) => {
          setPanel(false)
          drag.current = { x: e.clientX, y: e.clientY, v: view, dist: 0 }
          if (!(e.target as Element).closest('[data-aircraft]')) e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || !e.buttons) return
          const dx = d.x - e.clientX,
            dy = d.y - e.clientY
          d.dist = Math.max(d.dist, Math.abs(dx) + Math.abs(dy))
          if (d.dist >= 4) update(d.v.lon + dx / scaleX, d.v.lat - dy / scaleY, d.v.k)
        }}
        onPointerUp={() => {
          if (drag.current?.dist && drag.current.dist > 3) setTimeout(() => (drag.current = null), 100)
          else drag.current = null
        }}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={(e) => {
          const r = holder.current!.getBoundingClientRect()
          update(
            view.lon + (e.clientX - r.left - w / 2) / scaleX,
            view.lat - (e.clientY - r.top - h / 2) / scaleY,
            k * 1.5,
          )
        }}
      >
        <svg viewBox={'0 0 ' + w + ' ' + h} width="100%" height="100%" className="occ-geo-routes">
          {flags.routes &&
            sorted.map((f) => {
              let focus = f === selected,
                color = risk(f) ? '#ffb443' : focus ? '#52f4ff' : '#49b6ff'
              const t = f.progress
              return (
                <g key={f.id} stroke={color} fill="none">
                  {focus && <path d={path(f)} opacity=".18" strokeWidth="5" />}
                  <path d={path(f, 0, t)} strokeWidth={focus ? 2.4 : 1.6} opacity={focus ? 1 : 0.89} />
                  <path
                    d={path(f, t)}
                    strokeDasharray="5 4"
                    strokeWidth={focus ? 2 : 1.35}
                    opacity={focus ? 1 : 0.8}
                  />
                </g>
              )
            })}
          {[...stops.values()].map((code) => {
            const a = airports[code],
              { x, y } = convert(a),
              [dx, dy] = labelAt[code] || [0, 16]
            if (
              x < 7 ||
              y < 9 ||
              y > h - 10 ||
              x > w - 10 ||
              (x < 160 && y < 54) ||
              (x > w - 175 && y < 54) ||
              (x < 220 && y > h - 52)
            )
              return null
            if (
              flights.some((f) => {
                const p = convert(f)
                return Math.hypot(x - p.x, y - p.y) < 10
              })
            )
              return null
            const main = selected && (selected.to.city === a.city || selected.from.city === a.city)
            const close = flights.some((f) => {
              const p = convert(f)
              return Math.abs(x + dx - p.x) < 22 && Math.abs(y + dy - p.y) < 13
            })
            return (
              <g key={code} transform={'translate(' + x + ' ' + y + ')'} style={{ pointerEvents: 'none' }}>
                <circle r={main ? 10 : 6.5} fill="#49dfff" opacity=".26" />
                <circle
                  r={main ? 5 : 3.5}
                  fill="#072138"
                  stroke={main ? '#74faff' : '#a6e8ff'}
                  strokeWidth={main ? 2.4 : 1.8}
                />
                {flags.airports &&
                  (!close || main) &&
                  (!narrow || !['HGH', 'SZX', 'SYX', 'TAO'].includes(code)) && (
                    <text
                      x={dx}
                      y={dy}
                      textAnchor="middle"
                      dominantBaseline="central"
                      className="occ-airport-label"
                    >
                      {a.city}
                    </text>
                  )}
              </g>
            )
          })}
          {sorted.map((f) => {
            const { x, y } = convert(f),
              focus = f === selected,
              p = convert(track(f, f.progress + 0.001))
            const angle = (Math.atan2(p.x - x, y - p.y) * 180) / Math.PI
            const color = risk(f) ? '#ffb337' : focus ? '#53f3ff' : '#f2fcff'
            const pos = focus ? tagOffset(f, x, y) : null
            return (
              <g
                className="occ-av-marker"
                data-aircraft={f.id}
                key={f.id}
                role="button"
                aria-label={f.id + ' ' + f.from.name + '至' + f.to.name}
                tabIndex={x > 0 && y > 0 && x < w && y < h ? 0 : -1}
                onMouseEnter={() => setHover(f.id)}
                onMouseLeave={() => setHover('')}
                onFocus={() => setHover(f.id)}
                onBlur={() => setHover('')}
                onClick={(e) => {
                  e.stopPropagation()
                  if (!drag.current || drag.current.dist < 4) {
                    setHover('')
                    detail(f.id)
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') detail(f.id)
                }}
                transform={'translate(' + x + ' ' + y + ')'}
              >
                <circle r="14" fill="transparent" />
                {focus && (
                  <circle
                    r="17"
                    stroke={color}
                    strokeWidth="1"
                    strokeOpacity=".65"
                    fill={color}
                    fillOpacity=".17"
                  />
                )}
                <path
                  className="occ-geo-plane"
                  d={plane}
                  fill={color}
                  transform={'rotate(' + angle + ') scale(' + (focus ? 1.08 : narrow ? 0.65 : 0.86) + ')'}
                />
                {pos ? (
                  <g transform={'translate(' + pos.dx + ' ' + pos.dy + ')'} className="occ-air-tag">
                    <rect
                      width="85"
                      height="43"
                      rx="6"
                      fill="#081c34"
                      fillOpacity=".92"
                      stroke={color}
                      strokeOpacity=".8"
                      strokeWidth="1"
                    />
                    <text x="9" y="17" fill={color} fontSize="12.5" fontWeight="700">
                      {f.id}
                    </text>
                    <text x="9" y="33" fill="white" fontSize="11" fontWeight="500">
                      {f.from.code} → {f.to.code}
                    </text>
                  </g>
                ) : (
                  flags.labels && (
                    <text textAnchor="middle" y="-15" className="occ-airport-label" style={{ fontSize: 11 }}>
                      {f.id}
                    </text>
                  )
                )}
              </g>
            )
          })}
        </svg>
      </div>
      <div className="occ-map-header">
        <div className="occ-map-title">
          <Radar size={20} />
          地面航迹
          {missingNote && <span className="occ-not-yet">{missingNote}</span>}
        </div>
        <div className="occ-map-tools">
          <button aria-expanded={panel} onClick={() => setPanel(!panel)}>
            <Layers size={16} />
            图层
            <ChevronDown size={13} />
          </button>
          <button title={full ? '退出全屏' : '全屏地图'} onClick={() => setFull(!full)}>
            {full ? <Minimize size={17} /> : <Maximize size={17} />}
          </button>
          {panel && (
            <div className="occ-layer-panel">
              {(Object.keys(layers) as (keyof typeof layers)[]).map((key) => (
                <button
                  key={key}
                  role="switch"
                  aria-checked={flags[key]}
                  onClick={() => setFlags({ ...flags, [key]: !flags[key] })}
                >
                  <i>{flags[key] && <Check size={11} strokeWidth={3} />}</i>
                  {layers[key]}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="occ-map-key">
        <span>
          <PlaneIcon />
          已收位置
        </span>
        <span>
          <PlaneIcon color="#ffb337" />
          需关注
        </span>
        <span>
          <i />
          机场
        </span>
      </div>
      {!flights.length && (
        <div className="occ-map-empty">{flags.alert ? '暂无异常航迹' : '暂无已收位置报告'}</div>
      )}
      <div className="occ-map-zoom">
        <div>
          <button title="放大地图" disabled={k >= 4.5} onClick={() => update(view.lon, view.lat, k * 1.35)}>
            <Plus size={18} />
          </button>
          <button title="缩小地图" disabled={k <= 0.72} onClick={() => update(view.lon, view.lat, k / 1.35)}>
            <Minus size={18} />
          </button>
        </div>
        <button title="复位地图" onClick={() => setView(view0)}>
          <LocateFixed size={18} />
        </button>
      </div>
    </section>
  )
}
