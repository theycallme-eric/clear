import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { assignedWorkout, performedWorkout, strengthCatalog } from '../state/hyrox/recipes'

// Reviewed against movement-bindings.json by authored identity, including the
// two substitutions from migration 033. Display names come from workouts.json.
const bindings: Record<string, [string, string, string[], string, boolean, string]> = {
  "Barbell bench press": ["bench-press", "barbell, bench", ["barbell"], "", true, "Barbell bench press"],
  "Cable row": ["cable-rows", "cable machine", ["cable_machine"], "", false, "Cable row"],
  "Standing dumbbell strict press": ["strict-press", "dumbbells", ["dumbbells"], "", false, "Standing dumbbell shoulder press"],
  "Kneeling high-cable lat pulldown": ["lat-pulldown", "cable machine", ["cable_machine"], "kneeling-high-cable", false, "Kneeling high-cable pulldown"],
  "Dead bug": ["dead-bugs", "mat", ["bodyweight"], "", false, "Dead bug"],
  "Dumbbell curl": ["bicep-curls", "dumbbells", ["dumbbells"], "", false, "Dumbbell curl"],
  "Cable pressdown": ["tricep-cable-pulldowns", "cable machine", ["cable_machine"], "", false, "Cable pressdown"],
  "Standing barbell strict press": ["strict-press", "barbell, squat rack", ["barbell"], "", false, "Standing barbell overhead press"],
  "Neutral-grip dumbbell bench press": ["bench-press", "dumbbells, bench", ["dumbbells"], "neutral-grip", true, "Neutral-grip dumbbell bench press"],
  "Three-point dumbbell row": ["three-point-row", "dumbbells, bench", ["dumbbells"], "", true, "Three-point dumbbell row"],
  "Pallof press": ["pallof-press", "cable machine", ["cable_machine"], "", false, "Pallof press"],
  "Hammer curl": ["hammer-curls", "dumbbells", ["dumbbells"], "", false, "Hammer curl"],
  "Bent-over barbell row": ["barbell-row", "barbell", ["barbell"], "", false, "Barbell row"],
  "Dumbbell bench press": ["bench-press", "dumbbells, bench", ["dumbbells"], "", true, "Dumbbell bench press"],
  "High-cable lat pulldown": ["lat-pulldown", "cable machine", ["cable_machine"], "high-cable", false, "High-cable pulldown"],
  "Side plank": ["side-plank", "mat", ["bodyweight"], "", false, "Side plank"],
  "Front squat": ["front-squat", "barbell, squat rack", ["barbell"], "", false, "Front squat"],
  "Dumbbell RDL": ["rdl", "dumbbells", ["dumbbells"], "", false, "Dumbbell Romanian deadlift"],
  "Reverse lunge": ["reverse-lunges", "bodyweight or dumbbells", ["bodyweight", "dumbbells"], "", false, "Reverse lunge"],
  "Supported calf raise": ["supported-calf-raise", "bodyweight", ["bodyweight"], "", false, "Supported calf raise"],
  "Barbell deadlift": ["deadlift", "barbell", ["barbell"], "", false, "Barbell deadlift"],
  "Dumbbell reverse lunge": ["reverse-lunges", "dumbbells", ["dumbbells"], "", false, "Dumbbell reverse lunge"],
  "Goblet squat": ["goblet-squat", "dumbbell or kettlebell", ["dumbbells", "kettlebells"], "", false, "Goblet squat"],
  "Bird dog": ["bird-dogs", "mat", ["bodyweight"], "", false, "Bird dog"],
  "Paused front squat": ["front-squat", "barbell, squat rack", ["barbell"], "paused", false, "Paused front squat"],
  "Dumbbell deadlift": ["deadlift", "dumbbells", ["dumbbells"], "", false, "Dumbbell deadlift"],
  "Dumbbell split squat": ["split-squat", "dumbbells", ["dumbbells"], "", false, "Dumbbell split squat"],
  "One-arm cable row": ["cable-rows", "cable machine", ["cable_machine"], "one-arm", false, "One-arm cable row"],
}

