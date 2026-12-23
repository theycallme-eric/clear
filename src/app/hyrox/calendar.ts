import { projectSchedule, type PreparedPlan } from '../../state/hyrox/schedule'
import type { HyroxActivity, HyroxTrack } from '../../state/schemas'
import { FOCUS_LABELS, type FlexState, type Session } from '../../ui/hyrox/flexible-plan-model'

export type ScheduledComponent = PreparedPlan['days'][number]['components'][number]

function heading(c: ScheduledComponent) {
  if (c.title) return c.title
  if (c.kind === 'run') return 'Run · ' + c.purpose
  if (c.sessionKind === 'strength') return FOCUS_LABELS[c.focus] + ' · ' + c.variant
  return c.sessionKind === 'race' ? 'Race day' : 'HYROX practice'
}

function session(c: ScheduledComponent, date: string, shared?: boolean): Session {
  const title = heading(c)
  const common = {
    date, originalDate: c.originalScheduledDate ?? date, shared, title, originalTitle: title,
    id: c.id, kind: c.kind, optional: c.optional, authoredInstructions: c.instructions,
  }
  if (c.kind === 'run') {
    return { ...common, minutes: c.targetMinutes, prescription: { ...c, instructions: c.instructions ?? [] } }
  }
  return { ...c, ...common, minutes: 'chosenMinutes' in c ? c.chosenMinutes : undefined }
}

/** Presentation only. The original typed components and activity heads stay
 * intact for the Day consumers. Credit follows the occurrence, never the
 * observation date, exercise loads or the name of the actual activity. */
export function calendarState(track: HyroxTrack, records: readonly HyroxActivity[]): FlexState {
  const days = projectSchedule(track.plan, track.activation_date)
  return {
    next: 1,
    // Empty availability on an empty day is reserved for a race extension.
    knownDates: days.filter(day => day.components.length || day.availableFor?.length !== 0).map(day => day.date),
    sessions: days.flatMap(day => day.components.map(c => session(c, day.date, day.shared))),
    activities: records.flatMap(row => {
      if (row.user_id !== track.user_id || row.track_id !== track.id || !row.component_id || row.voided) return []
      const { title, date, modality } = row.actual
      return [{
        id: row.id, componentId: row.component_id, title, date,
        modality: modality === 'strength' || modality === 'run' ? modality : 'other',
      }]
    }),
  }
}
