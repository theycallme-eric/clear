/**
 * V4 TASK-018 (#782, REQ-018; AC-V4-018-01 … 03) — old and new sessions,
 * History, favorites and repeats keep their original meaning.
 *
 * The sessions are saved and read back through the transcribed session
 * functions (`session-double.ts`): `persist_session`, the logged sets,
 * `complete_session` and the three reconstructions, so what is read here is the
 * shape the database answers. The V4 session is composed by the offline
 * generation test double (the shipped pipeline, a recorded reply; no model is
 * called), and the explicit changed version of the legacy distance favorite is
 * the shipped `generate-section` pipeline on the same double.
 */
import { createElement } from 'react'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { createSessionsClient } from '../data/sessions'
import { seededCatalog } from '../test/seed-catalog'
import { createSessionDouble, type SessionDouble } from '../test/session-double'
import { reconstructionFixture, type SectionFixture } from '../test/workout-double'
import {
  ANCHOR_INDEX,
  CONDITIONING_INDEX,
  LEGACY_AMRAP_ROUNDS,
  LEGACY_ANCHOR_WEIGHT,
  LEGACY_TITLE,
  ROWER,
  legacyAcceptance,
  legacyChangedConditioning,
  rowPrescription,
  rowRecord,
  v4Acceptance,
} from '../test/v4-history-fixtures'
import { RANGE, THRUSTER } from '../test/v4-range-fixtures'
import { ROW } from '../test/v4-target-fixtures'
import {
  completion,
  createCompositionLane,
} from '../test/generation-reliability/composition-lane'
import { GUIDE_LANE, sectionReply } from '../test/v4-guide-fixtures'
import { LoggedSetTable } from '../ui/session-detail'
import { blockPrescription, conditioningFingerprint, likeForLike, type ConditioningSectionRead } from './conditioning'
import { favoriteProgression, compareRuns, personalBests, type FavoriteRun } from './favorite-progression'
import { favoriteDraft, restore } from './favorites'
import { NO_OVERRIDES, prescriptionSiteKey } from './load-suggestions'
import { reviewBriefing } from './review'
import {
  GENERATION_V4_ACCEPT,
  sessionAcceptanceSchema,
  type ExerciseSetLogRow,
  type LoadRange,
  type SessionAcceptance,
  type SessionReconstruction,
  type WorkoutExerciseRow,
} from './schemas'
import { sessionDetail } from './session-detail'
import { restartAcceptance } from './session-restart'
import { compositionSwapOptions, swapInComposition } from './swap'
import { acceptTargets, acceptedTargetText, preparedTargets } from './v4-accepted-target'
import { blockWork, recordedLoad } from './v4-comparable-work'
import { legacyDistanceNote, legacyDistanceSwapMessage, legacyDistanceTargets } from './v4-legacy-distance'
import { withSection } from './section-regeneration'
import { sessionProgress } from './workout-progress'

const HEAVY = 30_000
const OWNER = '00000000-0000-4000-8000-0000000000aa'
const PLACE = 'd0000001-0000-4000-8000-000000000000'
const URL = 'https://clear.test'
const TOKEN = 'history-access-token'
const WEIGHT = /\b\d+(\.\d+)?\s*(lb|kg)\b/

// ─────────────────────────────────────────────────────────────────────────────
// The store: sessions saved, logged and completed as the database does
// ─────────────────────────────────────────────────────────────────────────────

function store(): { double: SessionDouble; sessions: ReturnType<typeof createSessionsClient> } {
  const double = createSessionDouble({
    url: URL, anonKey: 'anon', users: { [TOKEN]: OWNER }, exerciseIds: seededCatalog().map((exercise) => exercise.id),
  })
  return { double, sessions: createSessionsClient({ url: URL, anonKey: 'anon', accessToken: TOKEN, fetch: double.fetch }) }
}

