import type { ScheduleCatalog } from './schedule'

// The v1 file supplies the actual round count and running flag. Mixed
// stations can involve lifting, so even the short variants exclude away days.
const originals = [
  { id: 'practice', maxRounds: 4, lifting: true },
  { id: 'practice-extended', maxRounds: 8, lifting: true },
  { id: 'simulation', maxRounds: 8, lifting: true },
] as const satisfies ScheduleCatalog['hybrid']

// A selected duration is a trusted content ID. Preserve the unsuffixed
// IDs and never derive a duration by parsing arbitrary imported names.
export const practiceCatalog = originals.flatMap(recipe =>
  ([undefined, 30, 45, 60] as const).map(minutes => ({
    ...recipe, baseId: recipe.id, minutes,
    id: minutes ? recipe.id + '-' + minutes : recipe.id,
  })),
)
