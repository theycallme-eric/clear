import type { WeightReading } from '../../state/schemas'
import { addDays } from './flexible-plan-model'
import { TrendPlot } from './TrendPlot'
import { rangeName, type TrendRange } from './trend-series'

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

export function BodyWeight({ range, read }: { range: TrendRange, read: Read }) {
  return <section aria-label="Body weight" className="hy-stack-tight">
    <span className="hy-label">Body weight</span>
    <span className="hy-review-small">{rangeName(range)}</span>
    <TrendPlot label="Body weight" unit="lb" range={range} empty="No weights in this range."
      read={read.status === 'ready' ? { status: 'ready', pages: [measurements(read.data)] } : read}
      describeChange={describeChange}
      context={({ original }) => original && <span className="hy-review-small" aria-live="polite">
        Recorded as {original.amount} {original.unit}
      </span>} />
  </section>
}
