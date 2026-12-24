import { sessionEntry, withHistoryGaps, type HistoryEntry, type HistoryFilter } from '../../state/history'
import type { HistorySessionRow, HyroxActivity } from '../../state/schemas'
import { SET_EFFORT_CHOICES } from '../../ui/set-effort'
import { elapsed } from './progress-observations'

export type Source = 'all' | 'clear' | 'hyrox'
export type MergedEntry = HistoryEntry | { kind: 'hyrox', key: string, day: string, row: HyroxActivity }

export function mergedHistory(
  sessions: readonly HistorySessionRow[], activities: readonly HyroxActivity[], today: string,
  source: Source, filter: HistoryFilter, limit: number,
) {
  // Saved CLEAR prescriptions retain their recorded day and Not started
  // detail, even though they have no training credit. Never add plan slots.
  const clear = [...new Map(sessions.filter(row => row.date <= today).map(row => [row.id, row])).values()]
    .map(sessionEntry)
  const hyrox = activities.map(row => ({ kind: 'hyrox' as const, key: 'hyrox:' + row.id, day: row.actual.date, row }))
  const ordered = [...clear, ...hyrox].sort((a, b) => b.day.localeCompare(a.day))
  const selected = ordered.filter(entry =>
    (source === 'all' || source === (entry.kind === 'session' ? 'clear' : 'hyrox')) &&
    (filter === 'all' || filter === (entry.kind === 'session' ? entry.status : 'completed')))
  const page = selected.slice(0, limit)
  const entries = source === 'all' && filter === 'all' ? withHistoryGaps(page, today) : page
  return { entries, hasMore: selected.length > limit, populated: ordered.length > 0 }
}

export function previousSummary({ observations: o }: HyroxActivity['actual'], fallback = 'Add details') {
  const sets = o.movements?.reduce((sum, m) => sum + (m.sets ?? 0), 0)
  const movement = o.movements?.find(m => m.load)
  const first = movement ?? o.loads?.[0]
  const count = (o.movements?.filter(m => m.load).length ?? 0) + (o.loads?.length ?? 0)
  return [
    o.distance && o.distance + ' ' + o.distanceUnit,
    o.cadenceSpm && o.cadenceSpm + ' spm',
    o.hr && o.hr + ' bpm',
    sets && (sets === 1 ? '1 set' : sets + ' sets'),
    first && first.load + ' ' + first.unit + (movement?.basis === 'per hand' ? ' per hand' : '') +
      (count > 1 ? ' +' + (count - 1) : ''),
    o.elapsedSeconds && elapsed(o.elapsedSeconds),
    o.paceSeconds && elapsed(o.paceSeconds) + ' / ' + o.paceUnit,
    SET_EFFORT_CHOICES.find(choice => choice.value === o.effort)?.label,
  ].filter(Boolean).join(' · ') || o.note || fallback
}
