/**
 * V4 TASK-012 (REQ-011; AC-V4-011-01 … 05) — the prepared training context's
 * computation and its one consumer fallback, offline.
 *
 * Every case runs TASK-008's real derivation over parsed `session_as_performed`
 * payloads and TASK-011's real engine. The database half (the saving calls,
 * RLS, tab close, replay, stale and failed refreshes) is
 * `src/data/v4-prepared-context.integration.test.ts`.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  movementContextPayloadSchema,
  sessionSummaryPayloadSchema,
  type TrainingContextRow,
} from './schemas'
import type { SetObservationMutation } from './set-observation-mutation'
import { SECTION_FUNCTION } from './swap'
import { ADVISORY_POLICY_VERSION, advisoryAttempts, advisoryContextKey, advisoryContexts, decideAdvisoryLoad } from './v4-advisory-policy'
import { sessionEvidence } from './v4-observation-evidence'
import {
  asCompleted,
  failedRefresh,
  observationBasis,
  preparedContextRecords,
  preparedMovementGuidance,
  SESSION_SUMMARY_CONTEXT_KEY,
  SESSION_SUMMARY_POLICY_VERSION,
  SUMMARY_PERIODS,
  trainingContextRefreshSchema,
  withObservation,
  withSession,
  type PreparedContextInput,
  type PreparedContextRecord,
  type StoredContextState,
} from './v4-prepared-context'
import {
  amrap,
  curls,
  evidenceFrom,
  fixturePatternOf,
  fixtureUuid,
  FIXTURE_USER,
  performedSession,
  plank,
  squat,
} from '../test/v4-prepared-context-fixtures'
import type { PerformedEvidence } from './schemas'

const REPO_ROOT = join(import.meta.dirname, '..', '..')
const read = (path: string) => readFileSync(join(REPO_ROOT, path), 'utf8')

const SQUAT_KEY = 'movement|back-squat|barbell|primary_lift|standard|lb|fixed:5'
const CURL_KEY = 'movement|bicep-curls|dumbbells|accessory|standard|lb|range:8-12'

/** The saving session as completion leaves it, merged into the window — what the data client builds. */
function saving(window: readonly PerformedEvidence[], active: PerformedEvidence, extra: Partial<PreparedContextInput> = {}): PreparedContextInput {
  const completed = asCompleted(active, `${active.session.date}T11:00:00.000Z`)
  if (completed === null) throw new Error('fixture session cannot complete')
  return {
    evidence: withSession(evidenceFrom(window), sessionEvidence(completed)),
    savingSessionId: active.session.id,
    sessions: [completed.session, ...window.map((entry) => entry.session)].sort((a, b) => b.date.localeCompare(a.date)),
    hasMore: false,
    movementPatternOf: fixturePatternOf,
    stored: [],
    ...extra,
  }
}

const keys = (records: readonly PreparedContextRecord[]) => records.map((record) => record.context_key)
const movement = (records: readonly PreparedContextRecord[], key: string) => {
  const record = records.find((candidate) => candidate.context_key === key)
  if (record === undefined || record.kind !== 'movement') throw new Error(`no movement record ${key}`)
  return record
}
const summary = (records: readonly PreparedContextRecord[]) => {
  const record = records.find((candidate) => candidate.kind === 'session_summary')
  if (record === undefined || record.kind !== 'session_summary') throw new Error('no summary record')
  return record
}
const ready = (context_key: string, policy_version: string, source_revision = 1): StoredContextState => ({ context_key, status: 'ready', policy_version, source_revision })
const allReady = (...movementKeys: string[]): StoredContextState[] => [
  ready(SESSION_SUMMARY_CONTEXT_KEY, SESSION_SUMMARY_POLICY_VERSION),
  ...movementKeys.map((key) => ready(key, ADVISORY_POLICY_VERSION)),
]

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

/** Three upper-target squat dates and a curl session: the window an increase rests on. */
function increaseHistory() {
  const first = performedSession('2026-11-02', [squat(100), curls(25, 12)])
  const second = performedSession('2026-11-05', [squat(100), amrap(1500), plank()])
  const today = performedSession('2026-11-09', [squat(100)], { state: 'active' })
  return { window: [second, first], today }
}

// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-011-01: per-context records and the compact dated summary', () => {
  it('writes one record per comparable movement context, with the engine’s own decision, reference and evidence', async () => {
    const { window, today } = increaseHistory()
    const input = saving(window, today)
    const { records, asOf } = await preparedContextRecords(input)
    expect(asOf).toBe('2026-11-09')
    expect(keys(records).sort()).toEqual([CURL_KEY, SQUAT_KEY, SESSION_SUMMARY_CONTEXT_KEY].sort())

    // The engine decides; this module only stores what it said.
    const { attempts } = advisoryAttempts(input.evidence, { movementPatternOf: fixturePatternOf })
    const group = advisoryContexts(attempts).find((candidate) => candidate.key === SQUAT_KEY)!
    expect(advisoryContextKey(group.context)).toBe(SQUAT_KEY)
    const direct = await decideAdvisoryLoad({ context: group.context, attempts: group.attempts, asOf })

    const squatRecord = movement(records, SQUAT_KEY)
    expect(squatRecord).toMatchObject({ exercise_id: 'back-squat', equipment_used: 'barbell', policy_version: ADVISORY_POLICY_VERSION })
    expect(squatRecord.payload.decision).toEqual(direct.decision)
    expect(squatRecord.evidence_digest).toBe(direct.decision.evidence.digest)
    expect(squatRecord.payload).toEqual({
      version: 1,
      role: SECTION_FUNCTION.primary_lift,
      structure_type: 'standard',
      evidence: { first_date: '2026-11-02', last_date: '2026-11-09', session_count: 3, complete_attempt_count: 3, observation_count: 9 },
      reference: { load: { value: 100, unit: 'lb', per_hand: false }, reps: 5, date: '2026-11-09' },
      decision: {
        rule_version: ADVISORY_POLICY_VERSION,
        kind: 'increase',
        suggested: { value: 105, unit: 'lb', per_hand: false },
        evidence: { context_key: SQUAT_KEY, source_revision: null, digest: squatRecord.evidence_digest },
      },
      conditioning_range: null,
      // V4 TASK-013: the engine's own last day for the increase (the newest of
      // the three upper-target dates, 2026-11-09, plus 14), carried for readers.
      increase_valid_through: direct.outcome.increaseValidThrough,
    })
    expect(direct.outcome.increaseValidThrough).toBe('2026-11-23')
    expect(movementContextPayloadSchema.safeParse(squatRecord.payload).success).toBe(true)

    expect(movement(records, CURL_KEY).payload).toMatchObject({
      role: 'accessory',
      reference: { load: { value: 25, unit: 'lb', per_hand: true }, reps: 12, date: '2026-11-02' },
      decision: { kind: 'hold', suggested: { value: 25, unit: 'lb', per_hand: true } },
    })
  })

  it('keeps conditioning evidence out of every movement record and never merges it into one capacity number', async () => {
    const { window, today } = increaseHistory()
    const { computed } = await preparedContextRecords(saving(window, today))
    // The loaded goblet squat inside the AMRAP is conditioning: no movement record exists for it.
    expect(computed.filter((record) => record.kind === 'movement').map((record) => record.exercise_id).sort()).toEqual(['back-squat', 'bicep-curls'])
    for (const record of computed) {
      if (record.kind !== 'movement') continue
      expect(record.payload.conditioning_range).toBeNull()
      expect(Object.keys(record.payload).sort()).toEqual(['conditioning_range', 'decision', 'evidence', 'increase_valid_through', 'reference', 'role', 'structure_type', 'version'])
    }
    // Conditioning stays its own fact in the summary: a share of time, never a load.
    expect(summary(computed).payload.sessions.find((session) => session.date === '2026-11-05')?.conditioning_share).toBe(0.5556)
  })

  it('excludes a Power movement by its catalog pattern wherever it was prescribed', async () => {
    const clean = (date: string, state?: 'active') =>
      performedSession(
        date,
        [{ type: 'accessory', blocks: [{ exercises: [{ row: { exercise_id: 'hang-clean', load_value: 95 }, sets: [{ weight: 95 }, { weight: 95 }, { weight: 95 }].map((set) => ({ ...set, actual_reps: 5 })) }] }] }],
        state === undefined ? {} : { state },
      )
    const today = clean('2026-11-09', 'active')
    const withCatalog = await preparedContextRecords(saving([clean('2026-11-05')], today))
    expect(withCatalog.computed.map((record) => record.exercise_id)).toEqual([null])
    const withoutCatalog = await preparedContextRecords(saving([clean('2026-11-05')], today, { movementPatternOf: undefined }))
    expect(withoutCatalog.computed.map((record) => record.exercise_id)).toContain('hang-clean')
  })

  it('summarizes attendance in dated seven-day periods, so different frequencies are never the same exposure', async () => {
    // Three sessions a week for two weeks, against one a week.
    const frequent = ['2026-10-27', '2026-10-29', '2026-10-31', '2026-11-03', '2026-11-05'].map((date) => performedSession(date, [squat(100)]))
    const sparse = ['2026-10-26', '2026-11-02'].map((date) => performedSession(date, [squat(100)]))
    const abandoned = performedSession('2026-11-07', [squat(100, [{}])], { state: 'abandoned' })
    const neverStarted = performedSession('2026-11-08', [squat(100, [])], { state: 'prescribed' })
    const periodsOf = async (window: readonly PerformedEvidence[], extraRows: readonly PerformedEvidence[] = []) => {
      const today = performedSession('2026-11-09', [squat(100)], { state: 'active' })
      const input = saving(window, today)
      const sessions = [...input.sessions, ...extraRows.map((entry) => entry.session)].sort((a, b) => b.date.localeCompare(a.date))
      const { records } = await preparedContextRecords({ ...input, sessions })
      return summary(records).payload
    }

    const often = await periodsOf(frequent, [abandoned, neverStarted])
    const rarely = await periodsOf(sparse)
    expect(often.periods).toHaveLength(SUMMARY_PERIODS)
    expect(often.periods.slice(0, 3)).toEqual([
      // The abandoned workout was attended, not completed; the never-started one was not attended.
      { start: '2026-11-03', end: '2026-11-09', session_count: 4, completed_count: 3 },
      { start: '2026-10-27', end: '2026-11-02', session_count: 3, completed_count: 3 },
      { start: '2026-10-20', end: '2026-10-26', session_count: 0, completed_count: 0 },
    ])
    expect(rarely.periods.slice(0, 3)).toEqual([
      { start: '2026-11-03', end: '2026-11-09', session_count: 1, completed_count: 1 },
      { start: '2026-10-27', end: '2026-11-02', session_count: 1, completed_count: 1 },
      { start: '2026-10-20', end: '2026-10-26', session_count: 1, completed_count: 1 },
    ])
    expect(often.sessions.map((session) => [session.date, session.completed])).toEqual([
      ['2026-11-09', true],
      ['2026-11-07', false],
      ['2026-11-05', true],
      ['2026-11-03', true],
      ['2026-10-31', true],
      ['2026-10-29', true],
      ['2026-10-27', true],
    ])
    // No quota, score or weighting: the summary is exactly the dated facts.
    expect(sessionSummaryPayloadSchema.safeParse(often).success).toBe(true)
    expect(Object.keys(often).sort()).toEqual(['as_of', 'periods', 'sessions', 'version'])
  })

  it('leaves out periods the window did not fully read, rather than showing missed attendance', async () => {
    const window = ['2026-10-29', '2026-11-03'].map((date) => performedSession(date, [squat(100)]))
    const today = performedSession('2026-11-09', [squat(100)], { state: 'active' })
    const { records } = await preparedContextRecords(saving(window, today, { hasMore: true }))
    // The window reaches back only to 2026-10-29, cut off part-way: a period from 2026-10-27 is unread.
    expect(summary(records).payload.periods.map((period) => period.start)).toEqual(['2026-11-03'])
  })

  it('states a conditioning share only when measured and purposeful core only when known — unknown stays null', async () => {
    const measured = performedSession('2026-11-03', [squat(100), amrap(1215)])
    const unmeasured = performedSession('2026-11-05', [squat(100), amrap(null, { basis: 'unmeasured' }), plank()])
    const abandoned = performedSession('2026-11-07', [squat(100, [{}])], { state: 'abandoned' })
    const today = performedSession('2026-11-09', [squat(100)], { state: 'active' })
    const input = saving([unmeasured, measured], today)
    const { records } = await preparedContextRecords({ ...input, sessions: [...input.sessions, abandoned.session].sort((a, b) => b.date.localeCompare(a.date)) })
    expect(summary(records).payload.sessions).toEqual([
      { date: '2026-11-09', session_focus: 'lower_body', completed: true, patterns: ['squat'], conditioning_share: 0, purposeful_core: null },
      { date: '2026-11-07', session_focus: 'lower_body', completed: false, patterns: [], conditioning_share: null, purposeful_core: null },
      { date: '2026-11-05', session_focus: 'lower_body', completed: true, patterns: ['squat'], conditioning_share: null, purposeful_core: true },
      // 1215 s of a 45-minute allotment.
      { date: '2026-11-03', session_focus: 'lower_body', completed: true, patterns: ['squat'], conditioning_share: 0.45, purposeful_core: null },
    ])
  })
})

// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-011-02: only affected contexts, idempotently, computed by the TypeScript engine', () => {
  it('a routine save writes only the contexts its session touched, and the summary', async () => {
    const { window, today } = increaseHistory()
    const computation = await preparedContextRecords(saving(window, today, { stored: allReady(SQUAT_KEY, CURL_KEY) }))
    expect(computation.replay).toBe(false)
    expect(keys(computation.records)).toEqual([SESSION_SUMMARY_CONTEXT_KEY, SQUAT_KEY])
    expect(keys(computation.computed).sort()).toEqual([CURL_KEY, SQUAT_KEY, SESSION_SUMMARY_CONTEXT_KEY].sort())
  })

  it('also writes a context the store lacks, cannot use, or holds from another policy version', async () => {
    const { window, today } = increaseHistory()
    for (const curl of [
      undefined,
      { context_key: CURL_KEY, status: 'failed' as const, policy_version: ADVISORY_POLICY_VERSION, source_revision: 2 },
      { context_key: CURL_KEY, status: 'invalidated' as const, policy_version: ADVISORY_POLICY_VERSION, source_revision: 2 },
      { context_key: CURL_KEY, status: 'ready' as const, policy_version: 'v4-advisory-load.0', source_revision: 4 },
    ]) {
      const stored = [...allReady(SQUAT_KEY), ...(curl === undefined ? [] : [curl])]
      const { records, replay } = await preparedContextRecords(saving(window, today, { stored }))
      expect(replay).toBe(false)
      expect(keys(records)).toEqual([SESSION_SUMMARY_CONTEXT_KEY, SQUAT_KEY, CURL_KEY])
    }
  })

  it('is deterministic: the same confirmed evidence gives the same records, so a retry or replay repeats no increment', async () => {
    const { window, today } = increaseHistory()
    const input = deepFreeze(saving(window, today))
    const first = await preparedContextRecords(input)
    const again = await preparedContextRecords(input)
    expect(again).toEqual(first)
    // What is already stored never feeds back into a decision: still one step, never two.
    const afterStore = await preparedContextRecords({ ...input, stored: allReady(SQUAT_KEY, CURL_KEY) })
    expect(movement(afterStore.records, SQUAT_KEY)).toEqual({ ...movement(first.records, SQUAT_KEY), base_revision: 1 })
    expect(movement(afterStore.records, SQUAT_KEY).payload.decision?.suggested?.value).toBe(105)
  })

  it('names the stored revision each record was computed against, so an older reading never overwrites a newer save', async () => {
    const { window, today } = increaseHistory()
    const stored = [ready(SESSION_SUMMARY_CONTEXT_KEY, SESSION_SUMMARY_POLICY_VERSION, 7), ready(SQUAT_KEY, ADVISORY_POLICY_VERSION, 3), ready(CURL_KEY, ADVISORY_POLICY_VERSION, 2)]
    const { records } = await preparedContextRecords(saving(window, today, { stored }))
    expect(records.map((record) => [record.context_key, record.base_revision])).toEqual([
      [SESSION_SUMMARY_CONTEXT_KEY, 7],
      [SQUAT_KEY, 3],
    ])
    const initial = await preparedContextRecords(saving(window, today))
    expect(initial.records.every((record) => record.base_revision === 0)).toBe(true)
  })

  it('reads the saving session at its final confirmed revisions, as completion will leave it', () => {
    const active = performedSession('2026-11-09', [squat(100)], { state: 'active' })
    const completed = asCompleted(active, '2026-11-09T11:00:00.000Z')
    expect(completed).toMatchObject({ state: 'completed', as_of: '2026-11-09T11:00:00.000Z', session: { completed_at: '2026-11-09T11:00:00.000Z' } })
    expect(completed?.sections).toBe(active.sections)
    // A retried completion reads the session as it was completed.
    const done = performedSession('2026-11-09', [squat(100)])
    expect(asCompleted(done, '2026-11-10T00:00:00.000Z')).toBe(done)
    // Completion would refuse these: nothing is computed for them.
    expect(asCompleted(performedSession('2026-11-09', [squat(100, [])], { state: 'prescribed' }), 'x')).toBeNull()
    expect(asCompleted(performedSession('2026-11-09', [squat(100)], { state: 'abandoned' }), 'x')).toBeNull()
  })

  it('applies a late actual to the completed session exactly as mutate_set_observation will', () => {
    const done = performedSession('2026-11-09', [squat(100, [{}, {}])])
    const entry = done.sections[0].blocks[0].exercises[0]
    const [firstLog] = entry.set_logs
    const id = fixtureUuid()
    const insert: SetObservationMutation = {
      observation_id: id,
      mutation_id: id,
      revision: 1,
      expected_revision: 0,
      operation: 'insert',
      exercise_id: entry.exercise.id,
      set_number: 3,
      values: { actual_reps: 5, actual_duration_seconds: null, actual_distance: null, actual_distance_unit: null, weight: 100, weight_unit: 'lb', effort: 'about_right', is_warmup_set: false, rpe: null },
    }
    const late = withObservation(done, insert, '2026-11-10T09:00:00.000Z')!
    expect(late.sections[0].blocks[0].exercises[0].set_logs.at(-1)).toMatchObject({ id, set_number: 3, actual_reps: 5, weight: 100, effort: 'about_right', mutation_revision: 1, last_mutation_id: id })
    // A replay of the same insert adds nothing.
    expect(withObservation(late, insert, '2026-11-10T09:01:00.000Z')?.sections[0].blocks[0].exercises[0].set_logs).toHaveLength(3)

    const correction: SetObservationMutation = { ...insert, observation_id: firstLog.id, mutation_id: fixtureUuid(), revision: 2, expected_revision: 1, operation: 'correct', set_number: 1, values: { ...insert.values, actual_reps: 4 } }
    delete (correction.values as Record<string, unknown>).is_warmup_set
    const corrected = withObservation(done, correction, 'x')!.sections[0].blocks[0].exercises[0].set_logs[0]
    expect(corrected).toMatchObject({ id: firstLog.id, actual_reps: 4, mutation_revision: 2, last_mutation_id: correction.mutation_id })
    // A correction at a revision the row no longer holds changes nothing.
    expect(withObservation(done, { ...correction, expected_revision: 5, revision: 6 }, 'x')?.sections[0].blocks[0].exercises[0].set_logs[0]).toBe(firstLog)
    const cleared = withObservation(done, { ...correction, operation: 'clear', values: {} }, 'x')!
    expect(cleared.sections[0].blocks[0].exercises[0].set_logs.map((log) => log.id)).not.toContain(firstLog.id)
    // A prescription the session does not hold.
    expect(withObservation(done, { ...insert, exercise_id: fixtureUuid() }, 'x')).toBeNull()
  })

  it('names every confirmed set log of the saving session — warm-ups and superseded prescriptions included — for the database to check', () => {
    const done = performedSession('2026-11-09', [
      squat(100, [{ is_warmup_set: true, weight: 45 }, {}, {}], {}),
      squat(100, [{ mutation_revision: 3 }], { revision_status: 'superseded', superseded_at: '2026-11-09T10:20:00.000Z' }),
    ])
    const logs = done.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises.flatMap((entry) => entry.set_logs)))
    const basis = observationBasis(done)
    expect(basis).toHaveLength(4)
    expect(basis).toEqual(logs.map((log) => ({ id: log.id, revision: log.mutation_revision })).sort((a, b) => a.id.localeCompare(b.id)))
  })

  it('a late actual moves the evidence identity it rests on; a replayed one does not', async () => {
    const { window, today } = increaseHistory()
    const before = await preparedContextRecords(saving(window, today))
    const lastSquat = window[0]
    const entry = lastSquat.sections[0].blocks[0].exercises[0]
    const id = fixtureUuid()
    const insert: SetObservationMutation = {
      observation_id: id, mutation_id: id, revision: 1, expected_revision: 0, operation: 'insert', exercise_id: entry.exercise.id, set_number: 4,
      values: { actual_reps: 5, actual_duration_seconds: null, actual_distance: null, actual_distance_unit: null, weight: 100, weight_unit: 'lb', effort: null, is_warmup_set: false, rpe: null },
    }
    // Set four is past the prescribed three: it is history, not one of the intended sets the engine reads.
    const late = withObservation(lastSquat, { ...insert, set_number: 2 }, 'x')!
    const after = await preparedContextRecords(saving([late, window[1]], today))
    const replayed = await preparedContextRecords(saving([withObservation(late, { ...insert, set_number: 2 }, 'y')!, window[1]], today))
    expect(movement(after.records, SQUAT_KEY).evidence_digest).not.toBe(movement(before.records, SQUAT_KEY).evidence_digest)
    expect(movement(replayed.records, SQUAT_KEY).evidence_digest).toBe(movement(after.records, SQUAT_KEY).evidence_digest)
  })

  it('carries a computed document or a failure, and refuses anything else', async () => {
    const { window, today } = increaseHistory()
    const { records, asOf } = await preparedContextRecords(saving(window, today))
    const computed = { version: 1, status: 'computed', session_id: today.session.id, as_of: asOf, observations: observationBasis(today), records }
    expect(trainingContextRefreshSchema.safeParse(computed).success).toBe(true)
    expect(trainingContextRefreshSchema.safeParse({ ...computed, extra: true }).success).toBe(false)
    expect(trainingContextRefreshSchema.safeParse({ ...computed, records: [{ ...records[1], payload: { ...records[1].payload, score: 1 } }] }).success).toBe(false)
    expect(failedRefresh(today.session.id, 'Evidence read failed!')).toEqual({ version: 1, status: 'failed', session_id: today.session.id, error_code: 'evidence_read_failed_' })
    expect(trainingContextRefreshSchema.safeParse(failedRefresh(today.session.id, 'refresh_timeout')).success).toBe(true)
  })

  it('runs only in the save path: no timer, queue, storage, listener or restated policy', () => {
    const pure = read('src/state/v4-prepared-context.ts')
    const data = read('src/data/v4-prepared-context.ts')
    for (const source of [pure, data]) {
      expect(source).not.toMatch(/setInterval|requestIdleCallback|localStorage|sessionStorage|indexedDB|addEventListener|BroadcastChannel|serviceWorker|navigator\./)
      expect(source).not.toMatch(/\.(?:insert|update|delete|upsert)\(/)
      // The policy is TASK-011's engine, called — never restated.
      expect(source).not.toMatch(/nextStepAbove|nextStepBelow|ADVISORY_EQUIPMENT_STEPS|increaseGate|evaluateAdvisoryPolicy/)
    }
    expect(pure).toMatch(/decideAdvisoryLoad\(/)
    expect(pure).toMatch(/advisoryAttempts\(/)

    // Who computes: the two saving paths in the data adapter, wired once at the composition root.
    const sources = (dir: string): string[] =>
      readdirSync(join(REPO_ROOT, dir), { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? sources(`${dir}/${entry.name}`)
          : /\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)
            ? [`${dir}/${entry.name}`]
            : [],
      )
    const files = sources('src').filter((file) => !file.startsWith('src/test/'))
    expect(files.filter((file) => /preparedContext\.for(?:Completion|Observation)\(/.test(read(file)))).toEqual(['src/data/workout.ts'])
    expect(files.filter((file) => /createPreparedContextClient\(/.test(read(file))).sort()).toEqual(['src/app/auth-client.ts', 'src/data/v4-prepared-context.ts'])
    // The durable set queue names a request's own session and nothing more: a tap, round, rest or draft refreshes nothing.
    const provider = read('src/state/set-logging-provider.tsx')
    expect(provider).not.toMatch(/v4-prepared-context|preparedContext|training_context|forObservation|forCompletion/)
    expect(provider).toMatch(/setLogs\.mutate\(request, \{ sessionId: next\.sessionId \}\)/)
  })
})

// ─────────────────────────────────────────────────────────────────────────────

const row = (overrides: Partial<TrainingContextRow> & { payload?: unknown } = {}): TrainingContextRow => ({
  id: fixtureUuid(),
  user_id: FIXTURE_USER,
  kind: 'movement',
  context_key: SQUAT_KEY,
  exercise_id: 'back-squat',
  equipment_used: 'barbell',
  policy_version: ADVISORY_POLICY_VERSION,
  status: 'ready',
  source_revision: 3,
  evidence_digest: 'a'.repeat(64),
  payload: null,
  error_code: null,
  requested_at: '2026-11-09T11:00:00.000Z',
  processed_at: '2026-11-09T11:00:00.000Z',
  created_at: '2026-11-02T11:00:00.000Z',
  updated_at: '2026-11-09T11:00:00.000Z',
  ...overrides,
})

describe('AC-V4-011-03: pending, stale and failed records fall back; nothing stale is ever a new increase', () => {
  const payloadOf = async () => {
    const { window, today } = increaseHistory()
    const { records } = await preparedContextRecords(saving(window, today))
    return movement(records, SQUAT_KEY).payload
  }

  it('applies a ready, current decision — an increase only while its evidence is fresh', async () => {
    const payload = await payloadOf()
    expect(preparedMovementGuidance(row({ payload }), '2026-11-12')).toEqual({ kind: 'decision', decision: payload.decision, reference: payload.reference })
    expect(preparedMovementGuidance(row({ payload }), '2026-11-23')).toMatchObject({ kind: 'decision' })
    // Past 14 days from the reference it rests on: hold the demonstrated load instead.
    expect(preparedMovementGuidance(row({ payload }), '2026-11-24')).toEqual({ kind: 'reference', load: payload.reference!.load, reference: payload.reference, reason: 'increase_expired' })
  })

  it('never repeats a pending or invalidated record’s number — a cleared supporting set suppresses it until the next save', async () => {
    const payload = await payloadOf()
    expect(preparedMovementGuidance(row({ payload, status: 'invalidated' }), '2026-11-12')).toEqual({ kind: 'defaults', reason: 'invalidated' })
    expect(preparedMovementGuidance(row({ payload: null, status: 'pending', processed_at: null }), '2026-11-12')).toEqual({ kind: 'defaults', reason: 'pending' })
  })

  it('falls back to the still-valid demonstrated reference after a failed refresh or under another policy version', async () => {
    const payload = await payloadOf()
    const failed = preparedMovementGuidance(row({ payload, status: 'failed', error_code: 'refresh_timeout' }), '2026-11-12')
    expect(failed).toEqual({ kind: 'reference', load: { value: 100, unit: 'lb', per_hand: false }, reference: payload.reference, reason: 'refresh_failed' })
    const older = { ...payload, decision: { ...payload.decision!, rule_version: 'v4-advisory-load.0' } }
    expect(preparedMovementGuidance(row({ payload: older, policy_version: 'v4-advisory-load.0' }), '2026-11-12')).toMatchObject({ kind: 'reference', reason: 'older_policy' })
    expect(preparedMovementGuidance(row({ payload: { ...payload, reference: null }, status: 'failed', error_code: 'x' }), '2026-11-12')).toEqual({ kind: 'defaults', reason: 'no_reference' })
  })

  it('gives ordinary defaults for no record, no number or a payload this build cannot read', async () => {
    const payload = await payloadOf()
    expect(preparedMovementGuidance(null, '2026-11-12')).toEqual({ kind: 'defaults', reason: 'no_record' })
    const none = { ...payload, decision: { ...payload.decision!, kind: 'none' as const, suggested: null } }
    expect(preparedMovementGuidance(row({ payload: none }), '2026-11-12')).toEqual({ kind: 'defaults', reason: 'no_number' })
    expect(preparedMovementGuidance(row({ payload: { ...payload, version: 2 } }), '2026-11-12')).toEqual({ kind: 'defaults', reason: 'unreadable' })
  })
})

// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-011-04: defaults for new users, one-time initialization, a reproducible derivative', () => {
  it('a new user has no movement record and ordinary defaults; the first save writes only what exists', async () => {
    const first = performedSession('2026-11-09', [{ type: 'conditioning', blocks: amrap(600).blocks }], { state: 'active' })
    const { records, replay } = await preparedContextRecords(saving([], first))
    expect(replay).toBe(true)
    expect(keys(records)).toEqual([SESSION_SUMMARY_CONTEXT_KEY])
    expect(preparedMovementGuidance(undefined, '2026-11-10')).toEqual({ kind: 'defaults', reason: 'no_record' })
  })

  it('initializes existing history once: with no usable summary every context is written, and afterwards only affected ones', async () => {
    const { window, today } = increaseHistory()
    const initial = await preparedContextRecords(saving(window, today, { stored: [] }))
    expect(initial.replay).toBe(true)
    expect(keys(initial.records).sort()).toEqual([CURL_KEY, SQUAT_KEY, SESSION_SUMMARY_CONTEXT_KEY].sort())
    // A summary that is not ready is repaired the same way.
    const repair = await preparedContextRecords(saving(window, today, { stored: [{ ...allReady(SQUAT_KEY, CURL_KEY)[0], status: 'failed' }, ...allReady(SQUAT_KEY, CURL_KEY).slice(1)] }))
    expect(repair.replay).toBe(true)
    expect(keys(repair.records)).toHaveLength(3)
    const routine = await preparedContextRecords(saving(window, today, { stored: allReady(SQUAT_KEY, CURL_KEY) }))
    expect(routine.replay).toBe(false)
    expect(keys(routine.records)).toEqual([SESSION_SUMMARY_CONTEXT_KEY, SQUAT_KEY])
  })

  it('every record is reproducible from the confirmed observations alone and changes none of them', async () => {
    const { window, today } = increaseHistory()
    const frozen = deepFreeze(saving(window, today))
    const { computed } = await preparedContextRecords(frozen)
    // Recomputed from scratch, through a fresh derivation of the same payloads.
    const again = await preparedContextRecords(saving(window, today))
    expect(again.computed).toEqual(computed)
    for (const record of computed) expect(Object.keys(record).sort()).toEqual(['base_revision', 'context_key', 'equipment_used', 'evidence_digest', 'exercise_id', 'kind', 'payload', 'policy_version'])
  })
})

describe('AC-V4-011-05: accepted workouts stay as accepted; context affects only later prescriptions', () => {
  it('computes from the accepted prescriptions without changing them, and produces only prepared-context records', async () => {
    const { window, today } = increaseHistory()
    const accepted = deepFreeze(today)
    const input = saving(window, accepted)
    await expect(preparedContextRecords(input)).resolves.toBeTruthy()
    // The saving session's prescriptions are the ones it was accepted with, unchanged.
    expect(asCompleted(accepted, 'x')?.sections).toBe(accepted.sections)
    // The records name contexts and decisions, never a workout, block or prescription to rewrite.
    const { records } = await preparedContextRecords(input)
    for (const record of records) expect(JSON.stringify(record)).not.toMatch(/workout_exercise|prescription_id|block_id|session_id/)
  })
})
