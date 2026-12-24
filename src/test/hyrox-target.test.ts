import { describe, expect, it } from 'vitest'
import bench from '../state/hyrox/recipes-bench.json'
import { assignedWorkout, performedWorkout, strengthCatalog, strengthRevision } from '../state/hyrox/recipes'

// Estimate both ends of the written ranges. Allow 30 s setup per movement,
// 2 s per repetition, both sides, and full between-set rest. No rest ceiling
// is enforced on athletes. Optional practice is outside the required work.
function movementSeconds(row: { sets: number, reps: string, rest: string }, high: boolean) {
  function bound(text: string) {
    const [low, upper = low] = text.split(' ')[0].split('–').map(Number)
    return high ? upper : low
  }
  const active = bound(row.reps) * (row.reps.includes('seconds') ? 1 : 2)
  const sides = row.reps.includes('per side') ? 2 : 1
  const rest = bound(row.rest) * (row.rest.includes('minutes') ? 60 : 1)
  return 30 + row.sets * active * sides + (row.sets - 1) * rest
}

describe('HYROX effective strength targets', () => {
  for (const focus of ['upper', 'lower', 'full_body'] as const) {
    for (const variant of ['A', 'B', 'C'] as const) {
      for (const chosenMinutes of [30, 45, 60] as const) {
        const strengthId = ['HXS', focus.toUpperCase(), variant, chosenMinutes].join('-')
        it('changes only the designated working lift for ' + strengthId, () => {
          const source = structuredClone(bench.find(row => row.id === strengthId)!)
          const [primary, ...others] = source.main
          expect(primary.equipmentOptions).toEqual(['barbell'])
          if (focus === 'upper' && variant === 'C') expect(primary.exercise_id).toBe('barbell-row')
          for (const cap of [undefined, 1, 2, 3]) {
            const doseOverrides = cap ? { mainSetsCap: cap, omitOptionalPractice: true } : undefined
            const workout = assignedWorkout({ strengthId, focus, variant, chosenMinutes, doseOverrides })!
            expect(workout.contentRevision).not.toBe(strengthRevision)
            expect(workout).toStrictEqual({
              ...source,
              contentRevision: workout.contentRevision,
              main: [
                { ...primary, sets: 5, reps: '5' },
                ...others.map(row => ({ ...row, sets: cap ? Math.min(row.sets, cap) : row.sets })),
              ],
              ...(doseOverrides && { doseOverrides, optionalPractice: null }),
            })
            expect(performedWorkout({
              contentId: strengthId, contentRevision: workout.contentRevision, doseOverrides,
            })).toStrictEqual(workout)
          }
          expect(performedWorkout({ contentId: strengthId, contentRevision: strengthRevision })).toStrictEqual(source)
        })
      }
    }
  }

  it('keeps recorded work and the earlier capped row separate from the suggestion', () => {
    const saved = {
      contentId: 'HXS-UPPER-C-60', contentRevision: 'draft-2026-12-21-bench',
      doseOverrides: { mainSetsCap: 2 },
      actual: [{ reps: 8, kg: 40 }, { reps: 7, kg: 42 }, { reps: 6, kg: 42 }],
    }
    const before = structuredClone(saved)
    const suggestion = assignedWorkout({
      focus: 'upper', variant: 'C', chosenMinutes: 60, strengthId: saved.contentId, doseOverrides: saved.doseOverrides,
    })!
    expect(suggestion.main[0]).toMatchObject({ sets: 5, reps: '5' })
    expect(suggestion).not.toHaveProperty('actual')
    expect(performedWorkout(saved)?.main[0]).toMatchObject({ sets: 2, reps: '6–8' })
    expect(saved).toEqual(before)
  })

  it('estimates required work separately and flags longer full-body 30-minute scenarios', () => {
    const overruns = []
    for (const { id, focus, variant, minutes } of strengthCatalog) {
      const source = bench.find(row => row.id === id)!
      const workout = assignedWorkout({ strengthId: id, focus, variant, chosenMinutes: minutes })!
      const rows = [...workout.main, ...workout.accessories, ...workout.arms, workout.core]
      const fixed = (source.preparation.minutes + source.cooldown.minutes) * 60
      const seconds = (high: boolean) => rows.reduce((sum, row) => sum + movementSeconds(row, high), fixed)
      expect(seconds(false), id).toBeLessThanOrEqual(minutes * 60)
      if (seconds(true) > minutes * 60) overruns.push([id, seconds(true) - minutes * 60])
    }
    expect(overruns).toEqual([
      ['HXS-FULL_BODY-A-30', 60], ['HXS-FULL_BODY-B-30', 92], ['HXS-FULL_BODY-C-30', 160],
    ])
  })
})
