import { expect, it } from 'vitest'
import { createClearP2Scenario } from '../../e2e/support/clear-p2-scenarios'
import { performedWorkout, strengthCatalog, strengthRevision } from '../state/hyrox/recipes'
import { parsePreparedPlan } from '../state/hyrox/schedule'
import { hyroxActivityMutationSchema, hyroxActivitySchema, hyroxTrackSchema } from '../state/schemas'

it('starts empty, populated or with the scheduled run already linked', () => {
  const empty = createClearP2Scenario({ history: 'empty' })
  const sample = createClearP2Scenario()
  const linked = createClearP2Scenario({ history: 'linked' })
  const { track, today, plannedRun, pastRun, lift } = sample
  expect(empty.activities).toEqual([])
  expect(empty.track).toEqual(track)
  expect(sample.activities).toEqual([pastRun, lift])
  expect(linked.activities).toEqual([plannedRun, pastRun, lift])
  expect(hyroxTrackSchema.parse(track)).toEqual(track)
  expect(parsePreparedPlan(JSON.stringify(track.plan), {
    revision: strengthRevision, strength: strengthCatalog, hybrid: [],
  })).toEqual(track.plan)
  expect(hyroxActivitySchema.array().parse(linked.activities)).toEqual(linked.activities)
  expect(linked.activities.every(row => row.user_id === track.user_id)).toBe(true)
  const component = track.plan.days[0].components[0]
  expect(component).toMatchObject({ kind: 'run', targetKm: 5 })
  expect(plannedRun).toMatchObject({
    track_id: track.id, component_id: component.id, planned: { component, source: 'planned', date: today },
    actual: { date: today, modality: 'run', observations: {
      elapsedSeconds: 1510, distance: 5, distanceUnit: 'km', cadenceSpm: 172,
      paceSeconds: 302, paceUnit: 'km', hr: 145,
    } },
  })
  expect(pastRun).toMatchObject({
    revision: 2, planned: null, actual: { date: '2026-12-23', modality: 'run', observations: { hr: 148 } },
  })
})

it('pins dates and IDs for repeat consumers and separates parallel namespaces', () => {
  const sample = createClearP2Scenario()
  expect(sample.today).toBe('2026-12-24')
  expect(sample.lift.actual.date).toBe('2026-12-22')
  expect(sample.track.plan.raceDate).toBe('2026-12-25')
  expect(sample.track.id).toBe('e2e20002-0000-4000-8000-000000000001')
  const options = {
    namespace: 'fedcba987654', ownerId: '00000000-0000-4000-8000-fedcba987654', today: '2028-03-01',
  }
  const other = createClearP2Scenario(options)
  expect(createClearP2Scenario({ namespace: options.namespace }).track.id).toBe(other.track.id)
  expect(createClearP2Scenario({ ownerId: options.ownerId }).track.id).toBe(other.track.id)
  expect(other.track.user_id).toBe(options.ownerId)
  expect(other.track.activation_date).toBe(options.today)
  expect(other.pastRun.actual.date).toBe('2028-02-29')
  expect(other.track.plan.raceDate).toBe('2028-03-02')
  const ids = [sample, other].flatMap(s => [
    s.track.user_id, s.track.id, s.plannedRun.id, s.pastRun.id, s.lift.id, s.saveAttempts[0].request.mutationId,
  ])
  expect(new Set(ids).size).toBe(ids.length)
  expect(createClearP2Scenario(options)).toEqual(other)
  expect(createClearP2Scenario()).toEqual(sample)
  expect(() => createClearP2Scenario({ namespace: '' })).toThrow()
  expect(() => createClearP2Scenario({ today: '2026-02-29' })).toThrow()
})

it('keeps the main barbell and dumbbell accessory loads, units and completed sets independent', () => {
  const { lift } = createClearP2Scenario()
  const { recipe, observations } = lift.actual
  const workout = performedWorkout({ contentId: recipe?.id, contentRevision: recipe?.contentRevision })
  expect(observations).toMatchObject({ elapsedSeconds: 2700, effort: 'about_right', hr: 132 })
  const [main, accessory] = observations.movements!
  expect(main).toMatchObject({
    exerciseId: workout!.main[0].exercise_id, exercise: 'Barbell bench press',
    sets: 5, load: 60, unit: 'kg', basis: 'total',
  })
  expect(accessory).toMatchObject({
    exerciseId: workout!.accessories[0].exercise_id, equipment: 'dumbbells',
    sets: 2, load: 15, unit: 'lb', basis: 'per hand',
  })
  main.unit = 'lb'
  expect(accessory.unit).toBe('lb')
  accessory.unit = 'kg'
  accessory.sets = 3
  expect(main).toMatchObject({ sets: 5, unit: 'lb' })
})

it('retries one transient save with the exact same linked intent', () => {
  const { saveAttempts, plannedRun, track } = createClearP2Scenario()
  const [first, retry] = saveAttempts
  expect(saveAttempts.map(step => step.status)).toEqual([503, 200])
  expect(hyroxActivityMutationSchema.parse(first.request)).toEqual(first.request)
  expect(first.request).toMatchObject({
    action: 'record', id: plannedRun.id, userId: track.user_id, actual: plannedRun.actual,
    link: { trackId: track.id, trackRevision: track.revision, componentId: plannedRun.component_id, source: 'planned' },
  })
  expect(retry.request).toEqual(first.request)
})

it('isolates nested edits and consumed failures from a parallel reader and a fresh reset', () => {
  const edited = createClearP2Scenario()
  const parallel = createClearP2Scenario()
  const baseline = structuredClone(parallel)
  edited.track.plan.days[0].components[0].title = 'Edited'
  edited.activities[0].actual.observations.hr = 120
  edited.activities[1].actual.observations.movements![0].unit = 'lb'
  edited.activities.pop()
  edited.saveAttempts.shift()!.request.actual.observations.distance = 6
  expect(edited.saveAttempts[0].request.actual.observations.distance).toBe(5)
  expect(parallel).toEqual(baseline)
  expect(createClearP2Scenario()).toEqual(baseline)
})
