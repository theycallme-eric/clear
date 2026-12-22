import { countdown, localToday, parsePreparedPlan, projectSchedule, type PreparedPlan } from '../../state/hyrox/schedule'
import { hyroxCivilDateSchema, type HyroxActivity, type HyroxTrack } from '../../state/schemas'
import { addDays } from '../../ui/hyrox/flexible-plan-model'
import { catalog } from './access'

// Find a date boundary, not a 24-hour timer. An offset transition can also
// skip midnight in the track's time zone.
export function nextLocalDay(now: Date, zone: string) {
  const today = localToday(now, zone)
  let low = now.getTime()
  let high = low + 36 * 3600000
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2)
    if (localToday(new Date(mid), zone) === today) low = mid
    else high = mid
  }
  return high
}

export interface SettingsDraft {
  raceDate: string
  goal: string
  shared: readonly string[]
}

export function settingsDraft({ plan }: HyroxTrack): SettingsDraft {
  return { raceDate: plan.raceDate, goal: plan.goal ?? '', shared: plan.days.filter(d => d.shared).map(d => d.date) }
}

type Credit = Pick<HyroxActivity, 'track_id' | 'component_id' | 'voided'>

export function reviewSettings(
  track: HyroxTrack, draft: SettingsDraft, today: string, activities: readonly Credit[],
): PreparedPlan | string {
  const { raceDate, goal, shared } = draft
  const { plan, activation_date: start } = track
  if (today > plan.raceDate) return 'Preparation ended. Your history is still available.'
  if (track.paused) return 'Track paused. Resume before changing your plan.'
  if (!hyroxCivilDateSchema.safeParse(raceDate).success) return 'Choose a valid race date.'
  if (raceDate < today || raceDate < start) return 'Choose today or a later race date within your track.'
  if (goal && (!goal.trim() || goal.length > 20000)) return 'Enter a goal of up to 20,000 characters or clear the field.'
  if (plan.lateEntryDates?.some(date => date > raceDate)) return 'Keep the race on or after every allowed late entry date.'

  const previous = plan.days.at(-1)!
  const event = previous.components[0]
  const changingRace = raceDate !== plan.raceDate
  if (changingRace && activities.some(a => a.track_id === track.id && a.component_id === event.id && !a.voided)) {
    return 'The race is already recorded. Keep its saved date.'
  }
  const remaining = new Set(shared)
  const anchors = new Map(plan.anchors?.map(a => [a.componentId, a.date]))
  const days: PreparedPlan['days'] = []
  for (const day of plan.days.slice(0, -1)) {
    if (day.date >= raceDate) {
      if (day.components.length) return 'The session on ' + day.date + ' needs its own day before the race.'
      continue
    }
    const anchor = remaining.delete(day.date)
    if (anchor === !!day.shared) {
      days.push(day)
      continue
    }
    if (day.date < start || day.date < today) return 'Keep past anchors unchanged.'
    if (!day.components.length) return 'Choose a session day for each shared anchor.'
    if (day.components.some(c => c.originalScheduledDate && c.originalScheduledDate !== day.date)) {
      return 'A moved session cannot become a shared anchor. Choose its original day.'
    }
    for (const component of day.components) {
      if (anchor) anchors.set(component.id, day.date)
      else anchors.delete(component.id)
    }
    days.push({ ...day, shared: anchor })
  }
  if (remaining.delete(previous.date) !== !!previous.shared || remaining.size) {
    return 'Choose only existing training days for shared anchors.'
  }

  // The persisted v1 contract requires consecutive dates. No activity,
  // rest prescription or inferred taper is authored in the uncovered gap.
  const gap = countdown(previous.date, raceDate)
  const empty = { date: previous.date, components: [], availableFor: [] }
  if (gap > 0 && gap * JSON.stringify(empty).length > 3 * 1024 * 1024) {
    return 'Choose a closer race date. The added coverage exceeds the 3 MB schedule limit.'
  }
  for (let i = 0; i < gap; i++) {
    const away = i === 0 && previous.away !== undefined ? { away: previous.away } : {}
    days.push({ ...empty, ...away, date: addDays(previous.date, i) })
  }
  if (changingRace) {
    if (previous.shared) anchors.set(event.id, raceDate)
    const target = plan.days.find(d => d.date === raceDate)
    const race = event.originalScheduledDate ? { ...event, originalScheduledDate: raceDate } : event
    days.push({ ...target, date: raceDate, ...(previous.shared && { shared: true }), components: [race] })
  } else days.push(previous)

  const proposal = { ...plan, days, raceDate }
  if (goal) proposal.goal = goal
  else delete proposal.goal
  if (anchors.size || plan.anchors) {
    proposal.anchors = Array.from(anchors, ([componentId, date]) => ({ componentId, date }))
  }
  try {
    const parsed = parsePreparedPlan(JSON.stringify(proposal), catalog)
    projectSchedule(parsed, start)
    return parsed
  } catch {
    return 'Check shared anchors and coverage. Keep original session dates within the plan.'
  }
}
