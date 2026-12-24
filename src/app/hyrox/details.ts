import { hyroxActualSchema, hyroxCivilDateSchema, type HyroxActual } from '../../state/schemas'

type Load = { exercise: string, load: string, unit: string }

function clock(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return minutes + ':' + (remainder < 10 ? '0' : '') + remainder
}

export function draftOf({ date, observations: o }: HyroxActual) {
  return {
    date, note: o.note ?? '', elapsed: String(o.elapsedSeconds ?? ''), purpose: o.purpose ?? '',
    cadence: String(o.cadenceSpm ?? ''), hr: String(o.hr ?? ''), distance: String(o.distance ?? ''), distanceUnit: String(o.distanceUnit ?? ''),
    pace: o.paceSeconds ? clock(o.paceSeconds) : '', paceUnit: String(o.paceUnit ?? ''),
    loads: (o.loads ?? []).map<Load>(row => ({ ...row, load: String(row.load) })),
  }
}

export type Draft = ReturnType<typeof draftOf>

function positive(text: string) {
  const value = Number(text)
  return /^([0-9]+\.?[0-9]*|\.[0-9]+)(e[+-]?\d+)?$/i.test(text.trim()) && Number.isFinite(value) && value > 0
    ? value : undefined
}

function paceSeconds(value: string) {
  const match = /^(\d+):([0-5]\d(?:\.\d+)?)$/.exec(value.trim())
  return match && positive(String(Number(match[1]) * 60 + Number(match[2])))
}

export function derivedPace(d: Draft) {
  const elapsed = positive(d.elapsed)
  const distance = positive(d.distance)
  if (!elapsed || !distance || !d.distanceUnit || d.pace.trim()) return
  const seconds = Math.round(elapsed / distance)
  if (seconds > 0 && Number.isFinite(seconds)) return clock(seconds) + ' / ' + d.distanceUnit
}

// The first unit labels a new measurement. Subsequent choices convert it.
export function convert(text: string, from: string, to: string, pace = false) {
  if (!from || !to || from === to) return text
  const value = pace ? paceSeconds(text) : positive(text)
  if (!value) return text
  const factor = from === 'mi' ? 1.609344 : from === 'km' ? 1 / 1.609344
    : from === 'lb' ? 0.45359237 : 1 / 0.45359237
  const result = pace ? value / factor : value * factor
  return pace ? clock(Math.round(result * 1000) / 1000) : String(Number(result.toPrecision(12)))
}

export function parseDetails(actual: HyroxActual, d: Draft) {
  if (!hyroxCivilDateSchema.safeParse(d.date).success) throw Error('Enter a valid activity date.')
  const observations: HyroxActual['observations'] = {}
  const { movements, effort } = actual.observations
  if (movements) observations.movements = movements
  if (effort) observations.effort = effort
  if (d.cadence.trim()) {
    observations.cadenceSpm = positive(d.cadence)
    if (!Number.isSafeInteger(observations.cadenceSpm)) throw Error('Enter a positive whole cadence.')
  }
  if (d.note.trim()) observations.note = d.note
  if (d.purpose.trim()) observations.purpose = d.purpose
  if (d.elapsed.trim()) {
    observations.elapsedSeconds = positive(d.elapsed)
    if (!observations.elapsedSeconds) throw Error('Enter positive elapsed seconds.')
  }
  if (d.distance.trim()) {
    observations.distance = positive(d.distance)
    if (!observations.distance) throw Error('Enter a positive distance.')
    if (d.distanceUnit !== 'km' && d.distanceUnit !== 'mi') throw Error('Choose a distance unit.')
    observations.distanceUnit = d.distanceUnit
  }
  if (d.hr.trim()) {
    observations.hr = positive(d.hr)
    if (!Number.isSafeInteger(observations.hr)) throw Error('Enter a positive whole heart rate.')
  }
  if (d.pace.trim()) {
    const pace = paceSeconds(d.pace)
    if (!pace) throw Error('Enter a positive pace like 5:30.')
    if (d.paceUnit !== 'km' && d.paceUnit !== 'mi') throw Error('Choose a pace unit.')
    observations.paceSeconds = pace
    observations.paceUnit = d.paceUnit
  }
  for (const row of d.loads) {
    if (!row.exercise.trim() && !row.load.trim()) continue
    const load = positive(row.load)
    if (!load || !row.exercise.trim()) throw Error('Enter the exercise and a positive load.')
    if (row.unit !== 'kg' && row.unit !== 'lb') throw Error('Choose a load unit.')
    ;(observations.loads ??= []).push({ exercise: row.exercise, load, unit: row.unit })
  }
  const result = hyroxActualSchema.safeParse({ ...actual, date: d.date, observations })
  if (!result.success) throw Error('Check details and limit each text field to 20,000 characters.')
  const before = actual.observations
  const cleared = (before.cadenceSpm !== undefined && observations.cadenceSpm === undefined) ||
    (actual.modality === 'strength' && before.hr !== undefined && observations.hr === undefined)
  return cleared ? { ...result.data, summaryVersion: 2 as const } : result.data
}

// Rebase only changed fields, keeping each measurement and unit together.
export function reconcile(base: HyroxActual, draft: Draft, latest: HyroxActual) {
  const before = draftOf(base)
  const next = draftOf(latest)
  const conflicts: string[] = []
  const groups: (keyof Draft)[][] = [
    ['date'], ['elapsed'], ['note'], ['purpose'], ['hr'], ['cadence'], ['loads'], ['distance', 'distanceUnit'], ['pace', 'paceUnit'],
  ]
  for (const keys of groups) {
    const values = (data: Draft) => JSON.stringify(keys.map(key => data[key]))
    if (values(before) === values(draft)) continue
    if (values(before) !== values(next) && values(next) !== values(draft)) {
      conflicts.push(keys[0] + ' ' + (keys[0] === 'loads' ? values(next) : keys.map(key => next[key]).join(' ') || 'blank'))
    }
    for (const key of keys) Object.assign(next, { [key]: draft[key] })
  }
  return { next, conflicts }
}
