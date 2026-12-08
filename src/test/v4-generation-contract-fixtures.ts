/**
 * V4 TASK-020 (REQ-020, AC-V4-020-02) — the recorded fixtures of the offline
 * generate-workout contract check (`src/data/v4-generation-contract.offline.test.ts`).
 *
 * OFFLINE CONTRACT EVIDENCE ONLY. The model replies below are recorded
 * contract workouts played back by `composition-lane.ts`'s provider double:
 * no provider is called and nothing is metered. A pass shows the changed
 * request and response contract holds; it is never reported as capability
 * proof (what a deployed model or endpoint can do) or as behavioural proof
 * (what real generated workouts look like) — the one metered product-behaviour
 * proof is TASK-021's V4-LIVE-GEN-001.
 *
 * The athlete is `INTENSITY_LANE`'s: a Home gym, Full body, 45 minutes,
 * Balanced, at Intensity 8. The stored prepared context (TASK-012's
 * `training_contexts`) holds a recent summary and one ready increase for the
 * anchor (dumbbell RDL, 3×5), plus one record nothing in this request can use.
 * The first recorded reply carries a conditioning `load_range` of its own —
 * which ranges switched off (owner decision 4) refuse through the bounded
 * correction — and the second is the corrected composition.
 */
import {
  SESSION_SUMMARY_CONTEXT_KEY,
  type GenerationOutput,
  type GenerationRequest,
  type SessionSummaryPayload,
  type TrainingContextRow,
} from '../state/schemas'
import { ADVISORY_POLICY_VERSION, SESSION_SUMMARY_POLICY_VERSION } from '../state/v4-prepared-versions'
import { LANE_USER_ID } from './generation-reliability/composition-lane'
import { INTENSITY_DATE, higherDemandWorkout, intensityRequest } from './v4-intensity-fixtures'
import { RANGE } from './v4-range-fixtures'

/** How every result of the check is labelled. */
export const OFFLINE_CONTRACT_EVIDENCE = {
  label: 'offline contract evidence',
  replies: 'recorded fixtures played back by the provider double',
  providerCalls: 0,
  capabilityProof: false,
  behaviouralProof: false,
} as const

export const CONTRACT_INTENSITY = 8
export const CONTRACT_DATE = INTENSITY_DATE
export const CONTRACT_REQUEST_ID = 'req_task020_contract'

/** The request the client composes: Balanced, Full body, 45 minutes, Intensity 8. */
export function contractRequest(): GenerationRequest {
  return intensityRequest(CONTRACT_INTENSITY, { request_id: CONTRACT_REQUEST_ID })
}

const digest = (seed: string) => seed.repeat(64).slice(0, 64)

function row(overrides: Partial<TrainingContextRow> & { readonly payload: unknown }): TrainingContextRow {
  return {
    id: '00000000-0000-4000-8000-00000000c020',
    user_id: LANE_USER_ID,
    kind: 'movement',
    context_key: '',
    exercise_id: null,
    equipment_used: null,
    policy_version: ADVISORY_POLICY_VERSION,
    status: 'ready',
    source_revision: 3,
    evidence_digest: digest('c'),
    error_code: null,
    requested_at: '2026-12-05T18:00:00.000Z',
    processed_at: '2026-12-05T18:00:01.000Z',
    created_at: '2026-11-01T18:00:00.000Z',
    updated_at: '2026-12-05T18:00:01.000Z',
    ...overrides,
  } as TrainingContextRow
}

/** The recent multi-session summary, as TASK-012 leaves it two days before the request. */
export function contractSummary(): SessionSummaryPayload {
  return {
    version: 1,
    as_of: '2026-12-05',
    periods: [
      { start: '2026-11-23', end: '2026-11-29', session_count: 3, completed_count: 3 },
      { start: '2026-11-30', end: '2026-12-05', session_count: 3, completed_count: 2 },
    ],
    sessions: [
      { date: '2026-12-05', session_focus: 'lower_body', completed: true, patterns: ['squat', 'hinge'], conditioning_share: 0.62, purposeful_core: true },
      { date: '2026-12-03', session_focus: 'upper_body', completed: true, patterns: ['press', 'pull'], conditioning_share: 0.3, purposeful_core: null },
      { date: '2026-12-01', session_focus: 'full_body', completed: false, patterns: [], conditioning_share: null, purposeful_core: null },
    ],
  }
}

