import { practiceCatalog } from '../../state/hyrox/practice'
import { performedWorkout, strengthCatalog } from '../../state/hyrox/recipes'
import type { HyroxActivity } from '../../state/schemas'
import type { ScheduledComponent } from './calendar'

type Hybrid = Extract<ScheduledComponent, { sessionKind: 'hybrid' }>
type Strength = Extract<ScheduledComponent, { sessionKind: 'strength' }>
export type Adjustable = Strength | Hybrid
export type Minutes = Strength['chosenMinutes']

// Match the authored "For 30 minutes use at most 2" form, including its
// short forms. Keep the source count intact for a later duration change.
function roundCaps(modifier = '') {
  const caps = new Map<number, number>()
  const pattern = /\bfor\s+(30|45|60)(?:\s+minutes)?(?:\s+use)?\s+at\s+most\s+(\d+)\b(?![.,]\d)/gi
  for (const [, duration, count] of modifier.matchAll(pattern)) {
    const cap = Number(count)
    if (Number.isSafeInteger(cap) && cap > 0) {
      caps.set(Number(duration), Math.min(cap, caps.get(Number(duration)) ?? cap))
    }
  }
  return caps
}

export function practiceDose(component: Hybrid) {
  const recipe = practiceCatalog.find(r => r.id === component.hybridId)
  if (!recipe || component.roundsOrSegments > recipe.maxRounds) return
  const { minutes, baseId } = recipe
  const cap = minutes && roundCaps(component.modifier).get(minutes)
  const count = Math.min(component.roundsOrSegments, cap ?? component.roundsOrSegments)
  return { minutes, baseId, count }
}

export function durationChoice(component: Adjustable, minutes: Minutes): Adjustable | undefined {
  if (component.sessionKind === 'hybrid') {
    const source = practiceDose(component)
    if (!source || !roundCaps(component.modifier).has(minutes)) return
    const target = practiceCatalog.find(r => r.baseId === source.baseId && r.minutes === minutes)
    return target && { ...component, hybridId: target.id }
  }
  const target = strengthCatalog.find(r =>
    r.focus === component.focus && r.variant === component.variant && r.minutes === minutes)
  return target && { ...component, strengthId: target.id, chosenMinutes: minutes }
}

// The plan identifies the imported catalog. New checkoffs also name the
// effective recipe. Older activities retain their original dose and revision.
export function savedStrengthWorkout(row: HyroxActivity) {
  const saved = row.planned
  if (!saved && !row.track_id && row.actual.modality === 'strength' && row.actual.recipe) {
    const { id, contentRevision, plannedMinutes } = row.actual.recipe
    const workout = performedWorkout({ contentId: id, contentRevision })
    return workout?.targetMinutes === plannedMinutes ? workout : undefined
  }
  if (saved?.source !== 'planned' || row.actual.modality !== 'strength') return
  const component = saved.component
  if (component.kind !== 'workout' || component.sessionKind !== 'strength' ||
      saved.contentId !== component.strengthId) return
  const recipe = row.actual.recipe
  if (recipe && (recipe.id !== saved.contentId || recipe.plannedMinutes !== component.chosenMinutes)) return
  const workout = performedWorkout({
    contentId: saved.contentId, contentRevision: recipe?.contentRevision ?? saved.contentRevision,
    doseOverrides: saved.doseOverrides ?? component.doseOverrides,
  })
  if (workout?.variant !== component.variant || workout.family !== component.focus ||
      workout.targetMinutes !== component.chosenMinutes) return
  return workout
}
