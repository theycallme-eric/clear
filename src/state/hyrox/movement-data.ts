import type { HyroxActivityMutation, HyroxActual } from '../schemas'

export type { HyroxMovement } from '../schemas'

type Correction = Extract<HyroxActivityMutation, { action: 'correct' }>['actual']
type StrengthDetails = Pick<HyroxActual, 'recipe'> &
  Pick<HyroxActual['observations'], 'effort' | 'movements'>

// Opt in only from a full strength editor. Replace the reviewed strength
// fields together, preserving legacy free text and summary measurements.
// The caller may add summaryVersion: 2 when also replacing the summary.
export function replaceStrengthDetails(actual: HyroxActual, details: StrengthDetails): Correction {
  if (actual.modality !== 'strength') throw new Error('Strength session required')
  const { recipe, ...fields } = details
  const observations = { ...actual.observations }
  delete observations.effort
  delete observations.movements
  const replacement: Correction = { ...actual, strengthVersion: 1, observations: { ...observations, ...fields } }
  if (recipe) replacement.recipe = recipe
  else delete replacement.recipe
  return replacement
}
