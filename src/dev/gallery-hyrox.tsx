import { useId, useState } from 'react'
import { Button } from '../design-system/index'
import { FolderTabCard, TabPanel } from '../ui/folder-tabs'
import { Heading, HeadingSection } from '../ui/Heading'
import { PlanCalendar } from '../ui/hyrox/PlanCalendar'
import { DayPicker } from '../ui/hyrox/DayPicker'
import { FlexiblePlan } from '../ui/hyrox/FlexiblePlan'
import { RunPrescription } from '../ui/hyrox/RunPrescription'
import { TrainingProgress } from '../ui/hyrox/TrainingProgress'
import { WorkoutLibrary } from '../ui/hyrox/WorkoutLibrary'
import { WrittenWorkout } from '../ui/hyrox/WrittenWorkout'
import { weekDates, type FlexState, type Session } from '../ui/hyrox/flexible-plan-model'
import './gallery-hyrox.css'

const groups = {
  2: ['History', 'Favorites'],
  3: ['Plan', 'Runs', 'Strength'],
  4: ['Plan', 'Runs', 'Strength', 'History'],
  long: ['Training plan', 'Team coordination', 'Run history', 'Strength progress'],
}
function Pair({ size }: { size: keyof typeof groups }) {
  const [active, setActive] = useState(0)
  const base = useId()
  const tabs = groups[size].map((label, index) => ({ label, disabled: size === 'long' && index === 1 }))
  return <>{['Inset', 'Full bleed'].map((layout, index) => {
    const idBase = base + '-' + index
    return <HeadingSection key={layout} className={index ? 'hx-gallery-bleed' : undefined}>
      <FolderTabCard tabs={tabs} active={active} onChange={setActive} idBase={idBase} aria-label={layout + ' ' + size}>
        {tabs.map(({ label }, i) => <TabPanel key={label} idBase={idBase} active={active} index={i}>
          <Heading className="h4">{label}</Heading>
          <p>{layout} · {tabs.length} tabs</p>
        </TabPanel>)}
      </FolderTabCard>
    </HeadingSection>
  })}</>
}
export function LongTabs() {
  return <div className="hx-gallery hy-stack"><Pair size="long" /></div>
}
export function AttachedExamples() {
  return <div className="hx-gallery hy-stack"><Pair size={2} /><Pair size={3} /><Pair size={4} /></div>
}

const date = '2026-12-25'
const run: Session = {
  id: 'run', kind: 'run', date, originalDate: date, title: 'Easy run', originalTitle: 'Easy run',
  prescription: { targetKm: 5, display: { zone: 'Zone 2' }, instructions: [] },
}
const strength: Session = {
  id: 'lift', kind: 'workout', date, originalDate: date, title: 'Upper body · A', originalTitle: 'Upper body · A',
  focus: 'upper', variant: 'A', minutes: 45,
}
const sample: FlexState = {
  next: 1, knownDates: weekDates(date), sessions: [run, strength],
  activities: [{ id: 'previous', date: '2026-12-22', modality: 'run', title: 'Easy run', run: { purpose: 'easy', pace: 10 } }],
}
// Synthetic examples only. A product caller supplies its own versioned recipes.
const workouts = ['upper', 'lower', 'full_body'].flatMap((family, i) =>
  ['A', 'B', 'C'].flatMap(variant => [30, 45, 60].map((targetMinutes, j) => ({
    id: [family, variant, targetMinutes].join('-'), contentRevision: 'gallery', family, variant, targetMinutes,
    main: [{ name: ['Bench press', 'Back squat', 'Deadlift'][i], sets: j + 2, reps: 5 }],
    accessories: [{ name: variant === 'A' ? 'Dumbbell row' : variant === 'B' ? 'Step up' : 'Carry', sets: 2, reps: 8 }],
    arms: [], core: { name: 'Plank', sets: 2, reps: '30 s' },
  }))))
export function RunExample() { return <RunPrescription session={run} /> }
export function StrengthExample() { return <HeadingSection><WrittenWorkout workout={workouts[1]} /></HeadingSection> }
export function ProgressExample() { return <HeadingSection><TrainingProgress state={sample} selected={date} /></HeadingSection> }
export function PickerExample() {
  const [selected, setSelected] = useState(date)
  return <DayPicker date={selected} state={sample} onDate={setSelected} />
}
export function LibraryExample() { return <Library initial={{}} /> }
export function SelectedLibrary() { return <Library initial={{family: 'lower', variation: 'C', minutes: '60'}} /> }
function Library({ initial }: { initial: Record<string, string> }) {
  const [choice, setChoice] = useState(initial)
  return <WorkoutLibrary workouts={workouts} {...choice} onSelect={values => setChoice({ ...choice, ...values })} />
}
function Planner({ initial, start = date }: { initial: 'day' | 'week' | 'month', start?: string }) {
  const [view, setView] = useState(initial)
  const [selected, setSelected] = useState(start)
  const [state, setState] = useState(sample)
  return <HeadingSection className="hx-gallery hy-stack">
    {view === 'day' ? <>
      <Button onClick={() => setView('month')}>Calendar</Button>
      <FlexiblePlan state={state} selected={selected} tab={0} view="month"
        route={values => setSelected(values.date)} commit={async op => setState(op(state))}
        renderSession={session => {
          if (session.kind === 'run') return <RunPrescription session={session} />
          const workout = workouts.find(w => w.family === session.focus && w.variant === session.variant && w.targetMinutes === session.minutes)
          return workout && <WrittenWorkout workout={workout} bare />
        }} />
    </> : <PlanCalendar state={state} date={selected} view={view} onView={setView}
      onToday={() => setSelected(date)} onDate={setSelected} onOpen={day => { setSelected(day); setView('day') }} />}
  </HeadingSection>
}
export function DayExample() { return <Planner initial="day" /> }
export function CalendarExample() { return <Planner initial="month" /> }
export function WeekExample() { return <Planner initial="week" /> }

export function RestExample() { return <Planner initial="day" start="2026-12-26" /> }
export function OutsideWeek() { return <Planner initial="week" start="2027-01-04" /> }
export function OutsideMonth() { return <Planner initial="month" start="2027-01-04" /> }
export function EmptyProgress() { return <HeadingSection><TrainingProgress state={{ ...sample, activities: [] }} selected={date} /></HeadingSection> }
export function ShortStrength() { return <HeadingSection><WrittenWorkout workout={workouts[0]} /></HeadingSection> }
export function IntervalRun() {
  return <RunPrescription session={{ ...run, prescription: {
    display: { intervals: '4 × 2 minutes', recovery: '1 minute' }, instructions: [],
  } }} />
}
