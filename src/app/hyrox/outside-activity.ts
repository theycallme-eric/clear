import { hyroxActualSchema, type HyroxActual } from '../../state/schemas'

export const modalities = {
  other: 'Other', strength: 'Strength', run: 'Run', hybrid: 'Hybrid', external: 'External class or event', race: 'Race',
} satisfies Record<HyroxActual['modality'], string>

export type Load = { exercise: string, load: string, unit: string }
export function blank(date: string) {
  return {
    date, title: '', modality: 'other', minutes: '', note: '', component: '', loads: [] as Load[],
    distance: '', distanceUnit: 'km', pace: '', paceUnit: 'km', hr: '', purpose: '',
  }
}

export function actual(d: ReturnType<typeof blank>): HyroxActual | string {
  if (!d.title.trim()) return 'Enter an activity name.'
  const run = d.modality === 'run'
  const pace = run && d.pace.trim() ? /^(\d+):([0-5]\d)$/.exec(d.pace.trim()) : null
  if (run && d.pace.trim() && !pace) return 'Enter pace in minutes and seconds, for example 5:20.'
  if (run && d.hr.trim() && !Number.isSafeInteger(Number(d.hr))) return 'Enter a whole heart rate.'
  const result = hyroxActualSchema.safeParse({
    title: d.title.trim(), date: d.date, modality: d.modality,
    observations: {
      ...(d.note.trim() && { note: d.note.trim() }),
      ...(d.minutes.trim() && { elapsedSeconds: Number(d.minutes) * 60 }),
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
