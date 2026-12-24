import { hyroxActualSchema, type HyroxActual } from '../../state/schemas'
import { liftDetails, liftDraft } from './lift-draft'
import { editedSeconds } from './log-time'

export const modalities = {
  other: 'Other', strength: 'Strength', run: 'Run', hybrid: 'Hybrid', external: 'External class or event', race: 'Race',
} satisfies Record<HyroxActual['modality'], string>

export type Load = { exercise: string, load: string, unit: string }
export function blank(date: string) {
  return {
    date, title: '', modality: 'other' as HyroxActual['modality'], minutes: '', note: '', component: '', loads: [] as Load[],
    time: '', runTime: '', runHR: '',
    lift: liftDraft({ title: '', date, modality: 'strength', observations: {} }),
    distance: '', distanceUnit: 'km', pace: '', paceUnit: 'km', hr: '', purpose: '',
  }
}

export type OutsideDraft = ReturnType<typeof blank>

export function switchType(d: OutsideDraft, modality: OutsideDraft['modality']) {
  const runTime = d.modality === 'run' ? d.time : d.runTime
  const runHR = d.modality === 'run' ? d.hr : d.runHR
  const lift = d.modality === 'strength' ? { ...d.lift, hr: d.hr, time: d.time } : d.lift
  return {
    modality, component: '', runTime, runHR, lift,
    time: modality === 'run' ? runTime : modality === 'strength' ? lift.time : '',
    hr: modality === 'run' ? runHR : modality === 'strength' ? lift.hr : '',
  }
}

export function actual(d: OutsideDraft): HyroxActual | string {
  if (!d.title.trim()) return 'Enter an activity name.'
  if (d.modality === 'strength') {
    try {
      const { title, date, modality, observations } = liftDetails({
        title: d.title.trim(), date: d.date, modality: 'strength', observations: {},
      }, { ...d.lift, date: d.date, hr: d.hr, time: d.time })
      // Version markers are for corrections only.
      return hyroxActualSchema.parse({ title, date, modality, observations })
    } catch (error) {
      return (error as Error).message
    }
  }
  const run = d.modality === 'run'
  const elapsed = run ? Number(editedSeconds({ time: d.time, elapsed: '' })) : Number(d.minutes) * 60
  const pace = run && d.pace.trim() ? /^(\d+):([0-5]\d)$/.exec(d.pace.trim()) : null
  if (run && d.pace.trim() && !pace) return 'Enter pace in minutes and seconds, for example 5:20.'
  if (run && d.hr.trim() && !Number.isSafeInteger(Number(d.hr))) return 'Enter a whole heart rate.'
  const result = hyroxActualSchema.safeParse({
    title: d.title.trim(), date: d.date, modality: d.modality,
    observations: {
      ...(d.note.trim() && { note: d.note.trim() }),
      ...((run ? d.time : d.minutes.trim()) && { elapsedSeconds: elapsed }),
      ...(run && d.distance.trim() && { distance: Number(d.distance), distanceUnit: d.distanceUnit }),
      ...(pace && { paceSeconds: Number(pace[1]) * 60 + Number(pace[2]), paceUnit: d.paceUnit }),
      ...(run && d.hr.trim() && { hr: Number(d.hr) }),
      ...(run && d.purpose.trim() && { purpose: d.purpose.trim() }),
      ...(d.loads.length && { loads: d.loads.map(row => ({
        exercise: row.exercise.trim(), load: Number(row.load), unit: row.unit,
      })) }),
    },
  })
  return result.success ? result.data : 'Check the date, text length and exercise names. Measurements must be positive.'
}
