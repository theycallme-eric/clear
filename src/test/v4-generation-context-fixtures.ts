/**
 * V4 TASK-013 fixtures: the stored prepared context (`training_contexts` rows,
 * as TASK-012 writes them) for one athlete whose request is the GEN-02b prompt
 * fixture's — a lower-body session offering back squat, deadlift and front
 * squat as the anchor, and Bulgarian split squat, glute bridge and walking
 * lunges as accessories (`src/test/generation-prompt-fixtures.ts`).
 *
 * The request's day is `TODAY`. The stored summary is as TASK-012 leaves it:
 * eight seven-day periods ending on its `as_of` two days earlier and every
 * attended session in them, three a week. Each movement row exercises one rule
 * of the lookup:
 *
 *   · back squat, barbell, primary, 3×5 — ready increase, still inside the
 *     engine's own date → `increase`; a second, older kg context for the same
 *     movement is not also stated;
 *   · deadlift, barbell, primary, 3×5 — ready hold → `hold`;
 *   · Bulgarian split squat, dumbbells, accessory, 8–12 — its last refresh
 *     failed: the demonstrated reference is held, never its stored increase;
 *   · glute bridge, barbell, accessory superset, 8–12 — an increase the engine
 *     let lapse → `hold` (left out by the three-row cap: it sorts last);
 *   · front squat — pending; walking lunges — invalidated: no number at all;
 *   · bench press (not offered), back squat as an accessory (not offered
 *     there) and deadlift on a trap bar (not usable here): not relevant.
 */
import { randomUUID } from 'node:crypto'

import {
  SESSION_SUMMARY_CONTEXT_KEY,
  type AdvisoryDecision,
  type MovementContextPayload,
  type SessionSummaryPayload,
  type TrainingContextRow,
} from '../state/schemas'
import { ADVISORY_POLICY_VERSION, SESSION_SUMMARY_POLICY_VERSION } from '../state/v4-prepared-versions'

export const CONTEXT_USER = '00000000-0000-4000-8000-0000000000c1'
export const OTHER_USER = '00000000-0000-4000-8000-0000000000c2'

/** The request's training day. */
export const TODAY = '2026-11-24'

const digest = (seed: string) => seed.repeat(64).slice(0, 64)

/** One stored row with every column, as PostgREST answers `select=*`. */
export function contextRow(overrides: Partial<TrainingContextRow> & { readonly payload?: unknown } = {}): TrainingContextRow {
  return {
    id: randomUUID(),
    user_id: CONTEXT_USER,
    kind: 'movement',
    context_key: 'movement|back-squat|barbell|primary_lift|standard|lb|fixed:5',
    exercise_id: 'back-squat',
    equipment_used: 'barbell',
    policy_version: ADVISORY_POLICY_VERSION,
    status: 'ready',
    source_revision: 4,
    evidence_digest: digest('a'),
    payload: null,
    error_code: null,
    requested_at: '2026-11-22T18:00:00.000Z',
    processed_at: '2026-11-22T18:00:01.000Z',
    created_at: '2026-10-01T18:00:00.000Z',
    updated_at: '2026-11-22T18:00:01.000Z',
    ...overrides,
  }
}

/** `movement|<exercise>|<equipment>|<section>|<format>|<unit>|<band>`. */
export const keyOf = (exercise: string, equipment: string, section: string, band: string, format = 'standard', unit = 'lb') =>
  ['movement', exercise, equipment, section, format, unit, band].join('|')

export function decision(
  kind: AdvisoryDecision['kind'],
  contextKey: string,
  value: number | null,
  unit: 'lb' | 'kg' = 'lb',
  perHand = false,
): AdvisoryDecision {
  return {
    rule_version: ADVISORY_POLICY_VERSION,
    kind,
    suggested: value === null ? null : { value, unit, per_hand: perHand },
    evidence: { context_key: contextKey, source_revision: 4, digest: digest('b') },
  }
}

