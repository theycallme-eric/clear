/**
 * ENV-07 — the E2E test namespace: who the test users are, and which rows
 * belong to them.
 *
 * Everything here is derived from one string. Within a namespace every address
 * and every primary key is fixed, which is what makes the lifecycle idempotent:
 * the second run addresses exactly the same users and the same keys as the
 * first, so "create" is "create if missing" and "delete" is "delete if
 * present". Nothing accumulates, and a run that dies halfway leaves rows the
 * next `reset` already knows the ids of.
 *
 * The namespace itself exists because the standing RLS check now runs on every
 * pull request, against one shared Supabase project. Two pull requests testing
 * at the same time would otherwise seed over each other — and "seed resets
 * first" means the second one would delete the first one's users mid-run, which
 * reports as an RLS failure and is not one. `E2E_NAMESPACE` keeps them apart:
 * CI passes the pull request number, a laptop gets `local`.
 *
 * The addresses use `example.com` (RFC 2606, reserved and undeliverable) so a
 * mis-wired test can never mail a real person, and the `clear-e2e-` prefix
 * makes every row this harness owns greppable in the dashboard — and sweepable
 * by `reset --stale`, whatever namespace abandoned it.
 */

import { standingMatrix } from './dispositions.mjs'

/**
 * The two sides of every RLS assertion: A is the actor, B owns the rows.
 * @type {['a', 'b']}
 */
export const SLOTS = ['a', 'b']

/** Every address this harness may ever own starts here. */
export const NAMESPACE_PREFIX = 'clear-e2e'

/** Addresses are undeliverable by construction (RFC 2606). */
const EMAIL_DOMAIN = 'example.com'

/**
 * The namespace this process works in.
 *
 * Anything outside `[a-z0-9-]` is folded away, because the value reaches an
 * email address and a uuid, and a branch name is allowed characters neither of
 * them is.
 *
 * @param {Record<string, string | undefined>} [env]
 */
export function namespaceId(env = process.env) {
  const raw = (env.E2E_NAMESPACE ?? '').trim().toLowerCase()
  const cleaned = raw.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
  return cleaned === '' ? 'local' : cleaned.slice(0, 32)
}

/** Resolved once: a process tests one namespace for its whole life. */
export const NAMESPACE = namespaceId()

/**
 * @param {'a' | 'b'} slot
 * @param {string} [namespace]
 */
export const emailForSlot = (slot, namespace = NAMESPACE) =>
  `${NAMESPACE_PREFIX}-${namespace}-${slot}@${EMAIL_DOMAIN}`

/** Whether an address belongs to this harness — in any namespace. */
export const isHarnessEmail = (email) =>
  typeof email === 'string' &&
  email.startsWith(`${NAMESPACE_PREFIX}-`) &&
  email.endsWith(`@${EMAIL_DOMAIN}`)

/**
 * FNV-1a, for one purpose: turning a namespace into hex that fits a uuid.
 *
 * Not a security primitive and not trying to be. It has to be stable across
 * processes and machines — the reset that cleans up must compute the same ids
 * the seed wrote — and `crypto.createHash` would do just as well at four times
 * the ceremony.
 *
 * @param {string} value
 */
