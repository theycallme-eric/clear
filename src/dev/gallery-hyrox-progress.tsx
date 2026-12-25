import { useState } from 'react'
import { WeeklyPlan } from '../ui/hyrox/WeeklyPlan'
import { HeadingSection } from '../ui/Heading'
import { TrainingProgress } from '../ui/hyrox/TrainingProgress'
import { date, sample } from './gallery-hyrox-data'

export function ProgressExample() { return <HeadingSection><TrainingProgress state={sample} /></HeadingSection> }
export function EmptyProgress() { return <HeadingSection><TrainingProgress state={{ ...sample, activities: [] }} /></HeadingSection> }

export function WeeklyExample() {
  const [selected, pick] = useState(date)
  const state = { ...sample, activities: [{ ...sample.activities[0], componentId: 'run' }] }
  return <WeeklyPlan regionLabel="Weekly plan, partial Both day" state={state} date={selected} onDate={pick} />
}

export function OptionalWeek() {
  const [selected, pick] = useState(date)
  const state = { ...sample, sessions: sample.sessions.map(session => ({ ...session, optional: true })) }
  return <WeeklyPlan regionLabel="Weekly plan, optional sessions only" state={state} date={selected} onDate={pick} />
}
