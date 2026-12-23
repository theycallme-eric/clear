import { HeadingSection } from '../ui/Heading'
import { TrainingProgress } from '../ui/hyrox/TrainingProgress'
import { date, sample } from './gallery-hyrox-data'

export function ProgressExample() { return <HeadingSection><TrainingProgress state={sample} selected={date} /></HeadingSection> }
export function EmptyProgress() { return <HeadingSection><TrainingProgress state={{ ...sample, activities: [] }} selected={date} /></HeadingSection> }