function hashHex(value) {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/**
 * Deterministic primary keys: one block per table, one row per slot, all of
 * them carrying the namespace so two concurrent runs never collide.
 *
 * `e2e0000N` stays the leading group, which makes these valid v4-shaped uuids
 * that are also obvious on sight — nobody mistakes one for production data.
 *
 * @param {number} table 1-based table block
 * @param {'a' | 'b'} slot
 * @param {string} namespace
 */
const id = (table, slot, namespace) => {
  const hash = hashHex(namespace)
  return `e2e0000${table}-${hash.slice(0, 4)}-4000-8000-${hash}000${
    slot === 'a' ? '1' : '2'
  }`
}

/**
 * Every fixture key for a namespace. Exported as a function because reset for
 * *another* namespace — the stale sweep — needs the same arithmetic.
 *
 * @param {string} [namespace]
 */
export function fixtureIds(namespace = NAMESPACE) {
  return {
    location: { a: id(1, 'a', namespace), b: id(1, 'b', namespace) },
    userConstraint: { a: id(2, 'a', namespace), b: id(2, 'b', namespace) },
    restDay: { a: id(7, 'a', namespace), b: id(7, 'b', namespace) },
    workoutSession: { a: id(3, 'a', namespace), b: id(3, 'b', namespace) },
    workoutSection: { a: id(4, 'a', namespace), b: id(4, 'b', namespace) },
    workoutBlock: { a: id(5, 'a', namespace), b: id(5, 'b', namespace) },
    blockResult: { a: id(6, 'a', namespace), b: id(6, 'b', namespace) },
    workoutExercise: { a: id(8, 'a', namespace), b: id(8, 'b', namespace) },
    setLog: { a: id(9, 'a', namespace), b: id(9, 'b', namespace) },
    setObservationMutation: { a: id(0, 'a', namespace), b: id(0, 'b', namespace) },
    forgedSetObservationMutation: { a: id(6, 'a', namespace), b: id(6, 'b', namespace) },
    savedWorkout: { a: id(7, 'a', namespace), b: id(7, 'b', namespace) },
    savedCompletion: { a: id(8, 'a', namespace), b: id(8, 'b', namespace) },
    forgedWorkoutExercise: { a: id(9, 'a', namespace), b: id(9, 'b', namespace) },
    forgedSetLog: { a: id(8, 'a', namespace), b: id(8, 'b', namespace) },
    forgedSavedWorkout: { a: id(8, 'a', namespace), b: id(8, 'b', namespace) },
    forgedMovementResult: { a: id(5, 'a', namespace), b: id(5, 'b', namespace) },
    // TASK-015: the seeded movement actual on each slot's workout exercise.
    movementResult: { a: id(2, 'a', namespace), b: id(2, 'b', namespace) },
  }
}

/** This process's keys. */
export const FIXTURE_IDS = fixtureIds()

/** The one equipment id the seeded location owns, and the constraint's target. */
export const FIXTURE_EQUIPMENT_ID = 'barbell'

/**
 * Every owner-scoped table the standing check asserts against, with the two
 * things an RLS assertion needs: how a row of it is addressed as belonging to
 * user B, and how an attempt to write one for user B is spelled.
 *
 * **This list is not written here.** It is every table whose disposition in
 * `dispositions.mjs` is `cross-user`, and that register is checked against the
 * migrations on every pull request — so a new user-owned table either joins
 * this matrix or fails the build. A matrix maintained by hand is one that
 * quietly stops covering the schema.
 *
 * `ownerColumn` is `null` for the tables that inherit ownership through a
 * parent chain rather than carrying `user_id` themselves. Those are addressed
 * by the seeded row's own primary key, which is exact and — unlike "select
 * everything and expect nothing" — unaffected by whatever else lives in the
 * reused project.
 *
 * Every cross-user table now has a positive-control row because TASK-072
 * applies the canonical catalog before enabling the standing check. A denial
 * therefore proves that user B's real row is hidden or immutable to user A,
 * rather than succeeding only because the table happened to be empty.
 */
export const USER_TABLES = standingMatrix()

/**
 * How a seeded row of `table` belonging to `slot` is addressed in PostgREST.
 * For an owner-scoped table that is its owner column; for a child table it is
 * the deterministic key the seed used.
 *
 * @param {string} table
 * @param {'a' | 'b'} slot
 * @param {string} userId
 * @returns {Record<string, string>} PostgREST query parameters
 */
export function rowSelector(table, slot, userId) {
  switch (table) {
    case 'profiles':
      return { id: `eq.${userId}` }
    case 'locations':
      return { id: `eq.${FIXTURE_IDS.location[slot]}` }
    case 'location_equipment':
      return { location_id: `eq.${FIXTURE_IDS.location[slot]}` }
    case 'user_constraints':
      return { id: `eq.${FIXTURE_IDS.userConstraint[slot]}` }
    case 'rest_days':
      return { id: `eq.${FIXTURE_IDS.restDay[slot]}` }
    case 'workout_sessions':
      return { id: `eq.${FIXTURE_IDS.workoutSession[slot]}` }
    case 'workout_sections':
      return { id: `eq.${FIXTURE_IDS.workoutSection[slot]}` }
    case 'workout_blocks':
      return { id: `eq.${FIXTURE_IDS.workoutBlock[slot]}` }
    case 'block_results':
      return { id: `eq.${FIXTURE_IDS.blockResult[slot]}` }
    case 'workout_exercises':
      return { id: `eq.${FIXTURE_IDS.workoutExercise[slot]}` }
    case 'exercise_set_logs':
      return { id: `eq.${FIXTURE_IDS.setLog[slot]}` }
    case 'set_observation_mutations':
      return { mutation_id: `eq.${FIXTURE_IDS.setObservationMutation[slot]}` }
    case 'block_movement_results':
      // UNIQUE per movement, so the seeded exercise addresses at most one row.
      return { workout_exercise_id: `eq.${FIXTURE_IDS.workoutExercise[slot]}` }
    case 'load_anchors':
      return { user_id: `eq.${userId}` }
    case 'body_weights':
    case 'hyrox_activities':
    case 'hyrox_activity_mutations':
    case 'hyrox_tracks':
    case 'training_contexts':
      return { user_id: `eq.${userId}` }
    case 'saved_workouts':
      return { user_id: `eq.${userId}` }
    case 'saved_workout_completions':
      return { saved_workout_id: `eq.${FIXTURE_IDS.savedWorkout[slot]}` }
    default:
      throw new Error(`No row selector for ${table}`)
  }
}

/**
 * A row that would belong to `slot` if the database allowed it to be written.
 *
 * These are only ever sent by the *wrong* user, so they never have to satisfy
 * every check constraint — the policy is evaluated before the row is. They do
 * have to name the ownership honestly, which is what makes the refusal mean
 * "not yours" rather than "malformed".
 *
 * @param {string} table
 * @param {'a' | 'b'} slot
 * @param {string} userId owner the forged row claims
 */
export function forgedRow(table, slot, userId) {
  const base = {
    profiles: { id: userId },
    locations: {
      user_id: userId,
      name: 'Forged by the other user',
      tier: 'minimal',
    },
    location_equipment: {
      location_id: FIXTURE_IDS.location[slot],
      equipment_id: 'forged-equipment',
    },
    user_constraints: {
      user_id: userId,
      scope: 'equipment',
      action: 'exclude',
      target_equipment: 'forged-equipment',
    },
    rest_days: {
      user_id: userId,
      day: '2026-01-02',
      reason: 'injury',
    },
    workout_sessions: {
      user_id: userId,
      date: '2026-01-01',
      title: 'Forged by the other user',
      session_focus: 'full_body',
      requested_duration_mins: 30,
      effective_duration_target_mins: 30,
      requested_intensity: 5,
      effective_intensity: 5,
      prompt_version: 'e2e',
      contract_version: 'e2e',
    },
    workout_sections: {
      session_id: FIXTURE_IDS.workoutSession[slot],
      section_type: 'warmup',
      order_index: 99,
      section_title: 'Forged by the other user',
    },
    workout_blocks: {
      section_id: FIXTURE_IDS.workoutSection[slot],
      order_index: 99,
      structure_type: 'standard',
    },
    block_results: {
      block_id: FIXTURE_IDS.workoutBlock[slot],
      notes: 'Forged by the other user',
    },
    workout_exercises: {
      id: FIXTURE_IDS.forgedWorkoutExercise[slot],
      block_id: FIXTURE_IDS.workoutBlock[slot],
      exercise_id: 'push-ups',
      order_index: 99,
      modality: 'reps',
      target_kind: 'fixed',
      target_value: 5,
      equipment_used: 'bodyweight',
      slot_id: FIXTURE_IDS.forgedWorkoutExercise[slot],
    },
    exercise_set_logs: {
      id: FIXTURE_IDS.forgedSetLog[slot],
      workout_exercise_id: FIXTURE_IDS.workoutExercise[slot],
      set_number: 2,
      weight_unit: 'lb',
    },
    block_movement_results: {
      id: FIXTURE_IDS.forgedMovementResult[slot],
      workout_exercise_id: FIXTURE_IDS.workoutExercise[slot],
      weight: 1,
      weight_unit: 'lb',
    },
    set_observation_mutations: {
      mutation_id: FIXTURE_IDS.forgedSetObservationMutation[slot],
      observation_id: FIXTURE_IDS.forgedSetObservationMutation[slot],
      user_id: userId,
      workout_exercise_id: FIXTURE_IDS.workoutExercise[slot],
      set_number: 2,
      revision: 1,
      expected_revision: 0,
      operation: 'clear',
      request_values: {},
    },
    load_anchors: {
      user_id: userId,
      exercise_id: 'bicep-curls',
      equipment_used: 'dumbbells',
      anchor_value: 315,
      unit: 'lb',
      confidence: 'high',
      session_count: 1,
      last_session_date: '2026-01-01',
    },
    body_weights: { user_id: userId, measured_on: '2026-01-02', amount: 68.125, unit: 'kg' },
    hyrox_tracks: { user_id: userId },
    hyrox_activities: { user_id: userId, id: userId },
    hyrox_activity_mutations: { user_id: userId, mutation_id: userId },
    training_contexts: {
      user_id: userId,
      kind: 'session_summary',
      context_key: 'forged-by-the-other-user',
      policy_version: 'forged',
    },
    saved_workouts: {
      id: FIXTURE_IDS.forgedSavedWorkout[slot],
      user_id: userId,
      workout_snapshot: {},
      snapshot_contract_version: '4.1.0',
      title: 'Forged by the other user',
      session_focus: 'full_body',
      intensity: 5,
      duration_mins: 30,
    },
    saved_workout_completions: {
      saved_workout_id: FIXTURE_IDS.savedWorkout[slot],
      session_id: FIXTURE_IDS.workoutSession.a,
    },
  }[table]

  if (base === undefined) throw new Error(`No forged row for ${table}`)
  return base
}
