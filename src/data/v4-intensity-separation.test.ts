/**
 * Workout V4 TASK-007 (#771) — REQ-007: Intensity changes conditioning demand
 * only. The task's focused check.
 *
 *   AC-V4-007-01  two requests identical but for Intensity reach Review with
 *                 identical lifting sets, reps, load guidance, RIR and rest for
 *                 the anchor and the accessories; only conditioning work/time
 *                 demand differs, and both stay inside the same session budget.
 *   AC-V4-007-02  server weight filling, Review's load suggestion and the
 *                 acceptance built from it read no intensity; Home's averaged
 *                 prescribed intensity is no generation input; deload and
 *                 re-entry keep their own caps.
 *   AC-V4-007-03  ineligible conditioning or Recovery: Intensity reaches no
 *                 lifting. Eligible but omitted: the saved session records the
 *                 request's conditioning-only meaning with a composition that
 *                 holds no conditioning — no applied conditioning effect — and
 *                 the workout carries no Intensity label.
 *   AC-V4-007-04  the request carries the slider value with a versioned compact
 *                 conditioning directive, serialized identically by full,
 *                 section and swap composition; the slider value is never
 *                 stored or read as measured exertion or effort.
 *
 * Offline: the full path runs through the offline generation test double —
 * `composition-lane.ts` mounts the shipped `generate-workout` pipeline (prompt,
 * validator, bounded retry, hydration, the gated producers) with recorded model
 * replies over the committed seed — and saves through the real sessions client
 * into the transcribed `persist_session`. A global `fetch` guard fails the file
 * if anything else is reached. No model is called; nothing is metered.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createHistoryClient } from './history'
import { createSessionsClient } from './sessions'
import { createGenerationDatabase } from '../../supabase/functions/_shared/generate.ts'
import { DURATION_TOLERANCE, estimateDuration } from '../../supabase/functions/_shared/duration.ts'
import {
  PROMPT_VERSION,
  buildUserMessage,
  resolveEffectiveRequest,
} from '../../supabase/functions/_shared/prompt.ts'
import {
  requestMeaningForReader,
  withRequestMeaning,
} from '../../supabase/functions/_shared/request-meaning.ts'
import {
  assembleSwapPrompt,
  resolveSwapScope,
  swapDirective,
  swapPromptInput,
} from '../../supabase/functions/_shared/swap.ts'
import {
  DELOAD_RPE_CAP,
  LIFTING_TARGET_RIR,
  RE_ENTRY_RPE_CAP,
  fillSuggestedLoads,
  resolveTargetRir,
  type AnchorFact,
} from '../../supabase/functions/_shared/weight-fill.ts'
import {
  CONDITIONING_DIRECTIVE_KEY,
  INTENSITY_DIRECTIVE_VERSION,
  acceptanceIntensityEffect,
  conditioningDemandOf,
  conditioningDirectiveFor,
  intensityEffectOf,
  intensityLabelOf,
  serializeConditioningDirective,
} from '../state/conditioning-intensity'
import { COMPOSITION_POLICY_VERSION } from '../state/composition-policy'
import { favoriteDraft, favoriteEntry } from '../state/favorites'
import { initialDraft, requestFrom, resolveGeneration, withIntensity } from '../state/generation-form'
import { historyEntries, type HistorySessionEntry } from '../state/history'
import { recentWorkouts } from '../state/home'
import { INTENSITY_BY_GOAL } from '../state/intensity'
import { acceptTargets, preparedTargets } from '../state/v4-accepted-target'
import { ADVISORY_POLICY_VERSION } from '../state/v4-prepared-versions'
import { rowPayload, targetContextRow } from '../test/v4-target-fixtures'
import { programIntensityStart, resolveProgram } from '../state/program'
import { reviewBriefing } from '../state/review'
import {
  GENERATION_V4_ACCEPT,
  REQUEST_MEANING_VERSION,
  generationSuccessSchema,
  type GenerationOutput,
  type SavedWorkoutRow,
  type SessionAcceptance,
  type SessionSnapshot,
  type TrainingContextRow,
  type WorkoutSessionRow,
} from '../state/schemas'
import { sessionDetail } from '../state/session-detail'
import { nextWorkout, suggestionEligibility } from '../state/session-suggestion'
import { makeSessionRow } from '../test/factories'
import { createHistoryDouble } from '../test/history-double'
import {
  LANE_USER_ID,
  completion,
  createCompositionLane,
  type CompositionLane,
} from '../test/generation-reliability/composition-lane'
import { promptInput, TODAY } from '../test/generation-prompt-fixtures'
import {
  HIGHER_DEMAND,
  HIGHER_INTENSITY,
  INTENSITY_LANE,
  LIFTING_SECTION_TYPES,
  LOWER_DEMAND,
  LOWER_INTENSITY,
  higherDemandWorkout,
  intensityAnchors,
  intensityRequest,
  lowerDemandWorkout,
  omittedConditioningWorkout,
} from '../test/v4-intensity-fixtures'

const REPO_ROOT = resolve(import.meta.dirname, '../..')
const read = (path: string) => readFileSync(resolve(REPO_ROOT, path), 'utf8')

// Nothing in this file may reach a network: every request is answered by a
// double handed to the module as its `fetch`.
const realFetch = globalThis.fetch
beforeAll(() => {
  globalThis.fetch = (async (input: unknown) => {
    throw new Error(`V4 TASK-007's offline check reached the network: ${String(input)}`)
  }) as typeof globalThis.fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
})

// ─────────────────────────────────────────────────────────────────────────────
// Running the offline generation test double
// ─────────────────────────────────────────────────────────────────────────────

interface Generated {
  readonly lane: CompositionLane
  readonly acceptance: SessionAcceptance
  readonly user: string
}

/**
 * One Generate press through the shipped pipeline, as the V4 client sends it;
 * `LEGACY_READER` is the lane's own 4.2.0 errors-2 caller.
 */
