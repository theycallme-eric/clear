import { useMemo, useState, type ReactNode } from 'react'
import { Button } from '../../design-system/index'
import { seriesFor, trendDate, type Observation, type Pages, type TrendRange } from './trend-series'
import './FlexiblePlan.css'
import './TrendPlot.css'

type TrendRead<T> =
  | { status: 'loading' }
  | { status: 'failed', retry: () => void }
  | { status: 'ready', pages: Pages<T> }

interface TrendProps<T extends Observation> {
  label: string
  unit: string
  range: TrendRange
  read: TrendRead<T>
  empty?: string
  format?: (value: number) => string
  describeChange?: (change: number, count: number) => string
  context?: (point: T) => ReactNode
  selectedId?: string
  onInspect?: (point: T) => void
}

function coordinates(points: Array<Observation & { value: number }>) {
  let min = Infinity, max = -Infinity
  for (const { value } of points) {
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  const first = Date.parse(points[0].date)
  const span = Date.parse(points.at(-1)!.date) - first
  return points.map(({ date, value }) => ({
    x: span ? 9 + 282 * (Date.parse(date) - first) / span : 150,
    y: max === min ? 33 : 55 - (value - min) * 43 / (max - min),
  }))
}

export function TrendPlot<T extends Observation>(props: TrendProps<T>) {
  const { label, read, range } = props
  if (read.status === 'loading') return <p role="status">Loading {label}…</p>
  if (read.status === 'failed') return <div className="hy-stack-tight">
    <p role="alert">Could not load {label}.</p>
    <Button onClick={read.retry}>Retry</Button>
  </div>
  return <Readings key={[label, range.value, range.from, range.through].join('/')} {...props} pages={read.pages} />
}

function Readings<T extends Observation>({
  pages, range, label, unit, format = value => String(Number(value.toFixed(2))),
  context, describeChange, empty, selectedId, onInspect,
}: TrendProps<T> & { pages: Pages<T> }) {
  const [id, select] = useState<string>()
  const { points, breaks, change } = useMemo(() => seriesFor(range, pages), [range, pages])
  const coords = useMemo(() => points.length ? coordinates(points) : [], [points])
  if (!points.length) return <p className="hy-note">{empty ?? 'No readings in this range.'}</p>
  const last = points.length - 1
  const index = points.findIndex(point => point.id === (selectedId ?? id))
  const current = index < 0 ? last : index
  const point = points[current]
  const date = trendDate(point.date)
  const value = format(point.value) + ' ' + unit
  function inspect(i: number) {
    const chosen = points[Math.max(0, Math.min(last, i))]
    select(chosen.id)
    onInspect?.(chosen)
  }
  return <div className="hy-stack-tight">
    <div className="hy-inline">
      <strong className="hy-trend-value">{value}</strong>
      <span className="hy-note">{date}</span>
    </div>
    {context?.(point)}
    {change === null ? <span className="hy-review-small">Add one more entry to compare.</span> : <>
      <div className="hy-trend" role="slider" tabIndex={0} aria-label={label + ' over time'}
        aria-valuemin={1} aria-valuemax={points.length} aria-valuenow={current + 1}
        aria-valuetext={date + ' · ' + value}
        onKeyDown={event => {
          const keys = new Map([
            ['Home', 0], ['End', last], ['ArrowLeft', current - 1], ['ArrowDown', current - 1],
            ['ArrowRight', current + 1], ['ArrowUp', current + 1],
          ])
          const target = keys.get(event.key)
          if (target === undefined) return
          event.preventDefault()
          inspect(target)
        }}
        onClick={event => {
          const rect = event.currentTarget.getBoundingClientRect()
          const x = 300 * (event.clientX - rect.left) / rect.width
          const y = 68 * (event.clientY - rect.top) / rect.height
          const distance = (i: number) => Math.hypot(coords[i].x - x, (coords[i].y - y) * .3)
          const nearest = coords.reduce((best, _, i) => distance(i) < distance(best) ? i : best, 0)
          // Repeated taps cycle through sessions sharing an exact date and value.
          const samePoint = (p: typeof coords[number]) =>
            p.x === coords[nearest].x && p.y === coords[nearest].y
          const next = samePoint(coords[current])
            ? coords.findIndex((p, i) => i > current && samePoint(p)) : -1
          inspect(next < 0 ? nearest : next)
        }}>
        <svg className="hy-progress-chart" aria-hidden="true" viewBox="0 0 300 68">
          {[12, 33, 55].map(y => <path key={y} className="hy-progress-chart__axis" d={'M0 ' + y + 'H300'} />)}
          <path className="hy-progress-chart__line" d={coords.map(({ x, y }, i) =>
            (i === 0 || breaks.has(i) ? 'M' : 'L') + x + ' ' + y).join(' ')} />
          {coords.map(({ x, y }, i) => <circle className="hy-progress-chart__point" key={points[i].id}
            cx={x} cy={y} r={last >= 25 ? 1.5 : 3} />)}
          <circle cx={coords[current].x} cy={coords[current].y} r="5" fill="var(--text-selected)" />
        </svg>
      </div>
      <div className="hy-inline hy-review-small">
        <span>{trendDate(points[0].date)}</span><span>{trendDate(points[last].date)}</span>
      </div>
      <span className="hy-note">{describeChange?.(change, points.length) ??
        ((change === 0 ? 'No change' : (change > 0 ? '+' : '−') + format(Math.abs(change)) + ' ' + unit)
          + ' across ' + points.length + ' entries')}</span>
    </>}
  </div>
}
