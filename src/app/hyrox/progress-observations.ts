import type { HyroxActivity, HyroxActual } from '../../state/schemas'
import type { Activity } from '../../ui/hyrox/flexible-plan-model'

export function purpose({ actual, planned }: HyroxActivity) {
  const component = planned?.component
  return actual.observations.purpose?.trim() || (component?.kind === 'run' ? component.purpose.trim() : '')
}

// The chart expects minutes per mile. Prefer the recorded pace to a calculation.
export function milePace(o: HyroxActual['observations']) {
  const seconds = o.paceSeconds ?? (o.elapsedSeconds && o.distance ? o.elapsedSeconds / o.distance : undefined)
  if (!seconds) return
  const minutes = seconds / 60 * ((o.paceUnit ?? o.distanceUnit) === 'km' ? 1.609344 : 1)
  return Number.isFinite(minutes) ? minutes : undefined
}

export function observation(row: HyroxActivity): Activity {
  const { title, date, modality, observations: o } = row.actual
  return {
    id: row.id, title, date, modality: modality === 'run' || modality === 'strength' ? modality : 'other',
    loads: [...(o.loads ?? []), ...(o.movements ?? []).flatMap(m => m.load && m.unit ? [{
      exercise: m.exercise + ' · ' + m.basis, load: m.load, unit: m.unit,
    }] : [])],
    run: modality === 'run' ? { purpose: 'other', pace: milePace(o), hr: o.hr } : undefined,
  }
}

export function elapsed(seconds: number) {
  const whole = Math.round(seconds)
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0')
}