export const ANCHOR_CONTEXT_KEY = 'movement|rdl|dumbbells|primary_lift|standard|lb|fixed:5'

/** The athlete's stored records: the summary, the anchor's increase, and a movement not offered here. */
export function contractContextRows(): TrainingContextRow[] {
  const decision = (key: string, value: number) => ({
    rule_version: ADVISORY_POLICY_VERSION,
    kind: 'increase' as const,
    suggested: { value, unit: 'lb' as const, per_hand: true },
    evidence: { context_key: key, source_revision: 3, digest: digest('d') },
  })
  /** A ready increase of one step, still inside the engine's own date on the request's day. */
  const increase = (key: string, value: number) => ({
    version: 1,
    role: 'primary',
    structure_type: 'standard',
    evidence: { first_date: '2026-10-20', last_date: '2026-12-05', session_count: 5, complete_attempt_count: 5, observation_count: 15 },
    reference: { load: { value: value - 5, unit: 'lb', per_hand: true }, reps: 5, date: '2026-12-05' },
    decision: decision(key, value),
    conditioning_range: null,
    increase_valid_through: '2026-12-19',
  })
  const unused = 'movement|bench-press|barbell|primary_lift|standard|lb|fixed:5'
  return [
    row({
      id: '00000000-0000-4000-8000-00000000c021',
      kind: 'session_summary',
      context_key: SESSION_SUMMARY_CONTEXT_KEY,
      policy_version: SESSION_SUMMARY_POLICY_VERSION,
      payload: contractSummary(),
    }),
    row({
      id: '00000000-0000-4000-8000-00000000c022',
      context_key: ANCHOR_CONTEXT_KEY,
      exercise_id: 'rdl',
      equipment_used: 'dumbbells',
      payload: increase(ANCHOR_CONTEXT_KEY, 55),
    }),
    row({
      id: '00000000-0000-4000-8000-00000000c023',
      context_key: unused,
      exercise_id: 'bench-press',
      equipment_used: 'barbell',
      payload: increase(unused, 190),
    }),
  ]
}

/** The `PREPARED CONTEXT` block those records give this request: recent summary, then the anchor's direction only. */
export const CONTRACT_PREPARED_BLOCK = [
  'PREPARED CONTEXT (multi-session summary as of 2026-12-05)',
  'attendance sessions/completed: 2026-11-23..2026-11-29 3/3; 2026-11-30..2026-12-05 3/2',
  'date | focus | completed | conditioning share | purposeful core',
  '2026-12-05 | lower_body | yes | 62% substantial | yes',
  '2026-12-03 | upper_body | yes | 30% | unknown',
  '2026-12-01 | full_body | no | unknown | unknown',
  'movement | equipment | section | reps | load decision',
  'rdl | dumbbells | primary_lift | 5 | increase',
].join('\n')

/** Recorded reply 1: the Intensity-8 composition, with a conditioning range the model was never asked for. */
export function rangedReply(): GenerationOutput {
  const workout = higherDemandWorkout()
  return {
    ...workout,
    sections: workout.sections.map((section) =>
      section.section_type !== 'conditioning'
        ? section
        : {
            ...section,
            blocks: section.blocks.map((block) => ({
              ...block,
              exercises: block.exercises.map((exercise) =>
                exercise.exercise_id === 'farmers-carry'
                  ? { ...exercise, load_type: 'none' as const, load_value: null, load_range: RANGE }
                  : exercise,
              ),
            })),
          },
    ),
  }
}

/** Recorded reply 2: the corrected composition, with no range. */
export function correctedReply(): GenerationOutput {
  return higherDemandWorkout()
}
