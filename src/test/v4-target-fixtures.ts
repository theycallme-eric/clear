/**
 * V4 TASK-014 (REQ-014, UI-D04) — the composition and the stored prepared
 * records the target proofs use, shared by `src/state/v4-accepted-target.test.ts`
 * and the route proof `e2e/v4/task-014-targets.spec.ts`.
 *
 * One Home-gym, Full-body Balanced athlete (TASK-016's composition, with its
 * accessory section as two standard blocks so each movement is decided in its
 * own comparable context):
 *
 *   * **Three point row** (a one-arm dumbbell row), Accessory, 3 × 8–12 — a
 *     ready, current `hold` of 25 lb per hand: the supported suggestion
 *     (gallery UI-D04's "3 × 8–12 reps · 25 lb per hand");
 *   * **DB incline press**, dumbbells, Accessory, 3 × 8–12 — no record: no
 *     guidance, so no number, and its optional actual weight starts blank;
 *   * the anchor (dumbbell RDL 3 × 5) — a record that is `pending` (a save is
 *     refreshing it): ordinary defaults, no number.
 *
 * Generation is the offline generation test double (`composition-lane.ts`):
 * the shipped pipeline with this recorded reply over the committed seed. No
 * model is called and nothing is metered.
 */
import { randomUUID } from 'node:crypto'

import type {
  AdvisoryDecision,
  GenerationOutput,
  MovementContextPayload,
  TrainingContextRow,
  WorkoutSection,
} from '../state/schemas'
import { ADVISORY_POLICY_VERSION } from '../state/v4-prepared-versions'
import { anchor, conditioning, cooldown, ORDINARY_MINUTES, warmup } from './v4-guide-fixtures'

export const TARGETS_TITLE = 'V4 TASK-014 Balanced full body'
export const TARGETS_MINUTES = ORDINARY_MINUTES

/** The supported movement: its context key is TASK-011's `advisoryContextKey`. */
export const ROW = {
  exerciseId: 'three-point-row',
  equipment: 'dumbbells',
  contextKey: 'movement|three-point-row|dumbbells|accessory|standard|lb|range:8-12',
  name: 'three point row',
} as const

/** The movement with no prepared record: no guidance. */
export const PRESS = { exerciseId: 'db-incline-press', equipment: 'dumbbells', name: 'db incline press' } as const

/** The anchor, whose record a save is refreshing: no number. */
export const ANCHOR = {
  exerciseId: 'rdl',
  equipment: 'dumbbells',
  contextKey: 'movement|rdl|dumbbells|primary_lift|standard|lb|fixed:5',
} as const

const range812 = {
  anchor_relationship: 'complementary',
  per_side: false,
  distance_unit: null,
  tempo: null,
  load_type: 'rir',
  load_value: 2,
  is_interval_exercise: false,
  session_function: 'accessory',
  modality: 'reps',
  sets: 3,
  target_kind: 'range',
  target_value: null,
  target_min: 8,
  target_max: 12,
  target_sequence: null,
  rest_seconds: 75,
} as const

const standard = {
  structure_type: 'standard', rounds: null, timer_type: 'none', timer_seconds: null,
  round_rest_seconds: null, rep_scheme: 'fixed', block_notes: null,
} as const

/** The accessory section: the row, then the press, each its own standard block. */
export function targetAccessories(): WorkoutSection {
  return {
    section_type: 'accessory',
    section_title: 'Accessories',
    section_notes: null,
    blocks: [
      { ...standard, exercises: [{ ...range812, exercise_id: ROW.exerciseId, equipment: ROW.equipment }] },
      { ...standard, exercises: [{ ...range812, exercise_id: PRESS.exerciseId, equipment: PRESS.equipment }] },
    ],
  }
}

/** The ordinary 45-minute Balanced composition, with the two accessories decided separately. */
export function targetWorkout(): GenerationOutput {
  return {
    title: TARGETS_TITLE,
    overview: null,
    sections: [warmup(), anchor(), targetAccessories(), conditioning(), cooldown()],
    estimated_duration_mins: TARGETS_MINUTES,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Stored prepared records, as TASK-012 writes them
// ─────────────────────────────────────────────────────────────────────────────

const DIGEST = 'c'.repeat(64)

/** The row's decision: hold the demonstrated 25 lb per hand. */
export function rowDecision(kind: AdvisoryDecision['kind'] = 'hold', value = 25): AdvisoryDecision {
  return {
    rule_version: ADVISORY_POLICY_VERSION,
    kind,
    suggested: kind === 'none' ? null : { value, unit: 'lb', per_hand: true },
    evidence: { context_key: ROW.contextKey, source_revision: 3, digest: DIGEST },
  }
}

export function rowPayload(overrides: Partial<MovementContextPayload> = {}): MovementContextPayload {
  return {
    version: 1,
    role: 'accessory',
    structure_type: 'standard',
    evidence: { first_date: '2026-11-02', last_date: '2026-11-30', session_count: 4, complete_attempt_count: 4, observation_count: 12 },
    reference: { load: { value: 25, unit: 'lb', per_hand: true }, reps: 10, date: '2026-11-30' },
    decision: rowDecision(),
    conditioning_range: null,
    increase_valid_through: null,
    ...overrides,
  }
}

/**
 * A stored row with every column, as PostgREST answers `select=*`. The id and
 * owner are set by the caller; the backend proof inserts the row's writable
 * columns as the athlete (owner-only RLS).
 */
export function targetContextRow(
  userId: string,
  overrides: Partial<TrainingContextRow> & { readonly payload?: unknown } = {},
): TrainingContextRow {
  return {
    id: randomUUID(),
    user_id: userId,
    kind: 'movement',
    context_key: ROW.contextKey,
    exercise_id: ROW.exerciseId,
    equipment_used: ROW.equipment,
    policy_version: ADVISORY_POLICY_VERSION,
    status: 'ready',
    source_revision: 3,
    evidence_digest: DIGEST,
    payload: rowPayload(),
    error_code: null,
    requested_at: '2026-11-30T18:00:00.000Z',
    processed_at: '2026-11-30T18:00:01.000Z',
    created_at: '2026-11-02T18:00:00.000Z',
    updated_at: '2026-11-30T18:00:01.000Z',
    ...overrides,
  }
}

/** The anchor's record while a save refreshes it: pending, so no number. */
export function pendingAnchorRow(userId: string): TrainingContextRow {
  return targetContextRow(userId, {
    context_key: ANCHOR.contextKey,
    exercise_id: ANCHOR.exerciseId,
    equipment_used: ANCHOR.equipment,
    status: 'pending',
    payload: null,
    processed_at: null,
  })
}

/** The athlete's stored movement records for this composition. */
export function targetContextRows(userId: string): TrainingContextRow[] {
  return [targetContextRow(userId), pendingAnchorRow(userId)]
}

/** The writable columns of a row, for an insert as the athlete (the database stamps the rest). */
export function insertableContext(row: TrainingContextRow): Record<string, unknown> {
  const stamped = new Set(['id', 'created_at', 'updated_at', 'requested_at'])
  return Object.fromEntries(Object.entries(row).filter(([column]) => !stamped.has(column)))
}