const LEGACY_READER = null
async function generate(
  intensity: number,
  workout: GenerationOutput,
  accept: string | null = GENERATION_V4_ACCEPT,
): Promise<Generated> {
  const lane = createCompositionLane(INTENSITY_LANE, [completion(workout)])
  const answer = await lane.generate(intensityRequest(intensity), undefined, accept ?? undefined)
  expect(answer.status, JSON.stringify(answer.body).slice(0, 400)).toBe(200)
  const parsed = generationSuccessSchema.parse(answer.body)
  expect(lane.providerCalls()).toHaveLength(1)
  return { lane, acceptance: parsed.acceptance, user: lane.providerCalls()[0].user }
}

const isLifting = (type: string) => (LIFTING_SECTION_TYPES as readonly string[]).includes(type)

/** The acceptance's lifting sections — preparation, anchor, accessories, cooldown. */
function liftingOf(acceptance: SessionAcceptance) {
  return acceptance.workout.sections.filter((section) => isLifting(section.section_type))
}

/**
 * Review's own reading of the lifting: every row's sets/reps, load text and
 * rest. Row keys are positions, so they are set aside where a variant holds one
 * section fewer.
 */
function reviewLifting(acceptance: SessionAcceptance) {
  const unkeyed = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(unkeyed)
      : value !== null && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).filter(([name]) => name !== 'key').map(([name, child]) => [name, unkeyed(child)]))
        : value
  return unkeyed(reviewBriefing(acceptance, 'lb').sections.filter((section) => isLifting(section.type)))
}

/**
 * The athlete's stored prepared records for the three lifts (V4 TASK-014:
 * Review's suggestion is the prepared decision, no longer an anchor-only
 * baseline) — each a ready hold of the load the anchors used to stand for.
 */
function intensityContexts(): TrainingContextRow[] {
  return ([
    ['rdl', 'primary_lift', 'standard', 'fixed:5', 50],
    ['three-point-row', 'accessory', 'superset', 'fixed:10', 40],
    ['db-incline-press', 'accessory', 'superset', 'fixed:10', 35],
  ] as const).map(([exerciseId, section, format, band, value]) => {
    const contextKey = ['movement', exerciseId, 'dumbbells', section, format, 'lb', band].join('|')
    const load = { value, unit: 'lb' as const, per_hand: true }
    return targetContextRow(LANE_USER_ID, {
      context_key: contextKey,
      exercise_id: exerciseId,
      equipment_used: 'dumbbells',
      payload: rowPayload({
        structure_type: format,
        reference: { load, reps: null, date: '2026-12-03' },
        decision: {
          rule_version: ADVISORY_POLICY_VERSION, kind: 'hold', suggested: load,
          evidence: { context_key: contextKey, source_revision: 1, digest: null },
        },
      }),
    })
  })
}

/** Review's suggested target for every lift with a supported prepared decision, by site. */
function suggestionsOf(acceptance: SessionAcceptance) {
  return preparedTargets({ acceptance, contexts: intensityContexts(), weightUnit: 'lb' })
}

/** The user message with the request id and the two intensity lines set aside. */
function withoutIntensity(user: string): string {
  return user
    .replace(/^request_id: .*$/m, 'request_id: <id>')
    .replace(/^requested_intensity: \d+$/m, 'requested_intensity: <n>')
    .replace(/^conditioning_directive: .*$/m, 'conditioning_directive: <directive>')
}

