import type { RefObject } from 'react'
import { Button } from '../../design-system/index'
import type { WeightReading } from '../../state/schemas'
import { addDays } from './flexible-plan-model'
import { TrendPlot } from './TrendPlot'
import { rangeName, trendDate, type TrendRange } from './trend-series'

type Reading = Pick<WeightReading, 'measured_on' | 'unit' | 'amount'>
type Read = { status: 'loading' } | { status: 'failed', retry: () => void }
  | { status: 'ready', data: readonly Reading[] }

function measurements(rows: readonly Reading[]) {
  const points: { id: string, date: string, value?: number, original?: Reading }[] = []
  // The store returns one measurement per recorded day in ascending order.
  // A single missing observation breaks the path even across a multi-year gap.
  for (const original of rows) {
    const { measured_on: date, unit, amount } = original
    const previous = points.at(-1)
    if (previous) {
      const nextDay = addDays(previous.date, 1)
      if (nextDay < date) points.push({ id: nextDay, date: nextDay })
    }
    points.push({ id: date, date, original, value: unit === 'kg' ? amount / 0.45359237 : amount })
  }
  return points
}

function describeChange(change: number, count: number) {
  const magnitude = Number(Math.abs(change).toFixed(2))
  const delta = magnitude ? (change > 0 ? '+' : '−') + magnitude + ' lb' : 'No change'
  return delta + ' across ' + count + ' weigh-ins'
}

interface Props {
  regionLabel?: string
  range: TrendRange
  read: Read
  logRef?: RefObject<HTMLButtonElement | null>
  selectedId?: string
  onInspect?: (date: string) => void
  onEdit: (date?: string) => void
}

export function BodyWeight({ regionLabel = 'Body weight', range, read, logRef, selectedId, onInspect, onEdit }: Props) {
  return <section aria-label={regionLabel} className="hy-stack-tight">
    <div className="hy-inline">
      <span className="hy-label">Body weight</span>
      <Button buttonRef={logRef} size="sm" onClick={() => onEdit()}>Log weight</Button>
    </div>
    <span className="hy-review-small">{rangeName(range)}</span>
    <TrendPlot label="Body weight" unit="lb" range={range} empty="No weights in this range."
      read={read.status === 'ready' ? { status: 'ready', pages: [measurements(read.data)] } : read}
      describeChange={describeChange}
      selectedId={selectedId} onInspect={point => onInspect?.(point.date)}
      context={({ original, date }) => original && <div className="hy-inline">
        <span className="hy-review-small" aria-live="polite">Recorded as {original.amount} {original.unit}</span>
        <Button size="sm" aria-label={'Edit weight for ' + trendDate(date)} onClick={() => onEdit(date)}>Edit</Button>
      </div>} />
  </section>
}
