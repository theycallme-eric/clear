import type { HyroxActivity, HyroxActivityMutation, HyroxTrack } from '../../src/state/schemas'

export interface ClearP2Options {
  /** Populated leaves the scheduled run unchecked. Linked adds its completion. */
  history?: 'empty' | 'populated' | 'linked'
  /** Trusted setup can pass its synthetic owner and pinned UTC activation day. */
  ownerId?: string
  today?: string
  /** Twelve hex digits, defaulting to the synthetic owner's UUID suffix. */
  namespace?: string
}

type RecordRun = Extract<HyroxActivityMutation, { action: 'record' }>

function retryScript(track: HyroxTrack, run: HyroxActivity, componentId: string, mutationId: string) {
  const request: RecordRun = {
    action: 'record', userId: track.user_id, id: run.id, mutationId, actual: structuredClone(run.actual),
    link: { trackId: track.id, trackRevision: track.revision, componentId, source: 'planned' },
  }
  return [
    { status: 503 as const, request },
    { status: 200 as const, request: structuredClone(request) },
  ]
}

/** Plain test data for both the isolated phone entry and mobile automation. */
export function createClearP2Scenario({
  history = 'populated', today = '2026-12-24', ownerId, namespace = ownerId?.slice(-12) ?? '000000000001',
}: ClearP2Options = {}) {
  if (!/^[a-f0-9]{12}$/.test(namespace)) throw Error('Expected a twelve-digit lowercase hex namespace')
  const id = (slot: number) => `e2e2000${slot}-0000-4000-8000-${namespace}`
  const owner = ownerId ?? id(1)
  const midnight = Date.parse(today + 'T00:00:00Z')
  const date = (offset: number) => new Date(midnight + offset * 86400000).toISOString().slice(0, 10)
  if (date(0) !== today) throw Error('Expected a valid ISO activation date')
  const raceDate = date(1)
  const contentRevision = 'draft-2026-12-21-bench'
  const component = {
    kind: 'run' as const, id: 'track-run', title: 'Track run', purpose: 'speed', targetKm: 5, targetMinutes: 30,
  }
  const track: HyroxTrack = {
    id: id(2), user_id: owner, activation_date: today, time_zone: 'UTC', paused: false, revision: 1,
    plan: {
      version: 1, contentRevision, preparedForStartDate: today, raceDate,
      days: [
        { date: today, components: [component] },
        { date: raceDate, components: [{ id: 'race', kind: 'workout', sessionKind: 'race' }] },
      ],
    },
  }
  const plannedRun: HyroxActivity = {
    id: id(3), user_id: owner, revision: 1, voided: false, track_id: track.id, component_id: component.id,
    planned: { source: 'planned', date: today, contentRevision, component: { ...component } },
    actual: {
      title: component.title, date: today, modality: 'run',
      observations: {
        elapsedSeconds: 1510, distance: 5, distanceUnit: 'km', paceSeconds: 302, paceUnit: 'km',
        cadenceSpm: 172, hr: 145, purpose: component.purpose,
      },
    },
  }
  const pastRun: HyroxActivity = {
    id: id(4), user_id: owner, revision: 2, voided: false, track_id: null, component_id: null, planned: null,
    actual: {
      title: 'Past run', date: date(-1), modality: 'run',
      observations: { ...plannedRun.actual.observations, hr: 148, purpose: 'steady' },
    },
  }
  const lift: HyroxActivity = {
    id: id(5), user_id: owner, revision: 1, voided: false, track_id: null, component_id: null, planned: null,
    actual: {
      title: 'Upper body strength', date: date(-2), modality: 'strength',
      recipe: { id: 'HXS-UPPER-A-60', contentRevision: contentRevision + '-5x5', plannedMinutes: 60 },
      observations: {
        elapsedSeconds: 2700, effort: 'about_right', hr: 132,
        movements: [
          {
            exerciseId: 'bench-press', exercise: 'Barbell bench press', equipment: 'barbell, bench',
            sets: 5, load: 60, unit: 'kg', basis: 'total',
          },
          {
            exerciseId: 'strict-press', exercise: 'Standing dumbbell strict press', equipment: 'dumbbells',
            sets: 2, load: 15, unit: 'lb', basis: 'per hand',
          },
        ],
      },
    },
  }
  const activities = history === 'empty' ? [] : [pastRun, lift]
  if (history === 'linked') activities.unshift(plannedRun)
  return {
    today, track, activities, plannedRun, pastRun, lift,
    saveAttempts: retryScript(track, plannedRun, component.id, id(6)),
  }
}
