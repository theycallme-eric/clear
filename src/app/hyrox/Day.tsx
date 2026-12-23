import { Card } from '../../ui/card'
import { DayPicker } from '../../ui/hyrox/DayPicker'
import { onDate } from '../../ui/hyrox/flexible-plan-model'
import { AssignmentSlot } from './AssignmentSlot'
import { useMonthDescriptions } from './calendarAccessibility'
import { CalendarData } from './CalendarData'
import { CheckoffSlot } from './CheckoffSlot'
import type { DaySlotProps } from './DaySlots'
import { DetailsSlot } from './DetailsSlot'
import { EditSlot } from './EditSlot'
import type { Workspace } from './navigation'
import { OutsideActivitySlot } from './OutsideActivitySlot'

export function Day(props: Workspace & { day: string }) {
  const readOnly = props.track.paused || props.today > props.track.plan.raceDate
  return (
    <CalendarData {...props}>
      {data => <DayContent key={props.day} {...props} {...data} readOnly={readOnly} />}
    </CalendarData>
  )
}

// Compose the FlexiblePlan slots over the same picker, cards and action rows.
// The gallery's local draft/commit flow cannot write the authenticated models.
function DayContent(props: DaySlotProps) {
  const { day, track, state, activities, openDay, readOnly } = props
  const picker = useMonthDescriptions(state)
  const sessions = onDate(state, day)
  const scheduled = state.knownDates.includes(day) && track.plan.days.find(d => d.date === day)
  return (
    <div className="hy-stack hyrox-calendar-route" style={{ overflowWrap: 'anywhere' }}>
      {readOnly && <p className="hy-note">{track.paused && props.today <= track.plan.raceDate
        ? 'Track paused. Resume in track settings to record new sessions.'
        : 'Preparation ended. Saved instructions and history remain available.'}</p>}
      <div ref={picker} className="hx-day-navigation">
        <DayPicker date={day} state={state} onDate={openDay} />
        <EditSlot {...props} />
      </div>
      {scheduled && scheduled.components.map((component, index) => {
        const session = sessions[index]
        const credit = activities.find(a => !a.voided && a.track_id === track.id && a.component_id === component.id)
        const entry = { ...props, component, session, credit }
        const meta = session.minutes ? session.minutes + ' min'
          : session.prescription?.targetKm ? session.prescription.targetKm + ' km' : undefined
        return (
          <Card key={component.id} heading={session.title} meta={meta}>
            <div className="hy-stack-tight">
              {session.optional && <span className="hy-label">Optional</span>}
              <AssignmentSlot {...entry} />
              <div className="hx-log-actions">
                <CheckoffSlot {...entry} />
                <DetailsSlot {...entry} />
              </div>
            </div>
          </Card>
        )
      })}
      {!sessions.length && <Card heading={scheduled ? 'Rest'
        : day >= track.activation_date && day < track.plan.raceDate ? 'Unplanned' : 'Outside plan'} />}
      <OutsideActivitySlot {...props} />
    </div>
  )
}
