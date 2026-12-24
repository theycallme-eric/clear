import type { ReactNode } from 'react'
import { IconButton, Pencil, Progress } from '../../design-system/index'
import { countdown } from '../../state/hyrox/schedule'
import { Card } from '../card'
import { requiredSessions, type FlexState } from './flexible-plan-model'

interface PreparationProps {
  today: string
  raceDate: string
  paused: boolean
  goal?: string
  openSetup: () => void
  calendar?: FlexState
  children?: ReactNode
}

export function PreparationSummary({ today, raceDate, paused, goal, openSetup, calendar, children }: PreparationProps) {
  const days = countdown(today, raceDate)
  const race = new Date(raceDate).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  })
  return (
    <Card heading="HYROX preparation" meta={
      <IconButton label="Track settings" icon={<Pencil size={18} />} onClick={openSetup} />
    }>
      <div className="hy-stack-tight" style={{ overflowWrap: 'anywhere' }}>
        <div className="hy-inline">
          <p className="hy-metric-value">{days < 0 ? 'Race date passed' : days + (days === 1 ? ' day' : ' days') + ' to race'}</p>
          <time className="hy-note" dateTime={raceDate} aria-label={'Race date ' + race}>{race}</time>
        </div>
        {days < 0
          ? <p role="status">Preparation ended. History and corrections remain available.</p>
          : paused && <p role="status">Track paused. Resume in track settings.</p>}
        {goal && <p>{goal}</p>}
        {calendar ? <RequiredSessions {...calendar} /> : children}
      </div>
    </Card>
  )
}

function RequiredSessions(state: FlexState) {
  const { complete, total } = requiredSessions(state)
  if (!total) return <p className="hy-note">No required sessions</p>
  return <Progress value={complete} max={total} segments={Math.min(total, 40)}
    label={complete + ' of ' + total + ' required sessions'} />
}
