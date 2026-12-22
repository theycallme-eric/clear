import { parsePreparedPlan } from '../../state/hyrox/schedule'
import type { HyroxActivity, HyroxActivityMutation, HyroxTrack } from '../../state/schemas'
import { catalog } from './access'
import type { ScheduledComponent } from './calendar'

export interface Entry {
  component: ScheduledComponent
  date: string
  added?: boolean
}
export interface Draft {
  entries: Entry[]
  voids: HyroxActivity[]
}

export function credit(records: readonly HyroxActivity[], track: HyroxTrack, id: string) {
  return records.find(a => !a.voided && a.user_id === track.user_id && a.track_id === track.id && a.component_id === id)
}

export function planChange(track: HyroxTrack, day: string, draft: Draft) {
  const plan = structuredClone(track.plan)
  const source = plan.days.find(d => d.date === day)
  if (!source || day < track.activation_date || day >= plan.raceDate || track.paused) return 'Choose an active training date.'
  source.components = []
  for (const { date, component, added } of draft.entries) {
    const target = plan.days.find(d => d.date === date)
    if (!target || date < track.activation_date || date >= plan.raceDate) return 'Choose a date within the active training plan.'
    if (target.components.some(c => c.kind === component.kind)) return 'That date already has a planned ' +
      (component.kind === 'run' ? 'run.' : 'workout.')
    if (added || date !== day) {
      if (target.shared || (target.availableFor && !target.availableFor.includes(component.kind))) {
        return 'That date is unavailable for this session.'
      }
    }
    if (date !== day && source.shared) {
      plan.anchors = plan.anchors?.filter(a => a.componentId !== component.id)
    }
    target.components.push(date === day ? component :
      { ...component, originalScheduledDate: component.originalScheduledDate ?? day })
  }
  if (!source.components.length) {
    delete source.shared
    if (!source.availableFor?.length) delete source.availableFor
  }
  try {
    return parsePreparedPlan(JSON.stringify(plan), catalog)
  } catch {
    return 'Check run details, lifting availability and strength dose limits.'
  }
}

export function prepare(track: HyroxTrack, day: string, draft: Draft, mutationId: string): HyroxActivityMutation | string {
  const userId = track.user_id
  const separate = draft.voids.find(a => !a.track_id)
  if (separate) return { action: 'void', mutationId, userId, id: separate.id, revision: separate.revision }
  const plan = planChange(track, day, draft)
  if (typeof plan === 'string') return plan
  return { action: 'edit', mutationId, userId, plan, trackId: track.id, trackRevision: track.revision,
    voids: draft.voids.map(({ id, revision }) => ({ id, revision })) }
}

export function split(track: HyroxTrack, day: string, draft: Draft, records: readonly HyroxActivity[]) {
  const source = track.plan.days.find(d => d.date === day)
  if (source?.shared || source?.components.length !== 2 || draft.entries.some(e => e.date !== day) ||
    !source.components.some(c => c.kind === 'workout' && c.sessionKind === 'strength')) return
  for (const kind of ['run', 'workout']) {
    const entry = draft.entries.find(e => e.component.kind === kind)
    if (!entry || (entry.component.kind === 'run' && entry.component.group)) continue
    const linked = credit(records, track, entry.component.id)
    if (linked && !draft.voids.includes(linked)) continue
    const rest = track.plan.days.filter(d => !d.components.length && d.date >= track.activation_date)
    for (const target of [...rest.filter(d => d.date > day), ...rest.filter(d => d.date < day).reverse()]) {
      const entries = draft.entries.map(e => e === entry ? { ...e, date: target.date } : e)
      if (typeof planChange(track, day, { ...draft, entries }) !== 'string') return entries
    }
  }
}
