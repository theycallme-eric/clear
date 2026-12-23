import { useState } from 'react'
import { HeadingSection } from '../ui/Heading'
import { RunPrescription } from '../ui/hyrox/RunPrescription'
import { WorkoutLibrary } from '../ui/hyrox/WorkoutLibrary'
import { WrittenWorkout } from '../ui/hyrox/WrittenWorkout'
import { run, workouts } from './gallery-hyrox-data'

export function RunExample() { return <RunPrescription session={run} /> }
export function StrengthExample() { return <HeadingSection><WrittenWorkout workout={workouts[1]} /></HeadingSection> }
export function ShortStrength() { return <HeadingSection><WrittenWorkout workout={workouts[0]} /></HeadingSection> }
export function IntervalRun() {
  return <RunPrescription session={{ ...run, prescription: {
    display: { intervals: '4 × 2 minutes', recovery: '1 minute' }, instructions: [],
  } }} />
}

export function LibraryExample() { return <Library initial={{}} /> }
export function SelectedLibrary() { return <Library initial={{family: 'lower', variation: 'C', minutes: '60'}} /> }
function Library({ initial }: { initial: Record<string, string> }) {
  const [choice, setChoice] = useState(initial)
  return <WorkoutLibrary workouts={workouts} {...choice} onSelect={values => setChoice({ ...choice, ...values })} />
}
