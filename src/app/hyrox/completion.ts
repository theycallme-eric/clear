import { assignedWorkout } from '../../state/hyrox/recipes'
import type { QueryClient } from '../../state/query'
import type { HyroxActivityMutation } from '../../state/schemas'
import { loadActivities } from './activity-access'
import type { SessionSlotProps } from './DaySlots'

type Entry = Pick<SessionSlotProps, 'owner' | 'track' | 'component' | 'activities' | 'credit' | 'day'>

export function completionRequest(
  { owner, track, component, activities, credit, day }: Entry, title: string,
): Extract<HyroxActivityMutation, { action: 'record' | 'restore' | 'void' }> {
  const intent = { userId: owner, mutationId: crypto.randomUUID() }
  if (credit) return { ...intent, action: 'void', id: credit.id, revision: credit.revision }

  // Both components come through the same strict schema in declaration order.
  // Never transplant observed data onto a new assignment after a plan edit.
  const saved = [...activities].reverse().find(row =>
    row.user_id === owner && row.track_id === track.id && row.component_id === component.id &&
    row.voided && row.planned?.source === 'planned' && row.planned.date === day &&
    row.planned.contentRevision === track.plan.contentRevision &&
    JSON.stringify(row.planned.component) === JSON.stringify(component))
  if (saved) return { ...intent, action: 'restore', id: saved.id, revision: saved.revision }
  let recipe
  if (component.kind === 'workout' && component.sessionKind === 'strength') {
    const workout = assignedWorkout(component)
    if (workout) recipe = {
      id: workout.id, contentRevision: workout.contentRevision, plannedMinutes: component.chosenMinutes,
    }
  }
  return {
    ...intent, action: 'record', id: crypto.randomUUID(),
    link: { source: 'planned', trackId: track.id, trackRevision: track.revision, componentId: component.id },
    actual: {
      title, date: day, modality: component.kind === 'run' ? 'run' : component.sessionKind,
      ...(recipe && { recipe }),
      observations: {},
    },
  }
}

// Keep Day mounted while reading back the authoritative heads. If another
// slot refreshed during this read, never publish the older response over it.
export async function refreshCompletion(client: QueryClient, owner: string) {
  const key = 'hyrox-activities:' + owner
  for (;;) {
    const before = client.getState(key)
    if (before.status !== 'ready') return
    const result = await loadActivities(owner)
    if (!result.ok) return
    if (client.getState(key) !== before) continue
    client.setData(key, result.value)
    return result.value
  }
}
