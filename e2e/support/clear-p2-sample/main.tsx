import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../../src/design-system/styles.css'
import '../../../src/styles/skin-clear.css'
import '../../../src/styles/app-motion.css'
import '../../../src/styles/atmosphere.css'
import '../../../src/styles/a11y.css'
import '../../../src/styles/shell.css'
import '../../../src/styles/fields.css'
import '../../../src/styles/text-roles.css'
import '../../../src/ui/hyrox/FlexiblePlan.css'
import { Screen } from '../../../src/app/Screen'
import { Day } from '../../../src/app/hyrox/Day'
import { PastActivity } from '../../../src/app/hyrox/PastActivity'
import { PreviousWorkouts } from '../../../src/app/hyrox/PreviousWorkouts'
import { useActivities } from '../../../src/app/hyrox/useActivities'
import { QueryClient, QueryClientContext, useQuery } from '../../../src/state/query'
import { loadTrack, owner, today } from './memory'

const load = () => loadTrack(owner)

export function Sample() {
  const [day, openDay] = useState(today)
  const { state, refetch } = useQuery('hyrox-track:' + owner, load)
  const { state: activities } = useActivities(owner)
  const home = () => openDay(today)
  return <Screen title="Day">
    <div className="hy-stack">
      <div className="hy-stack-tight">
        <p className="hy-note">Sample only. Refresh to reset all edits.</p>
        <div className="hy-inline">
          {['png', 'jpeg'].map(format =>
            <a key={format} href={'/sample-run.' + format} download>Download {format.toUpperCase()}</a>)}
        </div>
      </div>
      {state.status === 'ready' && <Day track={state.data} day={day} date={day} today={today} owner={owner}
        openDay={openDay} view="month" tab="plan" reload={refetch} overview={home} openSetup={home} openWorkout={home} />}
      <PastActivity owner={owner} today={today} initial="run" />
      {activities.status === 'ready' && <PreviousWorkouts owner={owner} today={today}
        activities={activities.data.filter(row => !row.voided)} />}
    </div>
  </Screen>
}

createRoot(document.getElementById('clear-p2-sample')!).render(
  <QueryClientContext value={new QueryClient()}>
    <div className="clr-shell clr-shell--fixed clr-shell--contained">
      <div className="clr-shell__content"><Sample /></div>
    </div>
  </QueryClientContext>,
)
