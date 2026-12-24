import { assignedWorkout, strengthCatalog } from '../../state/hyrox/recipes'
import { hyroxActualSchema, type HyroxActual } from '../../state/schemas'
import { FOCUS_LABELS } from '../../ui/hyrox/flexible-plan-model'
import type { Minutes } from './assignment'
import { draftOf, parseDetails } from './details'
import { liftDetails, liftDraft, type LiftDraft, type LiftRow } from './lift-draft'
import { runDetails, runDraft, type RunDraft } from './run-draft'

const label = (item: typeof strengthCatalog[number]) => FOCUS_LABELS[item.focus] + ' · ' + item.variant
export const workouts = [
  { value: '', label: 'Other strength workout' },
  ...strengthCatalog.filter(item => item.minutes === 30).map(item => ({ value: label(item), label: label(item) })),
]

type PastLift = LiftDraft & {
  workout: string
  minutes: Minutes
  previous: Record<string, LiftRow[]>
}

export type PastDraft = RunDraft | PastLift

export function pastDraft(date: string, modality: PastDraft['modality']): PastDraft {
  const empty = { date, modality, title: '', observations: {} }
  return modality === 'run'
    ? runDraft({ ...draftOf(empty), distanceUnit: 'mi', paceUnit: 'mi' })
    : { ...liftDraft(empty), workout: '', minutes: 30, previous: {} }
}

function prescription(workout: string, minutes: Minutes) {
  const item = strengthCatalog.find(row => label(row) === workout && row.minutes === minutes)
  if (item) return assignedWorkout({ ...item, strengthId: item.id, chosenMinutes: minutes })
}

// Only the displayed recipe contributes observations. Keep the other rows
// staged in case the athlete changes their mind before saving.
export function chooseWorkout(draft: PastLift, workout: string, minutes: Minutes) {
  const previous = { ...draft.previous, [draft.workout + draft.minutes]: draft.rows }
  const rows = previous[workout + minutes] ?? liftDraft({
    title: '', modality: 'strength', date: draft.date, observations: {},
  }, prescription(workout, minutes)).rows
  return { workout, minutes, rows, previous }
}

export function pastActual(draft: PastDraft): HyroxActual {
  const { modality, date } = draft
  if (draft.modality === 'run') {
    const { purpose } = draft
    if (!purpose) throw Error('Choose a run type.')
    if (draft.cadence && !/^\d+$/.test(draft.cadence.trim())) throw Error('Enter a positive whole cadence.')
    const title = purpose.charAt(0).toUpperCase() + purpose.slice(1) + ' run'
    const actual = parseDetails({ title, date, modality, observations: {} }, runDetails(draft))
    const o = actual.observations
    if (!o.elapsedSeconds && !o.hr && !o.cadenceSpm && !o.distance && !o.paceSeconds) {
      throw Error('Add at least one run measurement.')
    }
    return actual
  }
  const { workout, minutes } = draft
  const selected = prescription(workout, minutes)
  if (workout && !selected) throw Error('Choose an available workout.')
  const title = selected ? workout + ' · ' + minutes + ' min' : 'Strength workout'
  const { observations } = liftDetails({ date, title, modality, observations: {} }, draft)
  if (!observations.hr && !observations.elapsedSeconds && !observations.effort && !observations.movements) {
    throw Error('Add a time, heart rate, effort or movement.')
  }
  // New records omit the correction-only strengthVersion marker.
  return hyroxActualSchema.parse({ date, title, modality, observations,
    ...(selected && { recipe: { id: selected.id, contentRevision: selected.contentRevision, plannedMinutes: minutes } }),
  })
}
