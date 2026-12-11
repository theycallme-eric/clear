/**
 * V4 TASK-009 fixtures: a representative prepared multi-session context in
 * TASK-002's compact generation input shape (`compactTrainingContextSchema`).
 *
 * Two weeks at three sessions a week — the expected 3–5 sessions/week
 * attendance — newest session first after reading. Each row exercises one rule
 * the composition policy states:
 *
 *   * 2026-11-19 — completed, 62% conditioning: reliable recent *substantial*
 *     conditioning (strictly over half the allotted time);
 *   * 2026-11-15 — completed, exactly 50%: does **not** qualify;
 *   * 2026-11-10 — over half, but not completed: not reliable, not marked;
 *   * 2026-11-08 — share never measured: `unknown`, never zero;
 *   * purposeful core known yes / no, or unknown — never a deficit.
 *
 * One movement entry rides along with a demonstrated reference load. It is
 * numeric filling's (TASK-011/013/014), and composition must never place that
 * number in front of the model.
 */
import {
  COMPACT_TRAINING_CONTEXT_VERSION,
  TRAINING_CONTEXT_PAYLOAD_VERSION,
  compactTrainingContextSchema,
  type CompactTrainingContext,
  type SessionSummaryPayload,
} from '../state/schemas'

export type ContextSessionFixture = SessionSummaryPayload['sessions'][number]

export const CONTEXT_SESSIONS: readonly ContextSessionFixture[] = [
  { date: '2026-11-08', session_focus: 'full_body', completed: true, patterns: ['squat', 'press'], conditioning_share: null, purposeful_core: null },
  { date: '2026-11-10', session_focus: 'upper_body', completed: false, patterns: ['press', 'pull'], conditioning_share: 0.7, purposeful_core: null },
  { date: '2026-11-12', session_focus: 'lower_body', completed: true, patterns: ['hinge', 'unilateral'], conditioning_share: 0.25, purposeful_core: true },
  { date: '2026-11-15', session_focus: 'full_body', completed: true, patterns: ['squat', 'pull'], conditioning_share: 0.5, purposeful_core: false },
  { date: '2026-11-17', session_focus: 'upper_body', completed: true, patterns: ['press', 'pull'], conditioning_share: 0.3, purposeful_core: null },
  { date: '2026-11-19', session_focus: 'lower_body', completed: true, patterns: ['squat', 'hinge'], conditioning_share: 0.62, purposeful_core: true },
]

/** The compact summary: dated periods and the sessions above. */
export function summaryFixture(
  sessions: readonly ContextSessionFixture[] = CONTEXT_SESSIONS,
): SessionSummaryPayload {
  return {
    version: TRAINING_CONTEXT_PAYLOAD_VERSION,
    as_of: '2026-11-20',
    periods: [
      { start: '2026-11-14', end: '2026-11-20', session_count: 3, completed_count: 3 },
      { start: '2026-11-07', end: '2026-11-13', session_count: 3, completed_count: 2 },
    ],
    sessions: [...sessions],
  }
}

/** The whole compact context, parsed by TASK-002's own schema so it cannot drift. */
export function preparedContextFixture(
  sessions: readonly ContextSessionFixture[] = CONTEXT_SESSIONS,
): CompactTrainingContext {
  return compactTrainingContextSchema.parse({
    version: COMPACT_TRAINING_CONTEXT_VERSION,
    summary: summaryFixture(sessions),
    movements: [
      {
        exercise_id: 'back-squat',
        equipment: 'barbell',
        status: 'ready',
        role: 'primary',
        reference: { load: { value: 102.5, unit: 'kg', per_hand: false }, reps: 5, date: '2026-11-19' },
        decision: null,
        conditioning_range: null,
      },
    ],
  })
}

/** The exact block `preparedContextFixture()` is stated as in the user message. */
export const PREPARED_CONTEXT_BLOCK = [
  'PREPARED CONTEXT (multi-session summary as of 2026-11-20)',
  'attendance sessions/completed: 2026-11-07..2026-11-13 3/2; 2026-11-14..2026-11-20 3/3',
  'date | focus | completed | conditioning share | purposeful core',
  '2026-11-19 | lower_body | yes | 62% substantial | yes',
  '2026-11-17 | upper_body | yes | 30% | unknown',
  '2026-11-15 | full_body | yes | 50% | no',
  '2026-11-12 | lower_body | yes | 25% | yes',
  '2026-11-10 | upper_body | no | 70% | unknown',
  '2026-11-08 | full_body | yes | unknown | unknown',
].join('\n')