export function movementPayload(overrides: Partial<MovementContextPayload> & { readonly lastDate?: string } = {}): MovementContextPayload {
  const { lastDate = '2026-11-22', ...rest } = overrides
  return {
    version: 1,
    role: 'primary',
    structure_type: 'standard',
    evidence: { first_date: '2026-10-06', last_date: lastDate, session_count: 6, complete_attempt_count: 6, observation_count: 18 },
    reference: { load: { value: 225, unit: 'lb', per_hand: false }, reps: 5, date: lastDate },
    decision: null,
    conditioning_range: null,
    increase_valid_through: null,
    ...rest,
  }
}

/** A movement row whose key, exercise and equipment agree. */
export function movementRow(
  exercise: string,
  equipment: string,
  section: string,
  band: string,
  payload: MovementContextPayload,
  overrides: Partial<TrainingContextRow> & { readonly format?: string; readonly unit?: string } = {},
): TrainingContextRow {
  const { format, unit, ...rest } = overrides
  return contextRow({
    context_key: keyOf(exercise, equipment, section, band, format, unit),
    exercise_id: exercise,
    equipment_used: equipment,
    payload,
    ...rest,
  })
}

/** The stored summary as TASK-012 writes it on `as_of` 2026-11-22: eight periods, three sessions a week. */
export function storedSummary(): SessionSummaryPayload {
  const asOf = '2026-11-22'
  const periods = Array.from({ length: 8 }, (_, index) => {
    const end = addDays(asOf, -7 * index)
    return { start: addDays(end, -6), end, session_count: 3, completed_count: index === 1 ? 2 : 3 }
  })
  const sessions: SessionSummaryPayload['sessions'] = [
    { date: '2026-11-22', session_focus: 'lower_body', completed: true, patterns: ['squat', 'hinge'], conditioning_share: 0.3, purposeful_core: true },
    { date: '2026-11-20', session_focus: 'upper_body', completed: true, patterns: ['press', 'pull'], conditioning_share: 0.62, purposeful_core: null },
    { date: '2026-11-17', session_focus: 'full_body', completed: true, patterns: ['squat', 'pull'], conditioning_share: null, purposeful_core: null },
    { date: '2026-11-15', session_focus: 'lower_body', completed: false, patterns: [], conditioning_share: null, purposeful_core: null },
    { date: '2026-11-13', session_focus: 'upper_body', completed: true, patterns: ['press'], conditioning_share: 0.5, purposeful_core: false },
    { date: '2026-11-10', session_focus: 'full_body', completed: true, patterns: ['hinge', 'press'], conditioning_share: 0.25, purposeful_core: true },
    // Older sessions the summary still holds; none is recent on TODAY.
    ...Array.from({ length: 12 }, (_, index) => ({
      date: addDays('2026-11-08', -4 * index),
      session_focus: 'full_body' as const,
      completed: true,
      patterns: ['squat' as const],
      conditioning_share: 0.7,
      purposeful_core: null,
    })),
  ]
  return { version: 1, as_of: asOf, periods, sessions }
}

export function summaryRow(overrides: Partial<TrainingContextRow> & { readonly payload?: unknown } = {}): TrainingContextRow {
  return contextRow({
    kind: 'session_summary',
    context_key: SESSION_SUMMARY_CONTEXT_KEY,
    exercise_id: null,
    equipment_used: null,
    policy_version: SESSION_SUMMARY_POLICY_VERSION,
    payload: storedSummary(),
    ...overrides,
  })
}

export const SQUAT_KEY = keyOf('back-squat', 'barbell', 'primary_lift', 'fixed:5')
export const DEADLIFT_KEY = keyOf('deadlift', 'barbell', 'primary_lift', 'fixed:5')
export const SPLIT_SQUAT_KEY = keyOf('bulgarian-split-squat', 'dumbbells', 'accessory', 'range:8-12')
export const BRIDGE_KEY = keyOf('glute-bridge', 'barbell', 'accessory', 'range:8-12', 'superset')

