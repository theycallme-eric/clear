import bench from './recipes-bench.json'
import catalog from './recipes-catalog.json'
import barbell from './recipes-barbell.json'
import type { PreparedPlan, ScheduleCatalog } from './schedule'

type Component = PreparedPlan['days'][number]['components'][number]
type Assignment = Pick<Extract<Component, { sessionKind: 'strength' }>,
  'strengthId' | 'focus' | 'variant' | 'chosenMinutes' | 'doseOverrides'>

type Movement = {
  name: string
  sets: number
  reps: string
  rest: string
  equipment: string
  note: string
  exercise_id?: string | null
  equipmentOptions?: string[]
  kind?: string
  modifier?: string
  requiresBench?: boolean
  authoredName?: string
  setup?: string
}

type BoundMovement = Movement & {
  exercise_id: string
  equipmentOptions: string[]
  authoredName: string
}

export type Prescription<M extends Movement = Movement> = {
  id: string
  contentRevision: string
  family: string
  variant: string
  targetMinutes: number
  title: string
  main: M[]
  accessories: M[]
  arms: M[]
  core: M
  optionalPractice: { name: string, prescription: string, optional: boolean } | null
  doseOverrides?: Assignment['doseOverrides']
}

// The reviewed bench snapshot incorporates migration 033 at authoring time.
// Keep both gallery archives verbatim, including their original unbound rows.
const current: Prescription<BoundMovement>[] = bench
const archive: Prescription[] = [...catalog, ...barbell]
// Prepared plans still identify the source catalog. New prescriptions have
// their own revision so an existing completion never gains the new dose.
export const strengthRevision = 'draft-2026-12-21-bench'
export const effectiveStrengthRevision = 'draft-2026-12-21-bench-5x5'

type StrengthEntry = ScheduleCatalog['strength'][number] & { minutes: Assignment['chosenMinutes'] }
export const strengthCatalog: readonly StrengthEntry[] = current.map(recipe => ({
  id: recipe.id,
  focus: recipe.family as Assignment['focus'],
  variant: recipe.variant as Assignment['variant'],
  minutes: recipe.targetMinutes as Assignment['chosenMinutes'],
  maxSets: Math.max(...recipe.main.map(row => row.sets)),
}))

function prescribe<M extends Movement>(recipe: Prescription<M> | undefined, dose?: Assignment['doseOverrides']) {
  if (!recipe) return
  const result = structuredClone(recipe)
  if (dose) {
    result.doseOverrides = { ...dose }
    const cap = dose.mainSetsCap
    if (cap !== undefined) {
      for (const row of result.main) row.sets = Math.min(row.sets, cap)
    }
    if (dose.omitOptionalPractice) result.optionalPractice = null
  }
  return result
}

function fiveByFive(recipe: Prescription<BoundMovement> | undefined, dose?: Assignment['doseOverrides']) {
  const workout = prescribe(recipe, dose)
  if (!workout) return
  // In the reviewed bench recipes the first main slot is the designated
  // barbell lift. Preparation is separate and only this slot overrides caps.
  workout.contentRevision = effectiveStrengthRevision
  workout.main[0].sets = 5
  workout.main[0].reps = '5'
  return workout
}

export function assignedWorkout(assignment: Assignment) {
  return fiveByFive(current.find(recipe =>
    recipe.contentRevision === strengthRevision && recipe.id === assignment.strengthId &&
    recipe.family === assignment.focus && recipe.variant === assignment.variant &&
    recipe.targetMinutes === assignment.chosenMinutes
  ), assignment.doseOverrides)
}

// A partial record cannot silently acquire today's prescription.
export function performedWorkout(saved: {
  contentId: string | undefined
  contentRevision: string | undefined
  doseOverrides?: Assignment['doseOverrides']
}) {
  if (!saved.contentId || !saved.contentRevision) return
  if (saved.contentRevision === effectiveStrengthRevision) {
    return fiveByFive(current.find(recipe =>
      recipe.contentRevision === strengthRevision && recipe.id === saved.contentId
    ), saved.doseOverrides)
  }
  const source: Prescription[] = saved.contentRevision === strengthRevision ? current : archive
  return prescribe(source.find(recipe =>
    recipe.id === saved.contentId && recipe.contentRevision === saved.contentRevision
  ), saved.doseOverrides)
}
