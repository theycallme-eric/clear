import { historyStatus } from '../history'
import { sessionDetailPath } from '../home'
import { restDayStreakPolicy, type RestDayIndex } from '../rest-days'
import type { HistorySessionRow, HyroxActivity } from '../schemas'
import { localDayIn, streakFromDays } from '../streak'

export type TrainingRows = {
  sessions: readonly HistorySessionRow[]
  activities: readonly HyroxActivity[]
}

export type TrainingClock = {
  now: Date
  timeZone: string
  marks?: RestDayIndex
}

export type TrainingEntry = { day: string, key: string, path: string } & (
  | { source: 'clear', row: HistorySessionRow }
  | { source: 'hyrox', row: HyroxActivity }
)

export type OccurrenceCredit = {
  activityId: string
  trackId: string
  componentId: string
  date: string
  kind: 'run' | 'workout'
  required: boolean
}

function eligible(row: HyroxActivity, today: string) {
  if (row.voided || row.actual.date > today) return false
  // Outside activity defaults to Other and requires only a name. Empty
  // observations are a valid workout. Exclude only an independent note.
  const { modality, observations } = row.actual
  if (row.planned || modality !== 'other' || !observations.note) return true
  return observations.elapsedSeconds !== undefined || !!observations.loads?.length
}

/** Project one complete owner read. Keep full source rows for existing detail
 * routes and filters. Never manufacture a timestamp from a performed date. */
export function projectTraining(rows: TrainingRows, { now, timeZone, marks = new Map() }: TrainingClock) {
  const dayOf = localDayIn(timeZone)
  const today = dayOf(now)
  const entries: TrainingEntry[] = []
  const credits: OccurrenceCredit[] = []
  const counting = new Set<string>()
  const sessions = new Map<string, HistorySessionRow>()
  for (const row of rows.sessions) {
    const previous = sessions.get(row.id)
    if (!previous || Date.parse(previous.updated_at) < Date.parse(row.updated_at)) sessions.set(row.id, row)
  }
  for (const row of sessions.values()) {
    const timestamp = row.completed_at ?? row.started_at
    if (!timestamp || historyStatus(row) === 'unstarted') continue
    const instant = new Date(timestamp)
    if (instant > now) continue
    const day = dayOf(instant)
    entries.push({ source: 'clear', row, day, path: sessionDetailPath(row.id), key: 'session:' + row.id })
    if (row.completed_at && row.counts_for_streak) counting.add(day)
  }

  const heads = new Map<string, HyroxActivity>()
  for (const row of rows.activities) {
    if ((heads.get(row.id)?.revision ?? 0) < row.revision) heads.set(row.id, row)
  }
  // The activity repository reads oldest first. Preserve the current
  // newest-first ordering within a performed date, including Both days.
  const activities = [...heads.values()].reverse().filter(row => eligible(row, today))
    .sort((a, b) => b.actual.date.localeCompare(a.actual.date))
  for (const row of activities) {
    const day = row.actual.date
    const { planned, track_id, component_id } = row
    const path = '/hyrox/day/' + (planned?.date ?? day)
    entries.push({ source: 'hyrox', row, day, path, key: 'hyrox:' + row.id })
    counting.add(day)
    if (planned && track_id && component_id) credits.push({
      activityId: row.id, trackId: track_id, componentId: component_id,
      date: planned.date, kind: planned.component.kind, required: !planned.component.optional,
    })
  }
  entries.sort((a, b) => b.day.localeCompare(a.day))
  const trainedDays = new Set(entries.map(entry => entry.day))
  const oldest = entries.at(-1)?.day ?? null
  const streak = streakFromDays(counting, today, oldest, restDayStreakPolicy(marks))
  return { entries, activities, credits, trainedDays, streak }
}