// Each row lists main, accessories, optional arm pair's curl, then core.
// The last two main movements in full-body sessions stay at two sets.
const templates = [
  ['upper', 'A', ['Barbell bench press', 'Cable row'], ['Standing dumbbell strict press', 'Kneeling high-cable lat pulldown'], 'Dumbbell curl', 'Dead bug'],
  ['upper', 'B', ['Standing barbell strict press', 'Kneeling high-cable lat pulldown'], ['Neutral-grip dumbbell bench press', 'Three-point dumbbell row'], 'Hammer curl', 'Pallof press'],
  ['upper', 'C', ['Bent-over barbell row', 'Dumbbell bench press'], ['Standing dumbbell strict press', 'High-cable lat pulldown'], 'Dumbbell curl', 'Side plank'],
  ['lower', 'A', ['Front squat', 'Dumbbell RDL'], ['Reverse lunge', 'Supported calf raise'], '', 'Pallof press'],
  ['lower', 'B', ['Barbell deadlift', 'Dumbbell reverse lunge'], ['Goblet squat', 'Supported calf raise'], '', 'Bird dog'],
  ['lower', 'C', ['Paused front squat', 'Dumbbell deadlift'], ['Goblet squat', 'Supported calf raise'], '', 'Side plank'],
  ['full_body', 'A', ['Front squat', 'Dumbbell bench press', 'Dumbbell RDL', 'Cable row'], ['Supported calf raise'], 'Dumbbell curl', 'Dead bug'],
  ['full_body', 'B', ['Barbell deadlift', 'Neutral-grip dumbbell bench press', 'Reverse lunge', 'Kneeling high-cable lat pulldown'], ['Supported calf raise'], 'Hammer curl', 'Pallof press'],
  ['full_body', 'C', ['Standing barbell strict press', 'Dumbbell split squat', 'Dumbbell deadlift', 'One-arm cable row'], ['Supported calf raise'], 'Dumbbell curl', 'Side plank'],
] as const

const revision = 'draft-2026-12-21-bench'
const seed = readFileSync('supabase/seed/010_exercise_definitions.sql', 'utf8')