async function rpc(double: SessionDouble, name: string, args: Record<string, unknown>) {
  const answer = await double.fetch(`${URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: 'anon', Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  })
  expect(answer.ok, `${name} (${answer.status})`).toBe(true)
  return answer.json() as Promise<unknown>
}

type SetValues = Partial<ExerciseSetLogRow>

/**
 * A completed session: accepted, started, its sets logged against the rows
 * Start saved (by movement), then completed. Answers its id.
 */
async function completed(
  { double, sessions }: ReturnType<typeof store>,
  acceptance: SessionAcceptance,
  sets: Readonly<Record<string, readonly SetValues[]>>,
): Promise<string> {
  const accepted = await sessions.accept(OWNER, acceptance)
  if (!accepted.ok) throw new Error(`accept failed: ${accepted.error.code}`)
  const id = accepted.value.session.id
  const started = await sessions.start(id)
  if (!started.ok) throw new Error(`start failed: ${started.error.code}`)
  for (const entry of accepted.value.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))) {
    for (const [index, values] of (sets[entry.exercise.exercise_id] ?? []).entries()) {
      double.logSet({ workout_exercise_id: entry.exercise.id, set_number: index + 1, weight_unit: 'lb', ...values })
    }
  }
  await rpc(double, 'complete_session', { p_session_id: id, p_actual_duration_mins: 44 })
  return id
}

async function performed(sessions: ReturnType<typeof store>['sessions'], id: string): Promise<SessionReconstruction> {
  const answer = await sessions.asPerformed(id)
  if (!answer.ok) throw new Error(`as performed failed: ${answer.error.code}`)
  return answer.value
}

async function intended(sessions: ReturnType<typeof store>['sessions'], id: string): Promise<SessionReconstruction> {
  const answer = await sessions.asIntendedAtStart(id)
  if (!answer.ok) throw new Error(`as intended failed: ${answer.error.code}`)
  return answer.value
}

const LEGACY_SETS: Record<string, readonly SetValues[]> = {
  rdl: [
    { actual_reps: 5, weight: 60, rpe: 8 },
    { actual_reps: 5, weight: 60, rpe: 8.5 },
  ],
  [ROWER.exerciseId]: [{ actual_distance: 500, actual_distance_unit: 'm', weight: null }],
}

const V4_SETS: Record<string, readonly SetValues[]> = {
  [ROW.exerciseId]: [{ actual_reps: 10, weight: 30, effort: 'about_right' }],
  // Outside the 20–25 lb per hand range: the set's one actual weight.
  [THRUSTER.exerciseId]: [{ actual_reps: 8, weight: 30, effort: 'too_hard' }],
}

const exercises = (view: ReturnType<typeof sessionDetail>) =>
  view.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))

const exerciseNamed = (view: ReturnType<typeof sessionDetail>, name: string) => {
  const found = exercises(view).find((exercise) => exercise.name === name)
  if (found === undefined) throw new Error(`${name} is not in the detail`)
  return found
}

const prescriptions = (acceptance: SessionAcceptance) =>
  acceptance.workout.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))

/**
 * A composition as the database keeps it: `anchor_relationship` has no column
 * (`insert_prescription` drops it), so a restore states `neutral` for every
 * movement — the same column values, in the same places.
 */
function asStored<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (key, entry: unknown) => (key === 'anchor_relationship' ? undefined : entry))) as T
}

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-018-01 — what was prescribed and performed on that date
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-018-01 /history/:id shows what was prescribed and performed on that date, old and new', () => {
  it('reads a legacy session as recorded: the distance target and metres, the single prescribed weight, numeric RPE', { timeout: HEAVY }, async () => {
    const lane = store()
    const id = await completed(lane, legacyAcceptance(PLACE, '2026-11-20'), LEGACY_SETS)
    const view = sessionDetail(await performed(lane.sessions, id), { weightUnit: 'lb' })

    expect(view.title).toBe(LEGACY_TITLE)
    expect(view.day).toBe('Fri 20 Nov 2026')
    // Legacy distance: prescribed in metres and performed in metres — never seconds.
    const rower = exerciseNamed(view, ROWER.name)
    expect(rower.prescription).toBe('1 × 500 m')
    expect(rower.sets.map((set) => [set.distance, set.duration, set.reps])).toEqual([['500 m', null, null]])
    // The single prescribed weight states itself in the target slot; the set table keeps the actuals.
    const anchor = exerciseNamed(view, 'rdl')
    expect(anchor.target).toBe(`${LEGACY_ANCHOR_WEIGHT} lb`)
    expect(anchor.sets.map((set) => [set.weight, set.reps])).toEqual([['60 lb', '5 reps'], ['60 lb', '5 reps']])
    // Numeric RPE preserved exactly, never a category.
    expect(anchor.sets.map((set) => [set.rpe, set.effort])).toEqual([['RPE 8', null], ['RPE 8.5', null]])
    // With the unit unread, the number is stated without a guessed one.
    expect(exerciseNamed(sessionDetail(await performed(lane.sessions, id)), 'rdl').target).toBe('60')
    // The structured warm-up stays structured.
    expect(view.sections[0].type).toBe('warmup')
    expect(view.sections[0].blocks).toHaveLength(1)
  })

  it('reads a V4 session as recorded: guides, the accepted target and the range as guidance, the actual weights and categorical Effort', { timeout: HEAVY }, async () => {
    const lane = store()
    const acceptance = await v4Acceptance(PLACE, '2026-12-01', OWNER)
    const id = await completed(lane, acceptance, V4_SETS)
    const record = await performed(lane.sessions, id)
    const view = sessionDetail(record, { weightUnit: 'lb' })

    // Guides are saved as guides (no blocks).
    expect(view.sections.map((section) => [section.type, section.blocks.length])).toEqual([
      ['warmup', 0], ['primary_lift', 1], ['accessory', 2], ['conditioning', 1], ['cooldown', 0],
    ])
    expect(record.sections[0].section.preparation_guide).not.toBeNull()
    // The accepted target as accepted that day; the set's 30 lb is its own actual.
    const row = exerciseNamed(view, ROW.name)
    expect(row.target).toBe('25 lb per hand')
    expect(row.sets.map((set) => [set.weight, set.effort, set.rpe])).toEqual([['30 lb', 'about_right', null]])
    // The range is the target slot's guidance, never a performed weight.
    const thruster = exerciseNamed(view, THRUSTER.name)
    expect(thruster.target).toBe('20–25 lb per hand')
    expect(thruster.sets.map((set) => set.weight)).toEqual(['30 lb'])
    expect(JSON.stringify(thruster.sets)).not.toMatch(/20|25|22\.5/)
  })

  it('never reads today’s recommendation: a later prepared record changes nothing History states', { timeout: HEAVY }, async () => {
    const lane = store()
    const acceptance = await v4Acceptance(PLACE, '2026-12-01', OWNER)
    const id = await completed(lane, acceptance, V4_SETS)
    const before = JSON.stringify(sessionDetail(await performed(lane.sessions, id), { weightUnit: 'lb' }))
    // Today a refreshed record would suggest 35 lb per hand for the same row.
    const today = preparedTargets({ acceptance, contexts: [rowRecord(OWNER, 35)], weightUnit: 'lb' })
    expect([...today.values()].map((target) => target.suggested.value)).toEqual([35])
    const after = JSON.stringify(sessionDetail(await performed(lane.sessions, id), { weightUnit: 'lb' }))
    expect(after).toBe(before)
    expect(after).not.toContain('35 lb')
  })

  it('titles the set table Effort, with a legacy RPE as its number and a V4 set as its category', () => {
    render(createElement(LoggedSetTable, {
      label: 'Sets logged for rdl',
      sets: [
        { key: 'a', setNumber: 1, isWarmup: false, reps: '5 reps', weight: '60 lb', rpe: 'RPE 8', effort: null, duration: null, distance: null },
        { key: 'b', setNumber: 2, isWarmup: false, reps: '10 reps', weight: '30 lb', rpe: null, effort: 'about_right', duration: null, distance: null },
        { key: 'c', setNumber: 3, isWarmup: false, reps: '10 reps', weight: null, rpe: null, effort: null, duration: null, distance: null },
      ],
    }))
    const table = screen.getByRole('table', { name: 'Sets logged for rdl' })
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Set', 'Weight', 'Reps', 'Effort'])
    expect(within(table).queryByRole('columnheader', { name: 'RPE' })).toBeNull()
    const rows = within(table).getAllByRole('row').slice(1)
    expect(within(rows[0]).getByText('RPE 8')).toBeInTheDocument()
    expect(within(rows[1]).getByRole('img', { name: 'Effort: about right' })).toBeInTheDocument()
    expect(rows[1].textContent).not.toMatch(/RPE/)
    expect(within(rows[2]).getAllByText('not logged')).toHaveLength(2)

    // The same cells read as TASK-019's live History proof reads them (its
    // `historySets`): an image's accessible name, then the cell's text.
    const reading = rows.map((row) => [...row.children].map((cell) => {
      const named = [...cell.querySelectorAll('[role="img"][aria-label]')].map((image) => image.getAttribute('aria-label') ?? '')
      return [...named, (cell.textContent ?? '').replace(/\s+/g, ' ').trim()].filter((part) => part !== '').join(' ')
    }))
    expect(reading).toEqual([
      ['1', '60 lb', '5 reps', 'RPE 8'],
      ['2', '30 lb', '10 reps', 'Effort: about right'],
      ['3', '–not logged', '10 reps', '–not logged'],
    ])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-018-02 — repeats keep the original; adapted repeats are new prescriptions
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-018-02 a favorite or restart keeps the original; an adapted repeat is a new accepted prescription', () => {
  it('repeats a legacy distance favorite exactly — restore, restart and Start keep 500 m in metres', { timeout: HEAVY }, async () => {
    const lane = store()
    const id = await completed(lane, legacyAcceptance(PLACE, '2026-11-20'), LEGACY_SETS)
    const record = await intended(lane.sessions, id)
    const draft = favoriteDraft(record)
    if (!draft.ok) throw new Error('the favorite draft was refused')
    // A snapshot with no V4 shape stays readable by a 4.2.0 client.
    expect(draft.value.snapshot_contract_version).toBe('4.2.0')

    const favorite = restore({
      id: 'f0000001-0000-4000-8000-000000000000', user_id: OWNER, original_session_id: id,
      workout_snapshot: draft.value.workout_snapshot, snapshot_contract_version: draft.value.snapshot_contract_version,
      title: draft.value.title, session_focus: draft.value.session_focus, intensity: draft.value.intensity,
      duration_mins: draft.value.duration_mins, times_completed: 1, last_completed_at: null,
      created_at: '2026-11-20T19:00:00+00:00', updated_at: '2026-11-20T19:00:00+00:00',
    } as Parameters<typeof restore>[0], '2026-12-07')
    const restarted = restartAcceptance(record, '2026-12-07')
    for (const repeat of [favorite, restarted]) {
      if (!repeat.ok) throw new Error('the repeat was refused')
      expect(repeat.value.date).toBe('2026-12-07')
      expect(asStored(repeat.value.workout)).toEqual(asStored(legacyAcceptance(PLACE, '2026-11-20').workout))
      const row = prescriptions(repeat.value).find((exercise) => exercise.exercise_id === ROWER.exerciseId)!
      expect(row).toMatchObject({ modality: 'distance', target_value: 500, distance_unit: 'm' })
      // Review states it as saved, and says so explicitly.
      expect(reviewBriefing(repeat.value, 'lb').sections[CONDITIONING_INDEX].blocks[0].exercises[0].prescription).toBe('1 × 500 m')
      expect(legacyDistanceNote(repeat.value)).toBe(
        'Kept exactly: rowing machine 500 m stays a distance target. New work uses reps or time — regenerate Conditioning for a reps-or-time version.',
      )
    }

    // Start saves it exactly: the new session's row is still 500 m, the original untouched.
    if (!favorite.ok) throw new Error('unreachable')
    const repeatId = await completed(lane, favorite.value, {})
    const repeatRow = (await performed(lane.sessions, repeatId)).sections[CONDITIONING_INDEX].blocks[0].exercises[0].exercise
    expect(repeatRow).toMatchObject({ exercise_id: ROWER.exerciseId, modality: 'distance', target_value: 500, distance_unit: 'm' })
    const original = await performed(lane.sessions, id)
    expect(original.sections[CONDITIONING_INDEX].blocks[0].exercises[0].set_logs.map((set) => set.actual_distance)).toEqual([500])
    expect(original.sections[ANCHOR_INDEX].blocks[0].exercises[0].set_logs.map((set) => set.rpe)).toEqual([8, 8.5])
  })

  it('offers the legacy distance slot no replacement — it says why and names the explicit changed version', () => {
    const repeat = legacyAcceptance(PLACE, '2026-12-07')
    const site = prescriptionSiteKey(CONDITIONING_INDEX, 0, 0)
    expect(legacyDistanceTargets(repeat).map((target) => [target.site, target.reading, target.changeable]))
      .toEqual([[site, 'rowing machine 500 m', true]])
    // TASK-010's rule stands: no movement may inherit the metres.
    const pool = [{ section: 'conditioning' as const, candidates: [{ exerciseId: 'jump-rope', name: 'Jump rope', usableEquipment: ['bodyweight'] }] }]
    expect(compositionSwapOptions(pool as never, repeat, site)).toEqual([])
    expect(legacyDistanceSwapMessage(repeat, site)).toBe(
      'rowing machine 500 m is a distance target, and a replacement can’t take a distance: new work uses reps or time. Keep it exactly, or regenerate Conditioning for a reps-or-time version.',
    )
    expect(legacyDistanceSwapMessage(repeat, prescriptionSiteKey(CONDITIONING_INDEX, 0, 1))).toBeNull()
    // A V4 composition holds no distance work and says nothing.
    expect(legacyDistanceNote({ ...repeat, workout: withSection(repeat.workout, CONDITIONING_INDEX, legacyChangedConditioning()) })).toBeNull()
  })

  it('makes the explicit compatible changed version by regenerating the section: reps or time there, everything else as saved', { timeout: HEAVY }, async () => {
    const repeat = legacyAcceptance(PLACE, '2026-12-07')
    const lane = createCompositionLane(GUIDE_LANE, [completion(sectionReply(legacyChangedConditioning()))])
    const answer = await lane.regenerateSection(
      { request_id: 'req_task018_changed', mode: 'section', section_index: CONDITIONING_INDEX, acceptance: { ...repeat, location_id: '00000000-0000-4000-8000-0000000000bb' } },
      GENERATION_V4_ACCEPT,
    )
    expect(answer.status).toBe(200)
    const changed = sessionAcceptanceSchema.parse((answer.body as { acceptance: unknown }).acceptance) as SessionAcceptance
    const section = changed.workout.sections[CONDITIONING_INDEX]
    expect(section.blocks.flatMap((block) => block.exercises.map((exercise) => exercise.modality)).every((modality) => modality === 'reps' || modality === 'time')).toBe(true)
    expect(JSON.stringify(section)).not.toContain('distance_unit":"m')
    changed.workout.sections.forEach((entry, index) => {
      if (index !== CONDITIONING_INDEX) expect(entry).toEqual(repeat.workout.sections[index])
    })
    expect(legacyDistanceNote(changed)).toBeNull()
  })

  it('accepts an adapted repeat as a new prescription and leaves the favorite and the original session as they were', { timeout: HEAVY }, async () => {
    const lane = store()
    const original = await v4Acceptance(PLACE, '2026-12-01', OWNER)
    const id = await completed(lane, original, V4_SETS)
    const record = await intended(lane.sessions, id)
    const draft = favoriteDraft(record)
    if (!draft.ok) throw new Error('the favorite draft was refused')
    expect(draft.value.snapshot_contract_version).toBe('4.3.0')
    const restarted = restartAcceptance(record, '2026-12-07')
    if (!restarted.ok) throw new Error('the restart was refused')
    const repeat = restarted.value
    // The repeat keeps the original prescription: 25 lb per hand with its provenance, the range.
    expect(acceptedTargetText(rowPrescription(repeat))).toBe('25 lb per hand')
    expect(asStored(rowPrescription(repeat))).toEqual(asStored(rowPrescription(original)))
    expect(prescriptions(repeat).find((exercise) => exercise.exercise_id === THRUSTER.exerciseId)?.load_range).toEqual(RANGE)

    // No current guidance: the exact original is what Review shows and Start saves.
    expect(acceptTargets(repeat, preparedTargets({ acceptance: repeat, contexts: [], weightUnit: 'lb' }), NO_OVERRIDES)).toBe(repeat)

    // Today's record suggests 35: the adapted repeat accepts it as a new prescription.
    const adapted = acceptTargets(repeat, preparedTargets({ acceptance: repeat, contexts: [rowRecord(OWNER, 35)], weightUnit: 'lb' }), NO_OVERRIDES)
    expect(acceptedTargetText(rowPrescription(adapted))).toBe('35 lb per hand')
    expect(rowPrescription(adapted).load_recommendation?.decision.kind).toBe('increase')
    const adaptedId = await completed(lane, adapted, {})
    expect(adaptedId).not.toBe(id)
    const saved = (await performed(lane.sessions, adaptedId)).sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))
      .find((entry) => entry.exercise.exercise_id === ROW.exerciseId)!
    expect(saved.exercise).toMatchObject({ load_type: 'absolute', load_value: 35 })
    expect(saved.set_logs).toEqual([])

    // The original session and the favorite still say 25, with the original sets.
    const kept = (await performed(lane.sessions, id)).sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))
      .find((entry) => entry.exercise.exercise_id === ROW.exerciseId)!
    expect(kept.exercise).toMatchObject({ load_type: 'absolute', load_value: 25 })
    expect(kept.set_logs.map((set) => [set.weight, set.effort])).toEqual([[30, 'about_right']])
    expect(JSON.stringify(draft.value.workout_snapshot)).toContain('"load_value":25')
    expect(JSON.stringify(draft.value.workout_snapshot)).not.toContain('"load_value":35')
  })

  it('never carries an accepted target to a swapped-in movement on Review; undo restores it', { timeout: HEAVY }, async () => {
    const lane = store()
    const original = await v4Acceptance(PLACE, '2026-12-01', OWNER)
    const id = await completed(lane, original, V4_SETS)
    const restarted = restartAcceptance(await intended(lane.sessions, id), '2026-12-07')
    if (!restarted.ok) throw new Error('the restart was refused')
    const repeat = restarted.value
    const site = prescriptionSiteKey(2, 0, 0)
    expect(acceptedTargetText(rowPrescription(repeat))).toBe('25 lb per hand')

    const swapped = swapInComposition(repeat, site, { exerciseId: 'pendlay-row', equipment: 'barbell' }, repeat)
    const replacement = swapped.workout.sections[2].blocks[0].exercises[0]
    expect(replacement.exercise_id).toBe('pendlay-row')
    expect(replacement.load_recommendation).toBeUndefined()
    expect(replacement).toMatchObject({ load_type: 'none', load_value: null, sets: 3, target_min: 8, target_max: 12 })
    expect(acceptedTargetText(replacement)).toBeNull()
    // The briefing states no number for it; Start would save none.
    expect(reviewBriefing(swapped, 'lb').sections[2].blocks[0].exercises[0].load ?? '').not.toMatch(WEIGHT)
    expect(sessionAcceptanceSchema.safeParse(swapped).success).toBe(true)

    const undone = swapInComposition(swapped, site, { exerciseId: ROW.exerciseId, equipment: ROW.equipment }, repeat)
    expect(undone.workout.sections[2].blocks[0].exercises[0]).toEqual(rowPrescription(repeat))

    // A legacy single weight with no provenance still travels with the slot, as before.
    const legacy = legacyAcceptance(PLACE, '2026-12-07')
    const legacySwap = swapInComposition(legacy, prescriptionSiteKey(ANCHOR_INDEX, 0, 0), { exerciseId: 'goblet-squat', equipment: 'dumbbells' })
    expect(legacySwap.workout.sections[ANCHOR_INDEX].blocks[0].exercises[0]).toMatchObject({ load_type: 'absolute', load_value: 60 })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-018-03 — no false equivalent best or like-for-like comparison
// ─────────────────────────────────────────────────────────────────────────────

/** A run of a favorite: one AMRAP of `members`, scored at `rounds`. */
function amrapRun(
  day: string,
  rounds: number,
  members: { prescription: Partial<WorkoutExerciseRow>; setLogs?: Partial<ExerciseSetLogRow>[] }[],
): FavoriteRun {
  const sections: SectionFixture[] = [{
    title: 'Conditioning',
    sectionType: 'conditioning',
    blocks: [{
      structureType: 'amrap', timerSeconds: 600, timerType: 'countdown',
      result: { rounds_completed: rounds },
      exercises: members.map((member) => ({ status: 'completed' as const, ...member })),
    }],
  }]
  return {
    sessionId: `session-${day}`,
    completedAt: `${day}T19:00:00+00:00`,
    performed: reconstructionFixture({ session: { date: day, completed_at: `${day}T19:00:00+00:00` }, sections }),
  }
}

const THRUSTER_ROW: Partial<WorkoutExerciseRow> = { exercise_id: THRUSTER.exerciseId, equipment_used: THRUSTER.equipment, sets: null, target_value: 8, load_type: 'none' }
const ranged = (range: LoadRange = RANGE): Partial<WorkoutExerciseRow> => ({ ...THRUSTER_ROW, load_range: range })
const BURPEE_ROW: Partial<WorkoutExerciseRow> = { exercise_id: 'burpees', equipment_used: 'bodyweight', sets: null, target_value: 10, load_type: 'bodyweight' }

/** The composition Review holds for the AMRAP's favorite, from a run's own rows. */
function compositionOf(run: FavoriteRun): SessionAcceptance {
  const base = legacyAcceptance(PLACE, '2026-12-07')
  const held = run.performed.sections[0].blocks[0]
  return {
    ...base,
    workout: {
      ...base.workout,
      sections: [{
        section_type: 'conditioning', section_title: 'Conditioning', section_notes: null,
        blocks: [{
          structure_type: held.block.structure_type, rounds: held.block.rounds, timer_type: held.block.timer_type,
          timer_seconds: held.block.timer_seconds, round_rest_seconds: held.block.round_rest_seconds,
          rep_scheme: held.block.rep_scheme, block_notes: null,
          exercises: held.exercises.map(({ exercise }) => ({
            exercise_id: exercise.exercise_id, equipment: exercise.equipment_used, session_function: 'conditioning',
            anchor_relationship: 'complementary', modality: exercise.modality, sets: exercise.sets,
            target_kind: exercise.target_kind, target_value: exercise.target_value, target_min: exercise.target_min,
            target_max: exercise.target_max, target_sequence: exercise.target_sequence, per_side: exercise.per_side,
            distance_unit: exercise.distance_unit, rest_seconds: exercise.rest_seconds, tempo: exercise.tempo,
            load_type: exercise.load_type ?? 'none', load_value: exercise.load_value, is_interval_exercise: exercise.is_interval_exercise,
            ...(exercise.load_range === null || exercise.load_range === undefined ? {} : { load_range: exercise.load_range as LoadRange }),
          })) as SessionAcceptance['workout']['sections'][number]['blocks'][number]['exercises'],
        }],
      }],
    },
  }
}

describe('AC-V4-018-03 matching ranges or a changed composition never show a false equivalent best or comparison', () => {
  it('still compares identical work (the control)', () => {
    const runs = [
      amrapRun('2026-11-01', 6, [{ prescription: BURPEE_ROW }]),
      amrapRun('2026-11-08', 7, [{ prescription: BURPEE_ROW }]),
    ]
    const progression = favoriteProgression(runs, { composition: compositionOf(runs[1]) })
    expect(progression.bests.map((best) => [best.display, best.setOn])).toEqual([['7 rounds', 'Sun 8 Nov 2026']])
    expect(progression.deltas.map((delta) => delta.change)).toEqual(['1 round more'])
  })

  it('draws no best and no comparison across a changed composition at the same position', () => {
    const original = amrapRun('2026-11-01', 9, [{ prescription: BURPEE_ROW }])
    const changed = amrapRun('2026-11-08', 6, [{ prescription: { ...BURPEE_ROW, exercise_id: 'mountain-climbers', modality: 'time', target_value: 40 } }])
    expect(compareRuns(changed, original)).toEqual([])
    // Repeating the original: its best is the original's only; the changed run is no rival.
    expect(personalBests([original, changed], { composition: compositionOf(original) }).map((best) => [best.display, best.setOn]))
      .toEqual([['9 rounds', 'Sun 1 Nov 2026']])
    // Repeating the changed version: never the original's 9 rounds.
    const forChanged = favoriteProgression([original, changed], { composition: compositionOf(changed) })
    expect(forChanged.bests.map((best) => best.display)).toEqual(['6 rounds'])
    expect(forChanged.deltas).toEqual([])
    // Both runs stay in the history, as what happened.
    expect(forChanged.history.map((entry) => entry.headline)).toEqual(['AMRAP 6 rounds', 'AMRAP 9 rounds'])
    // A changed prescription at the same movement (another range or load) is changed work too.
    expect(blockWork(original.performed.sections[0].blocks[0].block, [ranged()].map((row) => ({ ...original.performed.sections[0].blocks[0].exercises[0].exercise, ...row }))))
      .not.toBe(blockWork(original.performed.sections[0].blocks[0].block, [ranged({ ...RANGE, upper: 30 })].map((row) => ({ ...original.performed.sections[0].blocks[0].exercises[0].exercise, ...row }))))
  })

  it('states the saved best for the favorite restored as it was, and none for its regenerated changed version', { timeout: HEAVY }, async () => {
    const lane = store()
    const id = await completed(lane, legacyAcceptance(PLACE, '2026-11-20'), LEGACY_SETS)
    // The AMRAP the legacy session scored.
    const held = (await performed(lane.sessions, id)).sections[CONDITIONING_INDEX].blocks[0]
    lane.double.recordBlockResult({ block_id: held.block.id, rounds_completed: LEGACY_AMRAP_ROUNDS })
    const run: FavoriteRun = { sessionId: id, completedAt: '2026-11-20T19:00:00+00:00', performed: await performed(lane.sessions, id) }
    const draft = favoriteDraft(await intended(lane.sessions, id))
    if (!draft.ok) throw new Error('the favorite draft was refused')
    const exact = restore({
      id: 'f0000001-0000-4000-8000-000000000000', user_id: OWNER, original_session_id: id,
      workout_snapshot: draft.value.workout_snapshot, snapshot_contract_version: draft.value.snapshot_contract_version,
      title: draft.value.title, session_focus: draft.value.session_focus, intensity: draft.value.intensity,
      duration_mins: draft.value.duration_mins, times_completed: 1, last_completed_at: null,
      created_at: '2026-11-20T19:00:00+00:00', updated_at: '2026-11-20T19:00:00+00:00',
    } as Parameters<typeof restore>[0], '2026-12-07')
    if (!exact.ok) throw new Error('the restore was refused')

    // The favorite as restored is the same work: its recorded best is stated.
    expect(favoriteProgression([run], { composition: exact.value }).bests.map((best) => [best.label, best.display]))
      .toEqual([['Conditioning · AMRAP', `${LEGACY_AMRAP_ROUNDS} rounds`]])
    // Its explicit changed version is not: no best, and the run stays in the history.
    const changed = { ...exact.value, workout: withSection(exact.value.workout, CONDITIONING_INDEX, legacyChangedConditioning()) }
    const forChanged = favoriteProgression([run], { composition: changed })
    expect(forChanged.bests).toEqual([])
    expect(forChanged.history.map((entry) => [entry.headline, entry.holdsBest])).toEqual([[`AMRAP ${LEGACY_AMRAP_ROUNDS} rounds`, false]])
    // A swap on Review is a changed composition too.
    const swapped = swapInComposition(exact.value, prescriptionSiteKey(CONDITIONING_INDEX, 0, 1), { exerciseId: 'mountain-climbers', equipment: 'bodyweight' })
    expect(favoriteProgression([run], { composition: swapped }).bests).toEqual([])
  })

  it('does not compare matching suggested ranges when the load used was not recorded — the unknown is kept', () => {
    const runs = [
      amrapRun('2026-11-01', 5, [{ prescription: ranged() }, { prescription: BURPEE_ROW }]),
      amrapRun('2026-11-08', 8, [{ prescription: ranged() }, { prescription: BURPEE_ROW }]),
    ]
    const progression = favoriteProgression(runs, { composition: compositionOf(runs[1]) })
    expect(progression.bests).toEqual([])
    expect(progression.deltas).toEqual([])
    expect(progression.comparisonLabel).toBeNull()
    expect(progression.history.map((entry) => [entry.headline, entry.holdsBest])).toEqual([['AMRAP 8 rounds', false], ['AMRAP 5 rounds', false]])
    expect(JSON.stringify(progression)).not.toMatch(/20 lb|25 lb|22\.5/)
  })

  it('compares ranged runs only at the same recorded load, and names that load', () => {
    const at = (day: string, rounds: number, weight: number | null) =>
      amrapRun(day, rounds, [
        { prescription: ranged(), setLogs: weight === null ? [] : [{ set_number: 1, weight, weight_unit: 'lb', actual_reps: 8 }] },
        { prescription: BURPEE_ROW },
      ])
    const same = [at('2026-11-01', 5, 25), at('2026-11-08', 6, 25)]
    const progression = favoriteProgression(same, { composition: compositionOf(same[1]) })
    expect(progression.bests.map((best) => [best.label, best.display])).toEqual([['Conditioning · AMRAP · db thruster 25 lb', '6 rounds']])
    // The rounds, at the same recorded load; and the thruster's own recorded top sets.
    expect(progression.deltas.map((delta) => [delta.kind, delta.change])).toEqual([['rounds', '1 round more'], ['weight', 'Same weight']])

    // At 20 lb then 25 lb: two different pieces of work, no delta between them.
    const differing = [at('2026-11-01', 9, 20), at('2026-11-08', 6, 25)]
    // The rounds are not compared; what is compared is the recorded load itself.
    expect(compareRuns(differing[1], differing[0]).map((delta) => [delta.kind, delta.current, delta.previous]))
      .toEqual([['weight', '25 lb', '20 lb']])
    expect(favoriteProgression(differing, { composition: compositionOf(differing[1]) }).bests.map((best) => [best.label, best.display]))
      .toEqual([['Conditioning · AMRAP · db thruster 20 lb', '9 rounds'], ['Conditioning · AMRAP · db thruster 25 lb', '6 rounds']])
  })

  it('reads a recorded load only from what was recorded: none or mixed is unknown, never a bound or the midpoint', () => {
    const set = (weight: number | null, unit: 'lb' | 'kg' = 'lb', warmup = false) => ({ is_warmup_set: warmup, weight, weight_unit: unit })
    expect(recordedLoad({ set_logs: [] })).toEqual({ kind: 'unknown' })
    expect(recordedLoad({ set_logs: [set(null)] })).toEqual({ kind: 'unknown' })
    expect(recordedLoad({ set_logs: [set(25), set(30)] })).toEqual({ kind: 'unknown' })
    expect(recordedLoad({ set_logs: [set(10, 'lb', true), set(25), set(25)] })).toEqual({ kind: 'known', value: 25, unit: 'lb' })
    expect(recordedLoad({ set_logs: [], movement_result: { weight: 24, weight_unit: 'kg' } })).toEqual({ kind: 'known', value: 24, unit: 'kg' })
  })

  it('compares a top set only under the same target', () => {
    const lift = (day: string, weight: number, target: Partial<WorkoutExerciseRow>) => ({
      sessionId: `lift-${day}`,
      completedAt: `${day}T19:00:00+00:00`,
      performed: reconstructionFixture({
        session: { date: day, completed_at: `${day}T19:00:00+00:00` },
        sections: [{ sectionType: 'primary_lift', blocks: [{ exercises: [{ status: 'completed', prescription: target, setLogs: [{ set_number: 1, weight, weight_unit: 'kg', actual_reps: 5 }] }] }] }],
      }),
    })
    expect(compareRuns(lift('2026-11-08', 100, { target_value: 5 }), lift('2026-11-01', 90, { target_value: 5 })).map((delta) => delta.change))
      .toEqual(['10 kg heavier'])
    expect(compareRuns(lift('2026-11-08', 100, { target_value: 5 }), lift('2026-11-01', 90, { target_value: 12 }))).toEqual([])
  })

  it('shows no like-for-like conditioning comparison for a ranged piece on /workout, and keeps it for identical unranged work', () => {
    const blockOf = (run: FavoriteRun) => sessionProgress({
      session: run.performed.session,
      state: 'active',
      sections: run.performed.sections.map((entry) => ({
        section: entry.section,
        blocks: entry.blocks.map((held) => ({ block: held.block, exercises: held.exercises.map(({ exercise, set_logs }) => ({ exercise, set_logs })) })),
      })),
    }).sections[0].blocks[0]
    // A history read holding the identical piece, by the fingerprint the read itself computes.
    const history = (block: ReturnType<typeof blockOf>): ConditioningSectionRead[] => [{
      sessionId: 'earlier', blockId: 'earlier-block', date: '2026-11-01', intensity: 6, format: 'amrap',
      fingerprint: conditioningFingerprint(blockPrescription(block)), completion: 'complete', perceivedEffort: null,
      score: { format: 'amrap', unit: 'reps_per_minute', value: 1, label: '1 reps/min', completedUnderCap: null },
    }]
    const plain = blockOf(amrapRun('2026-11-08', 6, [{ prescription: THRUSTER_ROW }, { prescription: BURPEE_ROW }]))
    expect(likeForLike(plain, { roundsCompleted: 6 }, history(plain)).comparison).not.toBeNull()
    const rangedBlock = blockOf(amrapRun('2026-11-08', 6, [{ prescription: ranged() }, { prescription: BURPEE_ROW }]))
    // Matching fingerprints, matching ranges: still no comparison, and nothing said of the history.
    expect(conditioningFingerprint(blockPrescription(rangedBlock))).toBe(conditioningFingerprint(blockPrescription(plain)))
    expect(likeForLike(rangedBlock, { roundsCompleted: 6 }, history(rangedBlock))).toMatchObject({ comparison: null, absence: null })
  })
})
