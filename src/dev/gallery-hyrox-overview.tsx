import { useState } from 'react'
import { HeadingSection } from '../ui/Heading'
import { PreparationSummary, RequiredSessions } from '../ui/hyrox/PreparationSummary'
import { date, sample } from './gallery-hyrox-data'

function Example({ optional }: { optional: boolean }) {
  const [settings, setSettings] = useState(false)
  const sessions = sample.sessions.map(session => ({ ...session, optional }))
  return <HeadingSection className="hx-gallery hy-stack">
    <PreparationSummary today={date} raceDate="2027-02-14" paused={false}
      openSetup={() => setSettings(value => !value)}>
      <RequiredSessions {...sample} sessions={sessions} activities={[{ ...sample.activities[0], componentId: 'run' }]} />
    </PreparationSummary>
    {settings && <p role="status">Track settings open in the signed-in app.</p>}
  </HeadingSection>
}

export function PartialPreparation() { return <Example optional={false} /> }
export function OptionalPreparation() { return <Example optional /> }
