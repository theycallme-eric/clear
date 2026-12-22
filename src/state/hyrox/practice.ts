import type { ScheduleCatalog } from './schedule'

// Upper bounds for the v1 file vocabulary. The file must supply the actual
// count and running flag. Mixed stations can involve lifting, so exclude away days.
export const practiceCatalog = [
  { id: 'practice', maxRounds: 4, lifting: true },
  { id: 'practice-extended', maxRounds: 8, lifting: true },
  { id: 'simulation', maxRounds: 8, lifting: true },
] as const satisfies ScheduleCatalog['hybrid']