/** Every stored row of the athlete, relevant or not, in no particular order. */
export function storedRows(): TrainingContextRow[] {
  return [
    movementRow('deadlift', 'barbell', 'primary_lift', 'fixed:5', movementPayload({
      reference: { load: { value: 275, unit: 'lb', per_hand: false }, reps: 5, date: '2026-11-17' },
      decision: decision('hold', DEADLIFT_KEY, 275),
      lastDate: '2026-11-17',
    })),
    summaryRow(),
    movementRow('back-squat', 'barbell', 'primary_lift', 'fixed:5', movementPayload({
      decision: decision('increase', SQUAT_KEY, 230),
      increase_valid_through: '2026-12-06',
    })),
    // An older kg context of the same movement: the newer evidence is stated.
    movementRow('back-squat', 'barbell', 'primary_lift', 'fixed:5', movementPayload({
      reference: { load: { value: 100, unit: 'kg', per_hand: false }, reps: 5, date: '2026-09-01' },
      decision: decision('hold', keyOf('back-squat', 'barbell', 'primary_lift', 'fixed:5', 'standard', 'kg'), 100, 'kg'),
      lastDate: '2026-09-01',
    }), { unit: 'kg' }),
    movementRow('bulgarian-split-squat', 'dumbbells', 'accessory', 'range:8-12', movementPayload({
      role: 'accessory',
      reference: { load: { value: 40, unit: 'lb', per_hand: true }, reps: 10, date: '2026-11-20' },
      decision: decision('increase', SPLIT_SQUAT_KEY, 45, 'lb', true),
      increase_valid_through: '2026-12-04',
      lastDate: '2026-11-20',
    }), { status: 'failed', error_code: 'refresh_timeout' }),
    movementRow('glute-bridge', 'barbell', 'accessory', 'range:8-12', movementPayload({
      role: 'accessory',
      structure_type: 'superset',
      reference: { load: { value: 135, unit: 'lb', per_hand: false }, reps: 12, date: '2026-11-08' },
      decision: decision('increase', BRIDGE_KEY, 145),
      increase_valid_through: '2026-11-22',
      lastDate: '2026-11-08',
    }), { format: 'superset' }),
    movementRow('front-squat', 'barbell', 'primary_lift', 'fixed:5', null as never, {
      status: 'pending',
      processed_at: null,
      evidence_digest: null,
      payload: null,
    }),
    movementRow('walking-lunges', 'dumbbells', 'accessory', 'range:8-12', movementPayload({
      role: 'accessory',
      decision: decision('increase', keyOf('walking-lunges', 'dumbbells', 'accessory', 'range:8-12'), 50, 'lb', true),
      increase_valid_through: '2026-12-01',
    }), { status: 'invalidated' }),
    movementRow('bench-press', 'barbell', 'primary_lift', 'fixed:5', movementPayload({
      decision: decision('increase', keyOf('bench-press', 'barbell', 'primary_lift', 'fixed:5'), 190),
      increase_valid_through: '2026-12-01',
    })),
    movementRow('back-squat', 'barbell', 'accessory', 'range:8-12', movementPayload({
      role: 'accessory',
      decision: decision('hold', keyOf('back-squat', 'barbell', 'accessory', 'range:8-12'), 185),
    })),
    movementRow('deadlift', 'trap_bar', 'primary_lift', 'fixed:5', movementPayload({
      decision: decision('hold', keyOf('deadlift', 'trap_bar', 'primary_lift', 'fixed:5'), 300),
    })),
  ]
}

/** The block `storedRows()` gives the prompt fixture's request on TODAY. */
export const REPRESENTATIVE_BLOCK = [
  'PREPARED CONTEXT (multi-session summary as of 2026-11-22)',
  'attendance sessions/completed: 2026-11-09..2026-11-15 3/2; 2026-11-16..2026-11-22 3/3',
  'date | focus | completed | conditioning share | purposeful core',
  '2026-11-22 | lower_body | yes | 30% | yes',
  '2026-11-20 | upper_body | yes | 62% substantial | unknown',
  '2026-11-17 | full_body | yes | unknown | unknown',
  'movement | equipment | section | reps | load decision',
  'back-squat | barbell | primary_lift | 5 | increase',
  'deadlift | barbell | primary_lift | 5 | hold',
  'bulgarian-split-squat | dumbbells | accessory | 8-12 | hold',
].join('\n')

function addDays(date: string, days: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`)
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10)
}