const directiveLine = (user: string) => /^conditioning_directive: .*$/m.exec(user)?.[0] ?? null

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-007-01
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-007-01 two requests identical but for Intensity: identical lifting on Review, only conditioning demand differs, one budget', () => {
  it('composes from requests that differ only in the slider value and its conditioning directive', async () => {
    const lower = await generate(LOWER_INTENSITY, lowerDemandWorkout())
    const higher = await generate(HIGHER_INTENSITY, higherDemandWorkout())

    expect(directiveLine(lower.user)).toBe('conditioning_directive: v1 intensity 3 lower demand')
    expect(directiveLine(higher.user)).toBe('conditioning_directive: v1 intensity 9 higher demand')
    expect(lower.user).toContain('requested_intensity: 3\n')
    expect(higher.user).toContain('requested_intensity: 9\n')
    // Everything else composition is told — candidates, history, policy — is the same.
    expect(withoutIntensity(lower.user)).toBe(withoutIntensity(higher.user))
    expect(lower.lane.providerCalls()[0].system).toBe(higher.lane.providerCalls()[0].system)
  })

  it('reaches Review with identical anchor and accessory sets, reps, load guidance, RIR and rest', async () => {
    const lower = (await generate(LOWER_INTENSITY, lowerDemandWorkout())).acceptance
    const higher = (await generate(HIGHER_INTENSITY, higherDemandWorkout())).acceptance

    expect(lower.requested_intensity).toBe(LOWER_INTENSITY)
    expect(higher.requested_intensity).toBe(HIGHER_INTENSITY)
    // The accepted prescriptions themselves.
    expect(liftingOf(higher)).toEqual(liftingOf(lower))
    // Review's rows: "3 × 5 reps", "Match last session", "2 RIR", "Rest 150s"…
    expect(reviewLifting(higher)).toEqual(reviewLifting(lower))
    const rows = reviewBriefing(lower, 'lb').sections
    const anchorRow = rows.find((section) => section.type === 'primary_lift')?.blocks[0].exercises[0]
    expect(anchorRow).toMatchObject({ prescription: '3 × 5 reps', load: 'Match last session' })
    expect(anchorRow?.rest).toMatch(/150/)
    const accessoryRows = rows.find((section) => section.type === 'accessory')?.blocks[0].exercises ?? []
    expect(accessoryRows.map((row) => row.load)).toEqual(['Match last session', '2 RIR'])

    // Review's load guidance — a number for each lift with a prepared decision — is the same.
    const lowerSuggestions = suggestionsOf(lower)
    const higherSuggestions = suggestionsOf(higher)
    const lifting = [...lowerSuggestions.keys()]
    expect(lifting).toHaveLength(3)
    for (const key of lifting) {
      expect(lowerSuggestions.get(key)?.suggested.value, key).toBeGreaterThan(0)
      expect(higherSuggestions.get(key), key).toEqual(lowerSuggestions.get(key))
    }
    // …and the acceptance built from it (its provenance included) is the same.
    const accepted = (acceptance: SessionAcceptance) =>
      liftingOf(acceptTargets(acceptance, suggestionsOf(acceptance), new Map()))
    expect(accepted(higher)).toEqual(accepted(lower))
  })

  it('lets only conditioning work/time demand differ, inside the same session budget', async () => {
    const lower = (await generate(LOWER_INTENSITY, lowerDemandWorkout())).acceptance
    const higher = (await generate(HIGHER_INTENSITY, higherDemandWorkout())).acceptance
    const conditioning = (acceptance: SessionAcceptance) =>
      acceptance.workout.sections.find((section) => section.section_type === 'conditioning')

    expect(conditioning(higher)).not.toEqual(conditioning(lower))
    // Higher demand in the same conditioning time: a kettlebell swing in the
    // circuit's mix on the same clock, and a denser ladder (3→7 against 1→5
    // burpees) on the same five-minute schedule.
    expect(HIGHER_DEMAND.circuitMovement).not.toBe(LOWER_DEMAND.circuitMovement)
    const total = (rungs: readonly number[]) => rungs.reduce((sum, rung) => sum + rung, 0)
    expect(total(HIGHER_DEMAND.burpees)).toBeGreaterThan(total(LOWER_DEMAND.burpees))
    const seconds = (acceptance: SessionAcceptance) =>
      estimateDuration(acceptance.workout).sections.map((section) => section.seconds)
    expect(seconds(higher)).toEqual(seconds(lower))
    const ceiling = Math.round(45 * (1 + DURATION_TOLERANCE))
    for (const acceptance of [lower, higher]) {
      expect(acceptance.effective_duration_target_mins).toBe(45)
      expect(acceptance.computed_duration_mins).not.toBeNull()
      expect(acceptance.computed_duration_mins ?? Infinity).toBeLessThanOrEqual(ceiling)
    }
    expect(higher.computed_duration_mins).toBe(lower.computed_duration_mins)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-007-02
// ─────────────────────────────────────────────────────────────────────────────

const ANCHOR_FACTS: readonly AnchorFact[] = intensityAnchors().map((row) => ({
  exerciseId: row.exercise_id,
  equipmentUsed: row.equipment_used,
  value: row.anchor_value,
  unit: row.unit,
  sessionCount: row.session_count,
  lastSessionDate: row.last_session_date,
}))

/** A prompt input for the fixture's candidates at one intensity, as generation resolves it. */
function inputAt(requestedIntensity: number, recovery = false, sections = INTENSITY_LANE.enabledSections) {
  const base = promptInput()
  return {
    ...base,
    request: resolveEffectiveRequest({
      requestId: 'req_task007_fill',
      goal: recovery ? 'active_recovery' : 'balanced',
      focus: 'full_body',
      requestedIntensity,
      durationTargetMins: 45,
      enabledSections: sections as never,
    }),
  }
}

const INTENSITIES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const

describe('AC-V4-007-02 no lifting number reads Intensity; Home’s average is no generation input; deload/re-entry stay independent', () => {
  it('fills server loads identically at every intensity, inverted at the ordinary lifting RIR unless the model stated one', () => {
    const fill = (intensity: number, directive?: 'normal' | 'deload' | 're_entry') =>
      fillSuggestedLoads(higherDemandWorkout(), inputAt(intensity), {
        anchors: ANCHOR_FACTS, today: TODAY, ...(directive === undefined ? {} : { directive }),
      })

    const reference = fill(1)
    expect(reference.map((load) => [load.exerciseId, load.targetRir])).toEqual([
      ['rdl', LIFTING_TARGET_RIR],
      ['three-point-row', LIFTING_TARGET_RIR],
      ['db-incline-press', 2],
    ])
    for (const intensity of INTENSITIES) expect(fill(intensity), `intensity ${intensity}`).toEqual(reference)
    // The fill takes no intensity at all.
    expect(resolveTargetRir.length).toBe(2)
  })

  it('keeps deload and re-entry caps, applied the same whatever the intensity', () => {
    for (const directive of ['deload', 're_entry'] as const) {
      const at = (intensity: number) =>
        fillSuggestedLoads(higherDemandWorkout(), inputAt(intensity), {
          anchors: ANCHOR_FACTS, today: TODAY, directive,
        })
      const reference = at(1)
      expect(reference.every((load) => load.rpeCap === (directive === 'deload' ? DELOAD_RPE_CAP : RE_ENTRY_RPE_CAP))).toBe(true)
      for (const intensity of INTENSITIES) expect(at(intensity), `${directive} ${intensity}`).toEqual(reference)
    }
    const normal = fillSuggestedLoads(higherDemandWorkout(), inputAt(9), { anchors: ANCHOR_FACTS, today: TODAY, directive: 'normal' })
    const deload = fillSuggestedLoads(higherDemandWorkout(), inputAt(9), { anchors: ANCHOR_FACTS, today: TODAY, directive: 'deload' })
    expect(deload[0].weight_suggested ?? 0).toBeLessThan(normal[0].weight_suggested ?? 0)
  })

  it('suggests, and accepts, Review loads identically at every intensity', () => {
    const base = { ...higherDemandWorkout() }
    const acceptance = (intensity: number): SessionAcceptance => ({
      date: TODAY, location_id: null, session_focus: 'full_body', goal_preset: 'balanced',
      requested_duration_mins: 45, effective_duration_target_mins: 45, computed_duration_mins: 45,
      requested_intensity: intensity, effective_intensity: intensity, adjustment_reason: null,
      generation_notes: null, prompt_version: PROMPT_VERSION, contract_version: '4.2.0', is_deload: false,
      workout: base,
    })
    const reference = suggestionsOf(acceptance(1))
    expect([...reference.values()].map((view) => view.suggested.value)).toEqual([
      expect.any(Number), expect.any(Number), expect.any(Number),
    ])
    for (const intensity of INTENSITIES) {
      expect(suggestionsOf(acceptance(intensity)), `intensity ${intensity}`).toEqual(reference)
      const accepted = acceptTargets(acceptance(intensity), suggestionsOf(acceptance(intensity)), new Map())
      expect(accepted.workout).toEqual(acceptTargets(acceptance(1), reference, new Map()).workout)
    }
  })

  it('accepts the same lifting the same way at every intensity, through the shipped validator', async () => {
    const accepted = await Promise.all(INTENSITIES.map(async (intensity) =>
      liftingOf((await generate(intensity, higherDemandWorkout())).acceptance)))
    for (const lifting of accepted) expect(lifting).toEqual(accepted[0])
    // The validator reads no intensity for a set ceiling or anything else.
    expect(read('supabase/functions/_shared/validate.ts')).not.toMatch(/effectiveIntensity|requestedIntensity|effective_intensity/)
  })

  it('reads intensity nowhere a lifting number is made', () => {
    for (const file of [
      'supabase/functions/_shared/weight-fill.ts',
      'src/state/load-suggestions.ts',
      'src/state/v4-accepted-target.ts',
    ]) {
      expect(read(file), file).not.toMatch(/effective_intensity|effectiveIntensity|requested_intensity|requestedIntensity|INTENSITY_TARGET_RPE|SUGGESTION_TARGET_RPE|targetRirFor|suggestionTargetRir/)
    }
  })

  it('takes no Home average of prescribed intensity into the recommendation or the Generate request', () => {
    const NOW = new Date(`${TODAY}T12:00:00.000Z`)
    const history = (intensity: number): WorkoutSessionRow[] =>
      [1, 3, 16].map((daysBack, index) => {
        const date = new Date(NOW.getTime() - daysBack * 86_400_000).toISOString().slice(0, 10)
        return makeSessionRow({
          id: `00000000-0000-4000-8000-00000000071${index}`,
          date, created_at: `${date}T08:00:00.000Z`, started_at: `${date}T09:00:00.000Z`,
          completed_at: `${date}T10:00:00.000Z`,
          session_focus: index === 2 ? 'lower_body' : 'upper_body',
          requested_intensity: intensity, effective_intensity: intensity,
        })
      })
    const options = { now: NOW, timeZone: 'UTC' }
    const hard = suggestionEligibility(history(10), options)
    const easy = suggestionEligibility(history(1), options)
    expect(hard).toEqual(easy)
    expect(hard.status).toBe('recommended')
    expect(JSON.stringify(hard)).not.toMatch(/intensity/i)
    expect(nextWorkout(history(10), options).path).not.toMatch(/intensity/)

    // Generate: the slider opens at the program's start, not at the average.
    const start = programIntensityStart(resolveProgram(false))
    expect(start).toBe(INTENSITY_BY_GOAL.balanced.start)
    for (const rows of [history(10), history(1)]) {
      const context = { history: suggestionEligibility(rows, options) }
      expect(resolveGeneration(initialDraft(null), context).intensity).toBe(start)
      const sent = requestFrom(initialDraft('00000000-0000-4000-8000-0000000000bb'), context, 'req_task007_home')
      expect(sent.ok && sent.value.requested_intensity).toBe(start)
      // The athlete's own number is still sent unchanged.
      const own = requestFrom(withIntensity(initialDraft('00000000-0000-4000-8000-0000000000bb'), 9), context, 'req_task007_home')
      expect(own.ok && own.value.requested_intensity).toBe(9)
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-007-03
// ─────────────────────────────────────────────────────────────────────────────

/** Accept through the real sessions client, as Review's Start does, and read it back. */
async function save(lane: CompositionLane, acceptance: SessionAcceptance) {
  const client = createSessionsClient({
    url: 'https://clear.test', anonKey: 'anon', accessToken: 'lane-access-token', fetch: lane.sessions.fetch,
  })
  const saved = await client.accept(LANE_USER_ID, acceptance)
  if (!saved.ok) throw new Error(`acceptance failed: ${JSON.stringify(saved.error)}`)
  const generated = await client.asGenerated(saved.value.session.id)
  if (!generated.ok) throw new Error(`reload failed: ${JSON.stringify(generated.error)}`)
  return { snapshot: saved.value, reconstruction: generated.value, store: lane.sessions.store() }
}

describe('AC-V4-007-03 ineligible or Recovery: no lifting effect; eligible but omitted: recorded as no applied conditioning effect, no label', () => {
  it('applies the slider to nothing, and reaches no lifting, when no conditioning pool is offered or Recovery is on', () => {
    const noConditioning = INTENSITY_LANE.enabledSections.filter((section) => section !== 'conditioning')
    const messages = (recovery: boolean) =>
      INTENSITIES.map((intensity) => buildUserMessage(inputAt(intensity, recovery, noConditioning)))
    for (const [recovery, line] of [
      [false, 'conditioning_directive: v1 none'],
      [true, 'conditioning_directive: v1 none'],
    ] as const) {
      const all = messages(recovery)
      for (const message of all) expect(directiveLine(message)).toBe(line)
      // Only the slider value itself differs between the ten requests.
      for (const message of all) expect(withoutIntensity(message)).toBe(withoutIntensity(all[0]))
      // Lifting loads read nothing from it.
      const fills = INTENSITIES.map((intensity) =>
        fillSuggestedLoads(omittedConditioningWorkout(), inputAt(intensity, recovery, noConditioning), {
          anchors: ANCHOR_FACTS, today: TODAY,
        }))
      for (const fill of fills) expect(fill).toEqual(fills[0])
    }
  })

  it('records the meaning with a composition that holds no conditioning, saves it, and labels nothing', async () => {
    const reference = (await generate(LOWER_INTENSITY, lowerDemandWorkout())).acceptance
    const omitted = await generate(HIGHER_INTENSITY, omittedConditioningWorkout())

    // Conditioning was eligible: its pool was offered, with the directive applied.
    expect(omitted.user).toContain('CANDIDATES — conditioning')
    expect(directiveLine(omitted.user)).toBe('conditioning_directive: v1 intensity 9 higher demand')
    // The final composition omitted it; the lifting is what it is at Intensity 3.
    expect(omitted.acceptance.workout.sections.map((section) => section.section_type)).not.toContain('conditioning')
    expect(liftingOf(omitted.acceptance)).toEqual(liftingOf(reference))
    expect(reviewLifting(omitted.acceptance)).toEqual(reviewLifting(reference))
    expect(suggestionsOf(omitted.acceptance)).toEqual(suggestionsOf(reference))

    // What the request meant travels with the workout.
    const meaning = {
      version: REQUEST_MEANING_VERSION,
      program: 'balanced',
      program_source: 'default',
      recovery: false,
      intensity_meaning: 'conditioning_demand',
      policy_version: COMPOSITION_POLICY_VERSION,
    }
    expect(omitted.acceptance.request_meaning).toEqual(meaning)
    expect(omitted.acceptance.contract_version).toBe('4.3.0')
    expect(acceptanceIntensityEffect(omitted.acceptance)).toEqual({ kind: 'none', reason: 'no_conditioning' })
    expect(acceptanceIntensityEffect(reference)).toEqual({ kind: 'conditioning', intensity: LOWER_INTENSITY })
    expect(omitted.lane.logs().some((log) => /"intensityEffect":"none"/.test(log.line))).toBe(true)

    // Review: no Intensity reading for the workout; the reference keeps its 3.
    const facts = (acceptance: SessionAcceptance) => reviewBriefing(acceptance, 'lb').facts
    expect(facts(omitted.acceptance).map((fact) => fact.kind)).toEqual(['focus', 'goal', 'duration'])
    expect(JSON.stringify(reviewBriefing(omitted.acceptance, 'lb'))).not.toMatch(/Intensity/)
    expect(facts(reference).find((fact) => fact.kind === 'intensity')).toMatchObject({ value: '3' })

    // Start saves it as reviewed: the session row records the meaning, and the
    // saved composition holds no conditioning — no applied conditioning effect.
    const saved = await save(omitted.lane, omitted.acceptance)
    const row = saved.store.sessions[0]
    expect(row.request_meaning).toEqual(meaning)
    expect(row.requested_intensity).toBe(HIGHER_INTENSITY)
    expect(saved.store.sections.map((section) => section.section_type)).not.toContain('conditioning')
    expect(intensityEffectOf({
      request_meaning: saved.reconstruction.session.request_meaning,
      effective_intensity: saved.reconstruction.session.effective_intensity,
      sectionTypes: saved.reconstruction.sections.map((entry) => entry.section.section_type),
    })).toEqual({ kind: 'none', reason: 'no_conditioning' })
    // The saved workout's own record shows no Intensity either.
    expect(sessionDetail(saved.reconstruction).intensity).toBeNull()
  })

  it('keeps a saved V4 session with conditioning, and a legacy session, labelled as before', async () => {
    const applied = await generate(HIGHER_INTENSITY, higherDemandWorkout())
    const saved = await save(applied.lane, applied.acceptance)
    expect(sessionDetail(saved.reconstruction).intensity).toBe(HIGHER_INTENSITY)

    // A 4.2.0 reader receives no meaning, and its session keeps its old reading.
    const legacy = await generate(HIGHER_INTENSITY, omittedConditioningWorkout(), LEGACY_READER)
    expect(legacy.acceptance).not.toHaveProperty('request_meaning')
    expect(acceptanceIntensityEffect(legacy.acceptance)).toEqual({ kind: 'legacy', intensity: HIGHER_INTENSITY })
    expect(reviewBriefing(legacy.acceptance, 'lb').facts[0]).toMatchObject({ kind: 'intensity', value: '9' })
    // An explicit Recovery meaning had no applied effect; an unreadable one is never guessed.
    expect(intensityLabelOf(intensityEffectOf({
      request_meaning: { ...applied.acceptance.request_meaning, recovery: true },
      effective_intensity: 3, sectionTypes: ['warmup', 'mobility', 'cooldown'],
    }))).toBeNull()
    expect(intensityEffectOf({ request_meaning: { version: 9 }, effective_intensity: 3, sectionTypes: [] }))
      .toEqual({ kind: 'unreadable' })
  })
})

/** A favorite row as `save_favorite` stores it, from a saved session's reconstruction. */
function favoriteRowOf(reconstruction: Parameters<typeof favoriteDraft>[0], id: string): SavedWorkoutRow {
  const draft = favoriteDraft(reconstruction)
  if (!draft.ok) throw new Error(`favorite draft refused: ${JSON.stringify(draft.error)}`)
  return {
    ...draft.value,
    id,
    user_id: LANE_USER_ID,
    times_completed: 0,
    last_completed_at: null,
    created_at: '2026-12-07T12:00:00.000Z',
    updated_at: '2026-12-07T12:00:00.000Z',
  }
}

describe('AC-V4-007-03 lists: the saved omitted workout carries no Intensity on /history, Home’s recent list or the favorites line', () => {
  it('reads each session’s section types with the history page and labels only an applied V4 effect or a legacy session', async () => {
    // Two V4 sessions saved through Start: one composed with conditioning at
    // Intensity 9, one with conditioning omitted at Intensity 9.
    const lane = createCompositionLane(INTENSITY_LANE, [
      completion(higherDemandWorkout()),
      completion(omittedConditioningWorkout()),
    ])
    const accepted: SessionAcceptance[] = []
    for (const request of [intensityRequest(HIGHER_INTENSITY), { ...intensityRequest(HIGHER_INTENSITY), request_id: 'req_task007_i9b' }]) {
      const answer = await lane.generate(request, undefined, GENERATION_V4_ACCEPT)
      expect(answer.status).toBe(200)
      accepted.push(generationSuccessSchema.parse(answer.body).acceptance)
    }
    const applied = await save(lane, accepted[0])
    const omitted = await save(lane, accepted[1])
    const store = lane.sessions.store()
    // A session saved before V4, at the same 9: no meaning, its old label.
    const legacy = makeSessionRow({
      id: '00000000-0000-4000-8000-0000000007f9', user_id: LANE_USER_ID, date: '2026-12-01',
      created_at: '2026-12-01T09:00:00.000Z', started_at: '2026-12-01T09:00:00.000Z',
      completed_at: '2026-12-01T09:45:00.000Z', requested_intensity: 9, effective_intensity: 9,
    })
    expect(legacy).not.toHaveProperty('request_meaning')

    // HIST-01's one read, against PostgREST's embedding of each session's sections.
    const double = createHistoryDouble({
      url: 'https://clear.test', anonKey: 'anon', users: { token: LANE_USER_ID },
      sessions: [...store.sessions, legacy],
      sections: store.sections,
    })
    const page = await createHistoryClient({
      url: 'https://clear.test', anonKey: 'anon', accessToken: 'token', fetch: double.fetch,
    }).page(LANE_USER_ID)
    if (!page.ok) throw new Error('history read failed')
    expect(double.requests()[0].query.get('select')).toBe('*,workout_sections(section_type)')
    const byId = (entries: readonly HistorySessionEntry[]) =>
      Object.fromEntries(entries.map((entry) => [entry.id, entry.intensity]))
    const labels = {
      [applied.snapshot.session.id]: HIGHER_INTENSITY,
      [omitted.snapshot.session.id]: null,
      [legacy.id]: 9,
    }

    // /history's rows.
    const history = historyEntries(page.value.sessions, { now: new Date('2026-12-08T12:00:00.000Z'), timeZone: 'UTC' })
      .filter((entry): entry is HistorySessionEntry => entry.kind === 'session')
    expect(byId(history)).toEqual(labels)
    // Home's recent list, read from the same page.
    expect(byId(recentWorkouts(page.value.sessions, { now: new Date('2026-12-08T12:00:00.000Z'), timeZone: 'UTC' })))
      .toEqual(labels)
    // A V4 row read without its composition claims nothing.
    const bare = page.value.sessions.map((row) => ({ ...row, workout_sections: undefined }))
    expect(byId(historyEntries(bare).filter((entry): entry is HistorySessionEntry => entry.kind === 'session')))
      .toEqual({ ...labels, [applied.snapshot.session.id]: null })

    // The favorites line, from each saved session's snapshot.
    const meta = (row: SavedWorkoutRow) => favoriteEntry(row, 'UTC').meta
    expect(meta(favoriteRowOf(omitted.reconstruction, '00000000-0000-4000-8000-0000000007a1'))).toBe('Full body · 45 min')
    expect(meta(favoriteRowOf(applied.reconstruction, '00000000-0000-4000-8000-0000000007a2'))).toBe('Full body · 45 min · Intensity 9/10')
    // A favorite saved before V4 (no meaning in its snapshot) keeps its label.
    const legacyFavorite = favoriteRowOf(omitted.reconstruction, '00000000-0000-4000-8000-0000000007a3')
    const legacySnapshot = { ...(legacyFavorite.workout_snapshot as Record<string, unknown>), request_meaning: undefined }
    expect(meta({ ...legacyFavorite, workout_snapshot: legacySnapshot, snapshot_contract_version: '4.2.0' }))
      .toBe('Full body · 45 min · Intensity 9/10')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-007-04
// ─────────────────────────────────────────────────────────────────────────────

/** A swap scope inside a saved session: one movement, or its whole block. */
function scopeIn(snapshot: SessionSnapshot, section: 'conditioning' | 'accessory', mode: 'single' | 'unit') {
  const entry = snapshot.sections.find((candidate) => candidate.section.section_type === section)
  if (entry === undefined) throw new Error(`no ${section} section saved`)
  const block = entry.blocks[0]
  const scope = resolveSwapScope(snapshot, mode === 'single'
    ? { request_id: 'req_task007_swap', session_id: snapshot.session.id, mode, workout_exercise_id: block.exercises[0].exercise.id }
    : { request_id: 'req_task007_swap', session_id: snapshot.session.id, mode, block_id: block.block.id })
  if (!scope.ok) throw new Error('the swap scope did not resolve')
  return scope.value
}

describe('AC-V4-007-04 the slider value with a versioned compact directive, consumed identically by full, section and swap composition', () => {
  it('derives one versioned directive from the slider value, with the closure’s lower/ordinary/higher demand', () => {
    expect(INTENSITY_DIRECTIVE_VERSION).toBe(1)
    expect(INTENSITIES.map(conditioningDemandOf)).toEqual([
      'lower', 'lower', 'lower', 'lower', 'ordinary', 'ordinary', 'ordinary', 'higher', 'higher', 'higher',
    ])
    const directive = conditioningDirectiveFor({
      requestedIntensity: 8, effectiveIntensity: 8, recovery: false, effectiveSections: ['conditioning'],
    })
    expect(directive).toEqual({ version: 1, requestedIntensity: 8, applies: true, intensity: 8, demand: 'higher' })
    expect(serializeConditioningDirective(directive)).toBe('conditioning_directive: v1 intensity 8 higher demand')
    // Recovery holds the slider's 9 as its 3, and applies it to nothing.
    expect(conditioningDirectiveFor({
      requestedIntensity: 9, effectiveIntensity: 3, recovery: true, effectiveSections: ['warmup', 'mobility', 'cooldown'],
    })).toEqual({ version: 1, requestedIntensity: 9, applies: false, reason: 'recovery' })
    // The request block carries the slider value, then its directive.
    const message = buildUserMessage(inputAt(6))
    expect(message).toContain('requested_intensity: 6\nconditioning_directive: v1 intensity 6 ordinary demand\n')
    expect(message).not.toContain('effective_intensity:')
  })

  it('states the identical directive line to full generation and to both swap modes in a conditioning slot', async () => {
    const full = await generate(HIGHER_INTENSITY, higherDemandWorkout())
    const line = directiveLine(full.user)
    expect(line).toBe(`${CONDITIONING_DIRECTIVE_KEY}: v1 intensity 9 higher demand`)
    const { snapshot } = await save(full.lane, full.acceptance)

    for (const mode of ['single', 'unit'] as const) {
      const scope = scopeIn(snapshot, 'conditioning', mode)
      const swap = assembleSwapPrompt(
        swapPromptInput(scope, { section: 'conditioning', relaxed: false, candidates: [] }, [], TODAY, 'req_task007_swap'),
        scope,
      )
      expect(swap.system).toBe(full.lane.providerCalls()[0].system)
      expect(swap.user.match(/^conditioning_directive: .*$/gm), mode).toEqual([line])
      expect(swap.user).toContain('requested_intensity: 9\n')
      // The slot is pointed at the directive; no second number is restated.
      expect(swapDirective(scope)).toContain('- meet the REQUEST conditioning_directive')
      expect(swapDirective(scope)).not.toMatch(/intensity \d|\d+\/10/)
    }
    // A lifting slot gets the same directive, saying it applies to nothing there.
    for (const mode of ['single', 'unit'] as const) {
      const scope = scopeIn(snapshot, 'accessory', mode)
      const swap = assembleSwapPrompt(
        swapPromptInput(scope, { section: 'accessory', relaxed: false, candidates: [] }, [], TODAY, 'req_task007_swap'),
        scope,
      )
      expect(directiveLine(swap.user), mode).toBe('conditioning_directive: v1 none')
      expect(swapDirective(scope)).not.toMatch(/intensity|conditioning_directive/)
    }
  })

  it('records the request’s meaning only for the 4.3.0 reader the client names, reading provenance and nothing else', async () => {
    expect(read('src/data/generation.ts')).toContain('accept: GENERATION_V4_ACCEPT')
    const v4 = await generate(HIGHER_INTENSITY, higherDemandWorkout())
    const legacy = await generate(HIGHER_INTENSITY, higherDemandWorkout(), LEGACY_READER)
    expect(v4.acceptance.request_meaning).toMatchObject({ intensity_meaning: 'conditioning_demand' })
    expect(legacy.acceptance).not.toHaveProperty('request_meaning')
    const profileReads = (lane: CompositionLane) =>
      lane.databaseRequests().filter((request) => request.path === '/profiles')
    expect(profileReads(v4.lane)).toEqual([{ method: 'GET', path: '/profiles' }])
    expect(profileReads(legacy.lane)).toEqual([])

    // The one read: the stored Goal and setup stamp, as provenance only.
    const urls: string[] = []
    const db = createGenerationDatabase({
      url: 'https://clear.test', anonKey: 'anon', accessToken: 'token',
      fetch: (async (input: unknown) => {
        urls.push(String(input))
        return new Response(JSON.stringify([{ goal_preset: 'balanced', program_defaults_version: null }]), { status: 200 })
      }) as typeof globalThis.fetch,
    })
    const provenance = await db.programProvenance?.(LANE_USER_ID)
    expect(provenance).toEqual({ ok: true, value: { goal_preset: 'balanced', program_defaults_version: null } })
    expect(new URL(urls[0]).searchParams.get('select')).toBe('goal_preset,program_defaults_version')
    const balanced = resolveProgram(false)
    expect(requestMeaningForReader('4.3.0', balanced, provenance?.ok ? provenance.value : null, COMPOSITION_POLICY_VERSION))
      .toMatchObject({ program_source: 'profile' })
    expect(requestMeaningForReader('4.3.0', balanced, { goal_preset: 'balanced', program_defaults_version: 'v4-setup-defaults.1' }, 'p'))
      .toMatchObject({ program_source: 'default' })
    expect(requestMeaningForReader('4.2.0', balanced, null, 'p')).toBeNull()
    expect(withRequestMeaning(legacy.acceptance, null)).toEqual({ ok: true, value: legacy.acceptance })
  })

  it('never stores or reads the slider value as measured exertion or effort', async () => {
    const applied = await generate(HIGHER_INTENSITY, higherDemandWorkout())
    const { store } = await save(applied.lane, applied.acceptance)
    // Stored as the request it is, beside the meaning that says so; nothing
    // performed — no set log, effort, RPE or block result — is written.
    expect(store.sessions[0]).toMatchObject({
      requested_intensity: HIGHER_INTENSITY,
      request_meaning: { intensity_meaning: 'conditioning_demand' },
      mood: null,
    })
    expect(store.setLogs).toEqual([])
    expect(store.blockResults).toEqual([])
    // The performed-effort reader and the load-progression reader read no
    // intensity field; Home's suggestion no longer averages one (it only
    // restates the last request's own value as that request's summary).
    for (const file of [
      'src/state/v4-observation-evidence.ts',
      'src/state/load-suggestions.ts',
    ]) {
      expect(read(file), file).not.toMatch(/\.effective_intensity|\.requested_intensity|effectiveIntensity|requestedIntensity/)
    }
    expect(read('src/state/session-suggestion.ts')).not.toMatch(/meanIntensity|INTENSITY_HISTORY_COUNT|averaged intensity/)
    // Unchanged contracts: the request keys and the output contract did not move.
    // (V4 TASK-013, REQ-013, moved the prompt version from 5.8.0 to 5.9.0.)
    expect(PROMPT_VERSION).toBe('5.9.0')
  })
})
