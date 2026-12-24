import type { HyroxActivityMutation } from '../../state/schemas'
import type { SessionSlotProps } from './DaySlots'

type Entry = Pick<SessionSlotProps, 'owner' | 'track' | 'component' | 'activities' | 'credit' | 'day'>

export function completionRequest(
  { owner, track, component, activities, credit, day }: Entry, title: string, performedDate = day,
): Extract<HyroxActivityMutation, { action: 'record' | 'restore' | 'void' }> {
  if (track.user_id !== owner ||
    !track.plan.days.some(d => d.components.some(c => c.id === component.id)) ||
    (credit && (credit.user_id !== owner || credit.track_id !== track.id || credit.component_id !== component.id || credit.voided))) {
    throw Error('Invalid activity occurrence.')
  }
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
  return {
    ...intent, action: 'record', id: crypto.randomUUID(),
    link: { source: 'planned', trackId: track.id, trackRevision: track.revision, componentId: component.id },
    actual: {
      title, date: performedDate, modality: component.kind === 'run' ? 'run' : component.sessionKind,
      observations: {},
    },
  }
}
