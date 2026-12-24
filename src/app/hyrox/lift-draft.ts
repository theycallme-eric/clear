import { replaceStrengthDetails, type HyroxMovement } from '../../state/hyrox/movement-data'
import type { Prescription } from '../../state/hyrox/recipes'
import bench from '../../state/hyrox/recipes-bench.json'
import type { HyroxActual } from '../../state/schemas'
import { draftOf, parseDetails, reconcile, type Draft } from './details'
import { displayTime, editedSeconds } from './log-time'

type Identity = Pick<HyroxMovement, 'exerciseId' | 'exercise' | 'equipment' | 'modifier' | 'variant'>
export interface LiftRow {
  movement: Identity
  saved?: HyroxMovement
  target?: number
  archived?: boolean
  prescription?: string
  extra: boolean
  sets: string
  weight: string
  // Draft only. Keep the exact text from before a unit switch until the next edit.
  originalWeight?: string
  unit: 'lb' | 'kg'
  basis: HyroxMovement['basis']
  suggested?: boolean
}

export interface LiftDraft extends Draft {
  modality: 'strength'
  time: string
  effort: NonNullable<HyroxActual['observations']['effort']> | null
  rows: LiftRow[]
}

export function movementKey(m: Identity) {
  return JSON.stringify([m.exerciseId, m.equipment, m.modifier, m.variant])
}

function movements(recipe: Prescription) {
  return [...recipe.main, ...recipe.accessories, ...recipe.arms, recipe.core]
}

function identity(m: Prescription['main'][number]): Identity | undefined {
  if (m.exercise_id) return {
    exerciseId: m.exercise_id, exercise: m.name, equipment: m.equipment,
    ...(m.modifier && { modifier: m.modifier }),
  }
}

// Only catalog-bound rows can create new observations. A name is never an ID.
export const liftCatalog = [...new Map(bench.flatMap(movements).flatMap(m => {
  const item = identity(m)
  return item ? [[movementKey(item), item] as const] : []
})).values()].sort((a, b) => a.exercise.localeCompare(b.exercise))

export function liftRow(movement: Identity, saved?: HyroxMovement): LiftRow {
  const equipment = movement.equipment
  const basis = /^(bodyweight|mat)$/.test(equipment) ? undefined
    : equipment.includes('dumbbells') ? 'per hand' : 'total'
  return {
    movement, saved, extra: true, prescription: saved?.prescribed?.text,
    sets: String(saved?.sets ?? ''), weight: String(saved?.load ?? ''),
    unit: saved?.unit ?? 'lb', basis: saved?.basis ?? basis,
  }
}

function snapshot({ exercise, exerciseId, equipment, variant, modifier }: HyroxMovement): Identity {
  return { exercise, exerciseId, equipment, ...(variant && { variant }), ...(modifier && { modifier }) }
}

export function liftDraft(actual: HyroxActual, recipe?: Prescription): LiftDraft {
  const draft = draftOf(actual)
  const remaining = [...(actual.observations.movements ?? [])]
  const rows = (recipe ? movements(recipe) : []).flatMap(m => {
    const item = identity(m)
    if (!item) return [{
      ...liftRow({ exercise: m.name, exerciseId: '', equipment: m.equipment }),
      extra: false, archived: true, target: m.sets, prescription: m.reps,
    }]
    const index = remaining.findIndex(row => movementKey(row) === movementKey(item))
    const saved = index < 0 ? undefined : remaining.splice(index, 1)[0]
    return [{ ...liftRow(saved ? snapshot(saved) : item, saved), extra: false,
      target: m.sets, prescription: saved?.prescribed?.text ?? m.reps }]
  })
  return {
    ...draft, modality: 'strength', time: displayTime(draft.elapsed), effort: actual.observations.effort ?? null,
    rows: [...rows, ...remaining.map(saved => liftRow(snapshot(saved), saved))],
  }
}

export function validLiftWeight(weight: string) {
  return /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(weight) && Number.isFinite(+weight) && +weight > 0
}

function confirmed(row: LiftRow): HyroxMovement[] {
  const { movement, sets, weight, unit, basis, prescription } = row
  if (row.archived || (!sets && !weight)) return []
  // Summary-only corrections must retain an older observation verbatim,
  // including an absent prescribed snapshot and its original unit.
  const saved = row.saved
  if (saved && sets === String(saved.sets ?? '') && weight === String(saved.load ?? '') &&
      (!weight || unit === saved.unit)) return [saved]
  if (sets && (!/^\d+$/.test(sets) || !Number.isSafeInteger(+sets) || +sets <= 0)) {
    throw Error(movement.exercise + ' needs a positive whole number of sets.')
  }
  if (weight && (!validLiftWeight(weight) || !basis)) {
    throw Error('Enter a positive weight for ' + movement.exercise + '.')
  }
  return [{
    ...movement, ...(sets && { sets: +sets }), ...(weight && { load: +weight, unit, basis }),
    ...(prescription && { prescribed: { text: prescription, assumed: true } }),
  }]
}

export function liftDetails(actual: HyroxActual, draft: LiftDraft) {
  const summary = parseDetails(actual, { ...draft, elapsed: editedSeconds(draft) })
  const movements = draft.rows.flatMap(confirmed)
  return replaceStrengthDetails(summary, {
    recipe: actual.recipe, ...(draft.effort && { effort: draft.effort }), ...(movements.length && { movements }),
  })
}

export function rebaseLift(base: HyroxActual, draft: LiftDraft, latest: HyroxActual, recipe?: Prescription) {
  const { next, conflicts } = reconcile(base, { ...draft, elapsed: editedSeconds(draft) }, latest)
  const original = liftDraft(base, recipe)
  const updated = liftDraft(latest, recipe)
  const rebased = { ...updated, ...next, time: displayTime(next.elapsed) }
  // Keep the reviewed list together. Require explicit review before replacing concurrent edits.
  for (const field of ['effort', 'rows'] as const) {
    const before = JSON.stringify(original[field])
    const edited = JSON.stringify(draft[field])
    const current = JSON.stringify(updated[field])
    if (edited === before) continue
    if (current !== before && current !== edited) conflicts.push(field === 'rows' ? 'movement details' : field)
    Object.assign(rebased, { [field]: draft[field] })
  }
  return { rebased, conflicts }
}
