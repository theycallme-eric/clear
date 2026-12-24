import { hyroxCivilDateSchema } from '../../state/schemas'
import { addDays } from './flexible-plan-model'

type Preset = 'all' | '30' | '60' | '90'
export interface TrendRange {
  value: Preset | 'custom'
  from: string
  through: string
}

export function preset(value: Preset, today: string): TrendRange {
  hyroxCivilDateSchema.parse(today)
  return { value, from: value === 'all' ? '' : addDays(today, 1 - Number(value)), through: today }
}

export function customRange(from: string, through: string, today: string): TrendRange | null {
  if (![from, through, today].every(d => hyroxCivilDateSchema.safeParse(d).success)
    || from > through || through > today) return null
  return { value: 'custom', from, through }
}

export function inRange(range: TrendRange, date: string) {
  return date >= range.from && date <= range.through && hyroxCivilDateSchema.safeParse(date).success
}

const dateLabel = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric',
})
export const trendDate = (date: string) => dateLabel.format(new Date(date))

export function rangeName(range: TrendRange) {
  if (range.value === 'custom') return trendDate(range.from) + ' – ' + trendDate(range.through)
  return range.value === 'all' ? 'All time' : range.value + ' days'
}

export interface Observation {
  id: string
  date: string
  /** Supply one consistent unit. An unmeasured session breaks the line. */
  value?: number | null
}

export type Pages<T> = readonly (readonly T[])[]

// Both stores already exhaust their cursors. Pass [rows] for a flattened read.
// Keep stable input order on the same civil day, including distinct sessions.
export function seriesFor<T extends Observation>(range: TrendRange, pages: Pages<T>) {
  const rows = pages.flat().filter(row => inRange(range, row.date))
    .sort((a, b) => a.date.localeCompare(b.date))
  const points: Array<T & { value: number }> = []
  const breaks = new Set<number>()
  for (const row of rows) {
    const value = row.value
    if (typeof value === 'number' && Number.isFinite(value)) points.push({ ...row, value })
    else breaks.add(points.length)
  }
  const change = points.length > 1 ? points.at(-1)!.value - points[0].value : null
  return { points, breaks, change }
}
