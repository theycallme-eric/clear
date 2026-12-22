import { practiceCatalog } from '../../state/hyrox/practice'
import { strengthCatalog } from '../../state/hyrox/recipes'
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
  if (!target) return
  const cap = component.doseOverrides?.mainSetsCap
  const choice = { ...component, strengthId: target.id, chosenMinutes: minutes }
  // The schedule validator rejects a cap above the new recipe's largest set count.
  if (cap && cap > target.maxSets) {
    choice.doseOverrides = { ...component.doseOverrides, mainSetsCap: target.maxSets }
  }
  return choice
}