describe('HYROX recipes', () => {
  for (const [focus, variant, main, accessories, curl, core] of templates) {
    for (const minutes of [30, 45, 60] as const) {
      const id = ['HXS', focus.toUpperCase(), variant, minutes].join('-')
      it('matches each original prescribed position of ' + id, () => {
        const workout = performedWorkout({ contentId: id, contentRevision: revision })!
        expect(workout).toMatchObject({ id, contentRevision: revision, family: focus, variant, targetMinutes: minutes })
        expect(strengthCatalog).toContainEqual({ id, focus, variant, minutes, maxSets: minutes === 30 ? 2 : 3 })
        const arms = curl && (minutes === 60 || (minutes === 45 && focus === 'upper')) ? [curl, 'Cable pressdown'] : []
        const rows = [...workout.main, ...workout.accessories, ...workout.arms, workout.core]
        expect([workout.main.length, workout.accessories.length, workout.arms.length]).toEqual([main.length, accessories.length, arms.length])
        expect(workout.main[0].equipmentOptions).toEqual(['barbell'])
        expect(JSON.stringify(workout)).not.toMatch(/localDefinitionId|gapId|hyrox:|floor press|\d\s*(?:kg|lbs?)\b/i)
        const names = [...main, ...accessories, ...arms, core]
        for (const [i, name] of names.entries()) {
          const row = rows[i]
          const [exercise_id, equipment, equipmentOptions, modifier, requiresBench, authoredName] = bindings[name]
          const definition = seed.split('\n').find(line => line.trim().startsWith("('" + exercise_id + "', ") && line.includes('array['))!
          for (const option of equipmentOptions) {
            if (exercise_id === 'deadlift' && option === 'dumbbells') {
              expect(seed).toContain("equipment_options = array_append(equipment_options, 'dumbbells')")
              expect(row.note).toMatch(/two dumbbells.*dead stop/)
            } else expect(definition.split('array[')[1].split(']')[0]).toContain("'" + option + "'")
          }
          const sets = i < main.length ? (minutes === 30 || i >= 2 ? 2 : 3)
            : arms.includes(name) ? (minutes === 45 ? 1 : 2) : minutes === 30 ? 1 : 2
          const rest = i === 0 ? '2–3 minutes, longer if needed' : i < main.length ? '90–120 seconds, longer if needed'
            : i < main.length + accessories.length ? '45–75 seconds, longer if needed' : '45–60 seconds'
          const reps = i === 0 ? (exercise_id === 'barbell-row' ? '6–8' : '5')
            : /lunge|split squat|Dead bug|Bird dog/.test(name) ? '6–8 per side'
            : /Three-point|One-arm/.test(name) ? '8–12 per side'
            : name === 'Side plank' ? '20–30 seconds per side'
            : name === 'Pallof press' ? '8–10 per side'
            : /RDL|deadlift|Goblet/.test(name) ? '8–10'
            : arms.includes(name) || name === 'Supported calf raise' ? '10–15'
            : focus === 'full_body' && requiresBench ? '6–10' : '8–12'
          expect(row).toMatchObject({ name, authoredName, exercise_id, equipment, equipmentOptions, sets, reps, rest, kind: modifier ? 'modified' : 'direct' })
          expect(row.modifier ?? '').toBe(modifier)
          expect(row.requiresBench ?? false).toBe(requiresBench)
        }
        if (minutes !== 60) expect(workout.optionalPractice).toBeNull()
        else expect(workout.optionalPractice).toMatchObject({
          optional: true, name: focus === 'upper' ? 'Easy carry or unloaded shoulder/row technique'
            : focus === 'lower' ? 'Unloaded squat/hinge technique and comfortable mobility' : "Dumbbell/kettlebell farmer's carry",
          prescription: focus === 'full_body' ? '2–3 × 20–30 seconds, walking with control' : 'Up to 5 minutes, easy practice',
        })
        const assigned = assignedWorkout({ focus, variant, chosenMinutes: minutes, strengthId: id })!
        expect(performedWorkout({ contentId: id, contentRevision: assigned.contentRevision })).toEqual(assigned)
      })
    }
  }

  it('covers all 162 required positions exactly once across 27 IDs', () => {
    expect(strengthCatalog).toHaveLength(27)
    const rows = strengthCatalog.flatMap(({ focus, variant, minutes, id }) => {
      const w = assignedWorkout({ focus, variant, chosenMinutes: minutes, strengthId: id })!
      return [...w.main, ...w.accessories, ...w.arms, w.core]
    })
    const calves = rows.filter(row => row.exercise_id === 'supported-calf-raise')
    const pulls = rows.filter(row => row.exercise_id === 'deadlift' && row.equipmentOptions.includes('dumbbells'))
    expect([rows.length, calves.length, pulls.length, rows.length - calves.length - pulls.length]).toEqual([162, 18, 6, 138])
  })

  it.each([
    ['draft-2026-12-21-barbell', 'f0d049ba2cd503ef4dd01fe92fb6340d482e0a05a115786f3e3965f655287fc9'],
    ['draft-2026-12-21-catalog', '130c89050017267876fb613c15732e70ae9b1a93be9a11a11acaf0d63329ab99'],
  ])('preserves all 27 original recipes from %s', (contentRevision, digest) => {
    // SHA-256 of JSON.stringify of each original gallery archive in source order.
    const archive = strengthCatalog.map(({ id }) => performedWorkout({ contentId: id, contentRevision }))
    expect(createHash('sha256').update(JSON.stringify(archive)).digest('hex')).toBe(digest)
  })

  it.each([revision, 'draft-2026-12-21-barbell', 'draft-2026-12-21-catalog'])('applies only the recorded dose at %s', contentRevision => {
    const saved = { contentId: 'HXS-FULL_BODY-A-60', contentRevision }
    const doseOverrides = { mainSetsCap: 1, omitOptionalPractice: true }
    const original = performedWorkout(saved)!
    const result = performedWorkout({ ...saved, doseOverrides })!
    expect(result).toEqual({ ...original, main: original.main.map(row => ({ ...row, sets: 1 })), optionalPractice: null, doseOverrides })
    expect(performedWorkout(saved)!.main[0].sets).toBe(3)
    expect(performedWorkout(saved)!.optionalPractice).toBeTruthy()
  })

  it('applies the current cap to main work only and keeps unmodified practice', () => {
    const assignment = { strengthId: 'HXS-FULL_BODY-A-60', focus: 'full_body', variant: 'A', chosenMinutes: 60 } as const
    const result = assignedWorkout({ ...assignment, doseOverrides: { mainSetsCap: 1 } })!
    expect(result.main.map(m => m.sets)).toEqual([5, 1, 1, 1])
    expect([...result.accessories, ...result.arms, result.core].map(m => m.sets)).toEqual([2, 2, 2, 2])
    expect(result.optionalPractice).toBeTruthy()
    expect(assignedWorkout(assignment)!.main.map(m => m.sets)).toEqual([5, 3, 2, 2])
  })

  it('rejects mismatches and missing or unknown historical identifiers without defaulting', () => {
    const contentId = 'HXS-UPPER-A-60'
    expect(assignedWorkout({ strengthId: contentId, focus: 'lower', variant: 'A', chosenMinutes: 60 })).toBeUndefined()
    expect(performedWorkout({ contentId, contentRevision: 'unknown' })).toBeUndefined()
    expect(performedWorkout({ contentId, contentRevision: undefined })).toBeUndefined()
    expect(performedWorkout({ contentId: undefined, contentRevision: 'draft-2026-12-21-catalog' })).toBeUndefined()
    expect(performedWorkout({ contentId: 'unknown', contentRevision: revision })).toBeUndefined()
  })
})
