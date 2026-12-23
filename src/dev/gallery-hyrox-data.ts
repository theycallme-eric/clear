import { weekDates, type FlexState, type Session } from '../ui/hyrox/flexible-plan-model'

export const date = '2026-12-25'
export const run: Session = {
  id: 'run', kind: 'run', date, originalDate: date, title: 'Easy run', originalTitle: 'Easy run',
  prescription: { targetKm: 5, display: { zone: 'Zone 2' }, instructions: [] },
}
const strength: Session = {
  id: 'lift', kind: 'workout', date, originalDate: date, title: 'Upper body · A', originalTitle: 'Upper body · A',
  focus: 'upper', variant: 'A', minutes: 45,
}
export const sample: FlexState = {
  next: 1, knownDates: weekDates(date), sessions: [run, strength],
  activities: [{ id: 'previous', date: '2026-12-22', modality: 'run', title: 'Easy run', run: { purpose: 'easy', pace: 10 } }],
}
// Synthetic examples only. A product caller supplies its own versioned recipes.
export const workouts = ['upper', 'lower', 'full_body'].flatMap((family, i) =>
  ['A', 'B', 'C'].flatMap(variant => [30, 45, 60].map((targetMinutes, j) => ({
    id: [family, variant, targetMinutes].join('-'), contentRevision: 'gallery', family, variant, targetMinutes,
    main: [{ name: ['Bench press', 'Back squat', 'Deadlift'][i], sets: j + 2, reps: 5 }],
    accessories: [{ name: variant === 'A' ? 'Dumbbell row' : variant === 'B' ? 'Step up' : 'Carry', sets: 2, reps: 8 }],
    arms: [], core: { name: 'Plank', sets: 2, reps: '30 s' },
  }))))
