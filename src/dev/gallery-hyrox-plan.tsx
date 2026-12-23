import { useState } from 'react'
import { Button } from '../design-system/index'
import { HeadingSection } from '../ui/Heading'
import { PlanCalendar } from '../ui/hyrox/PlanCalendar'
import { DayPicker } from '../ui/hyrox/DayPicker'
import { FlexiblePlan } from '../ui/hyrox/FlexiblePlan'
import { RunPrescription } from '../ui/hyrox/RunPrescription'
import { WrittenWorkout } from '../ui/hyrox/WrittenWorkout'
import type { FlexState } from '../ui/hyrox/flexible-plan-model'
import { date, sample, workouts } from './gallery-hyrox-data'
import '../app/hyrox/calendar.css'

export function PickerExample() {
  const [selected, setSelected] = useState(date)
  return <DayPicker date={selected} state={sample} onDate={setSelected} />
}

function Planner({ initial, start = date, plan = sample }: { initial: 'day' | 'week' | 'month', start?: string, plan?: FlexState }) {
  const [view, setView] = useState(initial)
  const [selected, setSelected] = useState(start)
  const [state, setState] = useState(plan)
  return <HeadingSection className="hx-gallery hy-stack hyrox-calendar-route">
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
export function EmptyMonth() {
  return <Planner initial="month" start="2027-01-04" plan={{ next: 1, knownDates: [], sessions: [], activities: [] }} />
}
