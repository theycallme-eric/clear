/**
 * Workout v4 TASK-002 (REQ-002) — the additive, versioned contracts, their
 * legacy-compatible readers, the migration that carries them and the client
 * gate. Offline: every case runs without a database. The cross-user RLS proof
 * against the disposable backend is `src/data/v4-rls.integration.test.ts`.
 *
 *   AC-V4-002-01  the contracts and their smallest compatible representation
 *   AC-V4-002-02  readers accept legacy and new shapes, before any producer
 *   AC-V4-002-03  additive migration, current generated types, RLS, no rewrite
 *   AC-V4-002-04  unsupported clients gated; rollback keeps workouts readable
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { TABLE_DISPOSITIONS, readSchema as readDispositionSchema } from '../../scripts/e2e/dispositions.mjs'
import { forgedRow, rowSelector } from '../../scripts/e2e/namespace.mjs'
import { TYPES_PATH, build } from '../../scripts/gen-types/gen-types.mjs'
import { migrationFiles, readSchema, statements } from '../../scripts/gen-types/schema.mjs'
import { createEdgeFunction, type EnvelopeContext } from '../../supabase/functions/_shared/envelope.ts'
import { Constants, type Database } from '../data/database.types'
import { ok } from './errors'
import { favoriteDraft, restore, isOutdatedSnapshot } from './favorites'
import { persistedPreparationGuide, preparationGuideReading } from './preparation-guide'
import { sectionTypeLabel } from './onboarding'
import {
  CONTRACT_VERSION,
  GENERATION_ERROR_ACCEPT,
  GENERATION_SINGLE_ATTEMPT_ACCEPT,
  GENERATION_V4_ACCEPT,
  GENERATION_V4_SINGLE_ATTEMPT_ACCEPT,
  LEGACY_CONTRACT_VERSION,
  PREPARATION_GUIDE_TITLES,
  SNAPSHOT_SCHEMAS,
  V4_CONTRACT_VERSION,
  V4_SETUP_DEFAULTS,
  V4_SHAPES,
  advisoryDecisionSchema,
  compactTrainingContextSchema,
  contractVersionFor,
  exerciseSetLogRowSchema,
  generationAccept,
  generationOutputSchema,
  generationRequestSchema,
  loadRangeSchema,
  loadRecommendationSchema,
  movementContextPayloadSchema,
  onboardingAnswersSchema,
  preparationGuideSchema,
  prescriptionSchema,
  profileSchema,
  requestMeaningSchema,
  sessionAcceptanceSchema,
  sessionReconstructionSchema,
  sessionSnapshotSchema,
  sessionSummaryPayloadSchema,
  setupCommitSchema,
  shapesUnreadableBy,
  trainingContextRowSchema,
  v4ShapesIn,
  workoutExerciseRowSchema,
  workoutSectionRowSchema,
  workoutSessionRowSchema,
  workoutSnapshotSchema,
  type GenerationOutput,
  type GenerationRequest,
  type LoadRecommendation,
  type RequestMeaning,
  type SavedPreparationGuide,
  type SessionReconstruction,
  type SessionSnapshot,
  type TrainingContextRow,
  type WorkoutExerciseRow,
  type WorkoutSectionRow,
  type WorkoutSessionRow,
} from './schemas'
import { sessionDetail } from './session-detail'
import { prescriptionFor } from './swap'
import {
  acceptedTargetOf,
  anchorRehearsalLinks,
  canonicalEvidence,
  evidenceDigest,
  guideMovements,
  prescribedLoadTarget,
  readLoadRange,
  requestMeaningOf,
  sectionPreparation,
  trainingContextReading,
} from './v4-contracts'

const ROOT = resolve(import.meta.dirname, '../..')
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8')

const MIGRATION_FILE = '20261203000031_v4_additive_contracts.sql'
const MIGRATION = `supabase/migrations/${MIGRATION_FILE}`

// ─────────────────────────────────────────────────────────────────────────────
// Fixtures: legacy and V4 shapes, composed and persisted
// ─────────────────────────────────────────────────────────────────────────────

const TS = '2026-12-03T10:00:00.000Z'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const GUIDE: SavedPreparationGuide = {
  version: 1,
  title: 'Warm-up',
  approx_duration_mins: 6,
  movements: [
    { exercise_id: 'arm-circles', equipment: 'bodyweight' },
    { exercise_id: 'air-squat', equipment: 'bodyweight' },
  ],
  anchor_rehearsal: { exercise_id: 'bench-press', equipment: 'barbell' },
}

const RANGE = {
  version: 1,
  lower: 20,
  upper: 25,
  unit: 'lb',
  per_hand: true,
  source_version: 'conditioning-range.1',
} as const

const RECOMMENDATION: LoadRecommendation = {
  version: 1,
  decision: {
    rule_version: 'advisory.1',
    kind: 'increase',
    suggested: { value: 135, unit: 'lb', per_hand: false },
    evidence: { context_key: 'movement:bench-press:barbell:primary', source_revision: 4, digest: null },
  },
  accepted: { source: 'suggestion', load: { value: 135, unit: 'lb', per_hand: false } },
}

const MEANING: RequestMeaning = {
  version: 1,
  program: 'balanced',
  program_source: 'default',
  recovery: false,
  intensity_meaning: 'conditioning_demand',
  policy_version: 'balanced-policy.1',
}

/** One composed prescription; every field of the 4.2.0 contract present. */
function prescription(overrides: Record<string, unknown> = {}) {
  return {
    exercise_id: 'bench-press',
    equipment: 'barbell',
    session_function: 'primary',
    anchor_relationship: 'direct',
    modality: 'reps',
    sets: 3,
    target_kind: 'fixed',
    target_value: 5,
    target_min: null,
    target_max: null,
    target_sequence: null,
    per_side: false,
    distance_unit: null,
    rest_seconds: 150,
    tempo: null,
    load_type: 'absolute',
    load_value: 135,
    is_interval_exercise: false,
    ...overrides,
  }
}

function block(exercises: Record<string, unknown>[], overrides: Record<string, unknown> = {}) {
  return {
    structure_type: 'standard',
    rounds: null,
    timer_type: 'none',
    timer_seconds: null,
    round_rest_seconds: null,
    rep_scheme: 'fixed',
    block_notes: null,
    exercises,
    ...overrides,
  }
}

/** A legacy 4.2.0 workout: structured warm-up, single-load anchor, distance carry. */
function legacyWorkout(): Record<string, unknown> {
  return {
    title: 'Legacy press day',
    overview: null,
    estimated_duration_mins: 45,
    sections: [
      {
        section_type: 'warmup',
        section_title: 'Prepare',
        section_notes: null,
        blocks: [block([prescription({ exercise_id: 'arm-circles', equipment: 'bodyweight', session_function: 'prep', anchor_relationship: 'neutral', load_type: 'bodyweight', load_value: null, rest_seconds: null })])],
      },
      {
        section_type: 'primary_lift',
        section_title: 'Press',
        section_notes: null,
        blocks: [block([prescription()])],
      },
      {
        section_type: 'carries',
        section_title: 'Carry',
        section_notes: null,
        blocks: [block([prescription({ exercise_id: 'farmer-carry', equipment: 'dumbbells', session_function: 'accessory', anchor_relationship: 'neutral', modality: 'distance', distance_unit: 'm', target_value: 40, load_type: 'absolute', load_value: 50 })])],
      },
    ],
  }
}

/** A V4 workout: guide-only Warm-up and Cooldown, a recommended anchor, a ranged conditioning row. */
function v4Workout(): Record<string, unknown> {
  return {
    title: 'V4 press day',
    overview: null,
    estimated_duration_mins: 45,
    sections: [
      { section_type: 'warmup', section_title: 'Warm-up', section_notes: null, blocks: [], preparation_guide: GUIDE },
      {
        section_type: 'primary_lift',
        section_title: 'Press',
        section_notes: null,
        blocks: [block([prescription({ load_recommendation: RECOMMENDATION })])],
      },
      {
        section_type: 'conditioning',
        section_title: 'Finish',
        section_notes: null,
        blocks: [
          block(
            [prescription({ exercise_id: 'goblet-squat', equipment: 'dumbbells', session_function: 'conditioning', anchor_relationship: 'neutral', sets: null, target_value: 8, rest_seconds: null, load_type: 'none', load_value: null, is_interval_exercise: true, load_range: RANGE })],
            { structure_type: 'emom', timer_type: 'countdown', timer_seconds: 600 },
          ),
        ],
      },
      {
        section_type: 'cooldown',
        section_title: 'Cooldown',
        section_notes: null,
        blocks: [],
        preparation_guide: { ...GUIDE, title: 'Cooldown', approx_duration_mins: 4, anchor_rehearsal: null },
      },
    ],
  }
}

function acceptance(workout: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    date: '2026-12-03',
    location_id: null,
    session_focus: 'upper_body',
    goal_preset: 'balanced',
    requested_duration_mins: 45,
    effective_duration_target_mins: 45,
    computed_duration_mins: 44,
    requested_intensity: 6,
    effective_intensity: 6,
    adjustment_reason: null,
    generation_notes: null,
    prompt_version: '5.4.0',
    contract_version: CONTRACT_VERSION,
    is_deload: false,
    workout,
    ...extra,
  }
}

// Persisted rows, as PostgREST returns them before (no V4 key) and after the migration.

function sessionRow(overrides: Partial<WorkoutSessionRow> = {}): WorkoutSessionRow {
  return {
    id: id(1),
    user_id: id(2),
    location_id: null,
    created_at: TS,
    updated_at: TS,
    date: '2026-12-03',
    title: 'Press day',
    overview: null,
    session_focus: 'upper_body',
    goal_preset: 'strength',
    requested_duration_mins: 45,
    effective_duration_target_mins: 45,
    computed_duration_mins: 44,
    actual_duration_mins: 47,
    requested_intensity: 7,
    effective_intensity: 7,
    adjustment_reason: null,
    generation_notes: null,
    prompt_version: '5.4.0',
    contract_version: CONTRACT_VERSION,
    started_at: TS,
    completed_at: TS,
    abandoned_at: null,
    mood: 4,
    session_notes: null,
    counts_for_streak: true,
    ...overrides,
  }
}

function sectionRow(n: number, overrides: Partial<WorkoutSectionRow> = {}): WorkoutSectionRow {
  return {
    id: id(100 + n),
    session_id: id(1),
    created_at: TS,
    updated_at: TS,
    section_type: 'primary_lift',
    order_index: n,
    section_title: 'Press',
    section_notes: null,
    ...overrides,
  }
}

function blockRow(n: number, sectionId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: id(200 + n),
    section_id: sectionId,
    created_at: TS,
    order_index: 0,
    structure_type: 'standard' as const,
    rounds: null,
    timer_type: 'none' as const,
    timer_seconds: null,
    round_rest_seconds: null,
    rep_scheme: 'fixed' as const,
    block_notes: null,
    ladder_timing: null,
    ...overrides,
  }
}

function exerciseRow(n: number, blockId: string, overrides: Partial<WorkoutExerciseRow> = {}): WorkoutExerciseRow {
  return {
    id: id(300 + n),
    block_id: blockId,
    exercise_id: 'bench-press',
    order_index: 0,
    modality: 'reps',
    sets: 3,
    target_kind: 'fixed',
    target_value: 5,
    target_min: null,
    target_max: null,
    target_sequence: null,
    per_side: false,
    distance_unit: null,
    rest_seconds: 150,
    tempo: null,
    load_type: 'absolute',
    load_value: 135,
    equipment_used: 'barbell',
    is_interval_exercise: false,
    slot_id: id(400 + n),
    replaces_id: null,
    origin: 'generated',
    created_at: TS,
    superseded_at: null,
    revision_status: 'active',
    execution_status: 'completed',
    exercise_notes: null,
    ...overrides,
  }
}

function setLog(n: number, exerciseId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: id(500 + n),
    workout_exercise_id: exerciseId,
    prescription_revision_status: 'active',
    set_number: 1,
    actual_reps: 5,
    actual_duration_seconds: null,
    actual_distance: null,
    actual_distance_unit: null,
    weight: 140,
    weight_unit: 'lb',
    rpe: null,
    is_warmup_set: false,
    created_at: TS,
    effort: null,
    mutation_revision: 0,
    last_mutation_id: null,
    ...overrides,
  }
}

/** A reconstruction with every V4 column populated, as the migrated readers return it. */
function v4Reconstruction(): SessionReconstruction {
  const warmup = sectionRow(0, { section_type: 'warmup', section_title: 'Warm-up', preparation_guide: GUIDE })
  const press = sectionRow(1)
  const finish = sectionRow(2, { section_type: 'conditioning', section_title: 'Finish' })
  const pressBlock = blockRow(1, press.id)
  const finishBlock = blockRow(2, finish.id, { structure_type: 'emom', timer_type: 'countdown', timer_seconds: 600 })
  const anchor = exerciseRow(1, pressBlock.id, { load_recommendation: RECOMMENDATION })
  const ranged = exerciseRow(2, finishBlock.id, {
    exercise_id: 'goblet-squat',
    equipment_used: 'dumbbells',
    sets: null,
    target_value: 8,
    rest_seconds: null,
    load_type: 'none',
    load_value: null,
    is_interval_exercise: true,
    load_range: RANGE,
  })

  return sessionReconstructionSchema.parse({
    reconstruction: 'performed',
    as_of: TS,
    session: sessionRow({ goal_preset: 'balanced', requested_intensity: 6, effective_intensity: 6, request_meaning: MEANING }),
    state: 'completed',
    sections: [
      { section: warmup, blocks: [] },
      {
        section: press,
        blocks: [{ block: pressBlock, block_result: null, exercises: [{ exercise: anchor, set_logs: [setLog(1, anchor.id)], movement_result: null }] }],
      },
      {
        section: finish,
        blocks: [{ block: finishBlock, block_result: null, exercises: [{ exercise: ranged, set_logs: [setLog(2, ranged.id, { weight: 30, actual_reps: 8 })], movement_result: null }] }],
      },
    ],
  })
}

/** A legacy reconstruction: no V4 key anywhere, numeric RPE, a distance carry, a structured warm-up. */
function legacyReconstructionInput() {
  const warmup = sectionRow(0, { section_type: 'warmup', section_title: 'Prepare' })
  const press = sectionRow(1)
  const carry = sectionRow(2, { section_type: 'carries', section_title: 'Carry' })
  const warmBlock = blockRow(0, warmup.id)
  const pressBlock = blockRow(1, press.id)
  const carryBlock = blockRow(2, carry.id)
  const strip = <T extends object>(row: T) => {
    const copy = { ...row } as Record<string, unknown>
    for (const key of V4_SHAPES) delete copy[key]
    return copy
  }
  const warmMove = strip(exerciseRow(0, warmBlock.id, { exercise_id: 'arm-circles', equipment_used: 'bodyweight', load_type: 'bodyweight', load_value: null, rest_seconds: null }))
  const anchor = strip(exerciseRow(1, pressBlock.id))
  const farmer = strip(exerciseRow(2, carryBlock.id, { exercise_id: 'farmer-carry', equipment_used: 'dumbbells', modality: 'distance', distance_unit: 'm', target_value: 40, load_value: 50 }))

  return {
    reconstruction: 'performed',
    as_of: TS,
    session: strip(sessionRow()),
    state: 'completed',
    sections: [
      { section: strip(warmup), blocks: [{ block: warmBlock, block_result: null, exercises: [{ exercise: warmMove, set_logs: [], movement_result: null }] }] },
      { section: strip(press), blocks: [{ block: pressBlock, block_result: null, exercises: [{ exercise: anchor, set_logs: [setLog(1, String(anchor.id), { rpe: 8.5, effort: null })], movement_result: null }] }] },
      { section: strip(carry), blocks: [{ block: carryBlock, block_result: null, exercises: [{ exercise: farmer, set_logs: [setLog(2, String(farmer.id), { actual_reps: null, actual_distance: 40, actual_distance_unit: 'm', weight: 50, rpe: 7 })], movement_result: null }] }] },
    ],
  }
}

function trainingContextRow(overrides: Partial<TrainingContextRow> = {}): TrainingContextRow {
  return {
    id: id(900),
    user_id: id(2),
    kind: 'movement',
    context_key: 'movement:bench-press:barbell:primary',
    exercise_id: 'bench-press',
    equipment_used: 'barbell',
    policy_version: 'advisory.1',
    status: 'ready',
    source_revision: 4,
    evidence_digest: 'ab'.repeat(32),
    payload: {
      version: 1,
      role: 'primary',
      structure_type: 'standard',
      evidence: { first_date: '2026-10-01', last_date: '2026-11-28', session_count: 6, complete_attempt_count: 5, observation_count: 18 },
      reference: { load: { value: 130, unit: 'lb', per_hand: false }, reps: 5, date: '2026-11-28' },
      decision: RECOMMENDATION.decision,
      conditioning_range: null,
    },
    error_code: null,
    requested_at: TS,
    processed_at: TS,
    created_at: TS,
    updated_at: TS,
    ...overrides,
  }
}

const issuesOf = (result: { success: boolean; error?: z.ZodError }) =>
  result.success ? [] : (result.error?.issues ?? []).map((issue) => `${issue.path.join('.')}: ${issue.message}`)

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-002-01 — the contracts
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-002-01 additive, versioned contracts as the smallest compatible representation', () => {
  it('adds exactly four optional, versioned keys and nothing else to the composed contract', () => {
    expect(V4_SHAPES).toEqual(['preparation_guide', 'load_range', 'load_recommendation', 'request_meaning'])
    expect(V4_CONTRACT_VERSION).toBe('4.3.0')
    // The stamped contract does not move: no producer emits a V4 shape yet.
    expect(CONTRACT_VERSION).toBe('4.2.0')
    for (const schema of [preparationGuideSchema, loadRangeSchema, loadRecommendationSchema, requestMeaningSchema]) {
      expect(schema.shape.version).toBeDefined()
    }
    expect(sessionAcceptanceSchema.safeParse(acceptance(v4Workout(), { request_meaning: MEANING })).success).toBe(true)
  })

  it('parses a legacy 4.2.0 payload to exactly itself: no key added, nothing defaulted', () => {
    const legacy = acceptance(legacyWorkout())
    const parsed = sessionAcceptanceSchema.parse(legacy)
    expect(parsed).toStrictEqual(legacy)
    expect(v4ShapesIn(parsed)).toEqual([])
  })

  describe('the saved preparation guide', () => {
    const output = (sections: Record<string, unknown>[]) => ({ ...legacyWorkout(), sections })
    const guideSection = (type: string, guide: unknown, blocks: unknown[] = []) => ({
      section_type: type,
      section_title: type === 'warmup' ? 'Warm-up' : 'Cooldown',
      section_notes: null,
      blocks,
      preparation_guide: guide,
    })

    it('holds the title, approximate total duration, ordered catalog references and a linked anchor rehearsal', () => {
      expect(Object.keys(preparationGuideSchema.shape)).toEqual([
        'version',
        'title',
        'approx_duration_mins',
        'movements',
        'anchor_rehearsal',
      ])
      expect(generationOutputSchema.safeParse(v4Workout()).success).toBe(true)
    })

    it('titles a guide with its section label, never a generated title', () => {
      expect(PREPARATION_GUIDE_TITLES).toEqual({ warmup: sectionTypeLabel('warmup'), cooldown: sectionTypeLabel('cooldown') })
      const retitled = generationOutputSchema.safeParse(output([guideSection('warmup', { ...GUIDE, title: 'Cooldown' })]))
      expect(issuesOf(retitled)).toContain("sections.0.preparation_guide.title: a warmup guide is titled 'Warm-up'")
      expect(preparationGuideSchema.safeParse({ ...GUIDE, title: 'Prime the press' }).success).toBe(false)
    })

    it('is never an empty exercise block: a guide section carries no blocks, and a structured one still needs one', () => {
      const withBlocks = generationOutputSchema.safeParse(output([guideSection('warmup', GUIDE, [block([prescription()])])]))
      expect(issuesOf(withBlocks)).toContain('sections.0.blocks: a guide section carries its guide and no blocks')

      const empty = generationOutputSchema.safeParse(output([{ section_type: 'warmup', section_title: 'Prepare', section_notes: null, blocks: [] }]))
      expect(issuesOf(empty)).toContain('sections.0.blocks: Too small: expected array to have >=1 items')
    })

    it('belongs only to a Warm-up or Cooldown', () => {
      const misplaced = generationOutputSchema.safeParse(
        output([{ ...guideSection('warmup', GUIDE), section_type: 'primary_lift', section_title: 'Press' }]),
      )
      expect(issuesOf(misplaced)).toContain(
        "sections.0.preparation_guide: a preparation guide belongs to a warmup or cooldown section, not 'primary_lift'",
      )
    })

    it('refuses per-movement prescriptions, blank references, no movements and unknown versions', () => {
      for (const bad of [
        { ...GUIDE, movements: [] },
        { ...GUIDE, movements: [{ exercise_id: 'arm-circles', equipment: 'bodyweight', sets: 2 }] },
        { ...GUIDE, movements: [{ exercise_id: ' ', equipment: 'bodyweight' }] },
        { ...GUIDE, anchor_rehearsal: { exercise_id: 'bench-press' } },
        { ...GUIDE, approx_duration_mins: 0 },
        { ...GUIDE, approx_duration_mins: 4.5 },
        { ...GUIDE, version: 2 },
        { ...GUIDE, note: 'Move gently' },
      ]) {
        expect(preparationGuideSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
      }
    })

    it('reports a rehearsal whose anchor was replaced as stale, so it is updated before acceptance', () => {
      const workout = generationOutputSchema.parse(v4Workout())
      expect(anchorRehearsalLinks(workout)).toEqual([
        { sectionIndex: 0, link: 'linked' },
        { sectionIndex: 3, link: 'none' },
      ])
      const replaced = structuredClone(workout)
      replaced.sections[1].blocks[0].exercises[0] = { ...replaced.sections[1].blocks[0].exercises[0], exercise_id: 'floor-press', load_recommendation: undefined }
      expect(anchorRehearsalLinks(replaced)[0]).toEqual({ sectionIndex: 0, link: 'stale' })
    })
  })

  describe('the optional conditioning load range', () => {
    const ranged = (range: unknown, load: Record<string, unknown> = { load_type: 'none', load_value: null }) =>
      prescriptionSchema.safeParse(prescription({ session_function: 'conditioning', ...load, load_range: range }))

    it('is finite, ordered lower <= upper, in one unit, with per-hand meaning and its source version', () => {
      expect(Object.keys(loadRangeSchema.shape)).toEqual(['version', 'lower', 'upper', 'unit', 'per_hand', 'source_version'])
      expect(ranged(RANGE).success).toBe(true)
      expect(ranged({ ...RANGE, lower: 25, upper: 25 }).success).toBe(true)
      for (const bad of [
        { ...RANGE, lower: 30 },
        { ...RANGE, upper: Number.POSITIVE_INFINITY },
        { ...RANGE, lower: Number.NaN },
        { ...RANGE, lower: 0 },
        { ...RANGE, unit: 'stone' },
        { ...RANGE, per_hand: null },
        { ...RANGE, source_version: ' ' },
        { ...RANGE, version: 2 },
      ]) {
        expect(ranged(bad).success, JSON.stringify(bad)).toBe(false)
      }
    })

    it('never hides a second weight in the scalar load_value', () => {
      expect(issuesOf(ranged(RANGE, { load_type: 'absolute', load_value: 22.5 }))).toContain(
        "load_range: a load range requires load_type 'none' and a null load_value",
      )
      expect(ranged(RANGE, { load_type: 'bodyweight', load_value: null }).success).toBe(false)
    })

    it('leaves target_min / target_max meaning reps or time, independent of the weight bounds', () => {
      const parsed = prescriptionSchema.parse(
        prescription({ target_kind: 'range', target_value: null, target_min: 8, target_max: 12, load_type: 'none', load_value: null, load_range: RANGE }),
      )
      expect(parsed).toMatchObject({ target_min: 8, target_max: 12, load_range: { lower: 20, upper: 25 } })
      // A rep range is still validated as reps, whatever the weight bounds are.
      expect(
        prescriptionSchema.safeParse(prescription({ target_kind: 'range', target_value: null, target_min: 12, target_max: 8, load_type: 'none', load_value: null, load_range: RANGE })).success,
      ).toBe(false)
    })
  })

  describe('accepted-recommendation provenance', () => {
    it('records the rule version, evidence identity and revision or digest, decision and accepted or overridden target', () => {
      expect(Object.keys(loadRecommendationSchema.shape)).toEqual(['version', 'decision', 'accepted'])
      expect(Object.keys(advisoryDecisionSchema.shape)).toEqual(['rule_version', 'kind', 'suggested', 'evidence'])
      expect(advisoryDecisionSchema.shape.kind.options).toEqual(['increase', 'hold', 'decrease', 'recognized_higher_actual', 'none'])
      expect(prescriptionSchema.safeParse(prescription({ load_recommendation: RECOMMENDATION })).success).toBe(true)
    })

    it('keeps the accepted target as the prescription’s one absolute scalar', () => {
      expect(prescriptionSchema.safeParse(prescription({ load_value: 140, load_recommendation: RECOMMENDATION })).success).toBe(false)
      expect(prescriptionSchema.safeParse(prescription({ load_type: 'rir', load_value: 2, load_recommendation: RECOMMENDATION })).success).toBe(false)
      const override = { ...RECOMMENDATION, accepted: { source: 'override', load: { value: 140, unit: 'lb', per_hand: false } } }
      expect(prescriptionSchema.safeParse(prescription({ load_value: 140, load_recommendation: override })).success).toBe(true)
    })

    it('accepts the suggestion only at the suggested load, and suggests nothing for none', () => {
      const shifted = { ...RECOMMENDATION, accepted: { source: 'suggestion', load: { value: 140, unit: 'lb', per_hand: false } } }
      expect(loadRecommendationSchema.safeParse(shifted).success).toBe(false)
      const noneWithLoad = { ...RECOMMENDATION, decision: { ...RECOMMENDATION.decision, kind: 'none' } }
      expect(loadRecommendationSchema.safeParse(noneWithLoad).success).toBe(false)
      const none = { version: 1, decision: { ...RECOMMENDATION.decision, kind: 'none', suggested: null }, accepted: null }
      expect(loadRecommendationSchema.safeParse(none).success).toBe(true)
    })

    it('identifies its evidence by revision, digest or both, never by neither', () => {
      const evidence = (value: Record<string, unknown>) => ({ ...RECOMMENDATION, decision: { ...RECOMMENDATION.decision, evidence: { ...RECOMMENDATION.decision.evidence, ...value } } })
      expect(loadRecommendationSchema.safeParse(evidence({ source_revision: null, digest: 'f'.repeat(64) })).success).toBe(true)
      expect(loadRecommendationSchema.safeParse(evidence({ source_revision: null, digest: null })).success).toBe(false)
      expect(loadRecommendationSchema.safeParse(evidence({ digest: 'NOT-HEX' })).success).toBe(false)
      expect(loadRecommendationSchema.safeParse(evidence({ source_revision: -1 })).success).toBe(false)
    })
  })

  describe('the request program / input / policy meaning', () => {
    it('keeps program, provenance, Recovery, Intensity and policy as distinct facts, with no Experience', () => {
      expect(Object.keys(requestMeaningSchema.shape)).toEqual([
        'version',
        'program',
        'program_source',
        'recovery',
        'intensity_meaning',
        'policy_version',
      ])
      expect(requestMeaningSchema.safeParse({ ...MEANING, experience_level: 'new' }).success).toBe(false)
      expect(requestMeaningSchema.safeParse({ ...MEANING, program: 'strength' }).success).toBe(false)
      expect(requestMeaningSchema.safeParse({ ...MEANING, intensity_meaning: 'global' }).success).toBe(false)
      expect(requestMeaningSchema.safeParse({ ...MEANING, policy_version: '' }).success).toBe(false)
    })

    it('leaves the generation request itself unchanged', () => {
      expect(Object.keys(generationRequestSchema.shape)).toEqual([
        'request_id',
        'goal',
        'date',
        'focus',
        'requested_intensity',
        'requested_duration_mins',
        'location_id',
        'notes',
        'deload',
      ])
    })
  })

  describe('the onboarding commit without a fabricated Experience', () => {
    it('commits equipment and default-provenance program values, and has no Experience field at all', () => {
      const commit = {
        location_name: 'Garage',
        location_tier: 'home',
        equipment: ['dumbbells', 'kettlebells'],
        goal_preset: V4_SETUP_DEFAULTS.goal_preset,
        enabled_sections: [...V4_SETUP_DEFAULTS.enabled_sections],
        defaults_version: V4_SETUP_DEFAULTS.defaults_version,
      }
      expect(setupCommitSchema.parse(commit)).toEqual(commit)
      expect(setupCommitSchema.safeParse({ ...commit, experience_level: 'new' }).success).toBe(false)
      expect(setupCommitSchema.safeParse({ ...commit, defaults_version: ' ' }).success).toBe(false)
      // The legacy five-answer commit is untouched for an old client.
      expect(onboardingAnswersSchema.shape.experience_level).toBeDefined()
    })

    it('calls complete_setup with exactly the commit, and complete_setup writes no Experience', () => {
      type Args = Database['public']['Functions']['complete_setup']['Args']
      const args: Args = {
        p_location_name: 'Garage',
        p_location_tier: 'home',
        p_equipment: [],
        p_goal_preset: 'balanced',
        p_sections: ['warmup'],
        p_defaults_version: 'v',
      }
      expect(Object.keys(args).map((key) => key.replace(/^p_/, ''))).toEqual([
        'location_name',
        'location_tier',
        'equipment',
        'goal_preset',
        'sections',
        'defaults_version',
      ])
      const fn = readSchema().functions.find((candidate) => candidate.name === 'complete_setup')
      expect(fn?.args.map((arg) => arg.name)).not.toContain('p_experience_level')
      const body = read(MIGRATION).slice(read(MIGRATION).indexOf('create or replace function public.complete_setup('))
      expect(body).not.toMatch(/experience_level\s*=/)
      expect(body).toContain('program_defaults_version = case')
      expect(profileSchema.parse({ ...profileRow(), program_defaults_version: 'v4-setup-defaults.1' }).program_defaults_version).toBe('v4-setup-defaults.1')
    })
  })

  describe('the user-scoped prepared training context', () => {
    it('stores per-context records and the compact summary with policy version, status and evidence identity', () => {
      expect(trainingContextRowSchema.safeParse(trainingContextRow()).success).toBe(true)
      expect(trainingContextRowSchema.safeParse(trainingContextRow({ kind: 'session_summary' })).success).toBe(false)
      expect(trainingContextRowSchema.safeParse(trainingContextRow({ evidence_digest: 'abc' })).success).toBe(false)
      expect(movementContextPayloadSchema.safeParse(trainingContextRow().payload).success).toBe(true)
      const summary = {
        version: 1,
        as_of: '2026-12-03',
        periods: [{ start: '2026-11-03', end: '2026-12-02', session_count: 14, completed_count: 13 }],
        sessions: [{ date: '2026-12-01', session_focus: 'lower_body', completed: true, patterns: ['squat', 'hinge'], conditioning_share: 0.3, purposeful_core: null }],
      }
      expect(sessionSummaryPayloadSchema.safeParse(summary).success).toBe(true)
      expect(sessionSummaryPayloadSchema.safeParse({ ...summary, sessions: [{ ...summary.sessions[0], conditioning_share: 1.2 }] }).success).toBe(false)
      expect(
        compactTrainingContextSchema.safeParse({
          version: 1,
          summary,
          movements: [{ exercise_id: 'bench-press', equipment: 'barbell', status: 'ready', role: 'primary', reference: null, decision: RECOMMENDATION.decision, conditioning_range: null }],
        }).success,
      ).toBe(true)
    })

    it('derives its evidence identity from observation ids and migration 28 revisions, order-free', async () => {
      const first = [{ id: id(1), mutation_revision: 0 }, { id: id(2), mutation_revision: 3 }]
      expect(canonicalEvidence(first)).toBe(canonicalEvidence([...first].reverse()))
      const digest = await evidenceDigest(first)
      expect(digest).toMatch(/^[0-9a-f]{64}$/)
      expect(await evidenceDigest([...first].reverse())).toBe(digest)
      // A correction moves the revision, and with it the identity.
      expect(await evidenceDigest([{ id: id(1), mutation_revision: 0 }, { id: id(2), mutation_revision: 4 }])).not.toBe(digest)
    })
  })
})

function profileRow() {
  return {
    id: id(2),
    created_at: TS,
    updated_at: TS,
    experience_level: 'confident',
    goal_preset: 'strength',
    enabled_sections: ['warmup', 'primary_lift'],
    weight_unit: 'lb',
    onboarded_at: TS,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-002-02 — readers accept legacy and new shapes
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-002-02 readers, validators, reconstruction and History/favorite readers accept legacy and new shapes', () => {
  it('reads legacy rows to exactly what they read before, and V4 rows with their documents', () => {
    const legacy = legacyReconstructionInput()
    const parsed = sessionReconstructionSchema.parse(legacy)
    expect(parsed.session).not.toHaveProperty('request_meaning')
    expect(parsed.sections[0].section).not.toHaveProperty('preparation_guide')
    expect(parsed.sections[1].blocks[0].exercises[0].exercise).not.toHaveProperty('load_range')

    const v4 = v4Reconstruction()
    expect(v4.sections[0].section.preparation_guide).toEqual(GUIDE)
    expect(v4.sections[2].blocks[0].exercises[0].exercise.load_range).toEqual(RANGE)
  })

  it('keeps numeric RPE and categorical Effort as separate observations, unconverted', () => {
    const exerciseId = id(301)
    expect(exerciseSetLogRowSchema.parse(setLog(1, exerciseId, { rpe: 8.5, effort: null }))).toMatchObject({ rpe: 8.5, effort: null })
    expect(exerciseSetLogRowSchema.parse(setLog(1, exerciseId, { rpe: null, effort: 'too_hard' }))).toMatchObject({ rpe: null, effort: 'too_hard' })
    const legacyLog: Record<string, unknown> = setLog(1, exerciseId, { rpe: 7 })
    delete legacyLog.effort
    expect(exerciseSetLogRowSchema.parse(legacyLog)).toMatchObject({ rpe: 7, effort: null })
  })

  it('reads a prescription’s load as the legacy single target, a range, or none — never a midpoint', () => {
    expect(prescribedLoadTarget({ load_type: 'absolute', load_value: 135 })).toEqual({ kind: 'scalar', loadType: 'absolute', value: 135 })
    expect(prescribedLoadTarget({ load_type: 'bodyweight', load_value: null, load_range: null })).toEqual({ kind: 'scalar', loadType: 'bodyweight', value: null })
    expect(prescribedLoadTarget({ load_type: null, load_value: null })).toEqual({ kind: 'none' })
    const range = prescribedLoadTarget({ load_type: 'none', load_value: null, load_range: RANGE })
    expect(range).toEqual({ kind: 'range', range: RANGE })
    expect(range).not.toHaveProperty('value')
    expect(prescribedLoadTarget({ load_type: 'none', load_value: null, load_range: { ...RANGE, version: 2 } })).toEqual({
      kind: 'unreadable',
      reason: 'unsupported_version',
    })
    expect(readLoadRange({ ...RANGE, lower: 'twenty' })).toEqual({ status: 'unreadable', reason: 'malformed' })
  })

  it('reads the accepted target from the row’s scalar, with provenance when it was recorded', () => {
    expect(acceptedTargetOf({ load_type: 'absolute', load_value: 135 })).toEqual({ kind: 'legacy', target: 135 })
    expect(acceptedTargetOf({ load_type: 'rir', load_value: 2 })).toEqual({ kind: 'legacy', target: null })
    expect(acceptedTargetOf({ load_type: 'absolute', load_value: 135, load_recommendation: RECOMMENDATION })).toEqual({
      kind: 'recommendation',
      recommendation: RECOMMENDATION,
      target: 135,
    })
  })

  it('reads old goal and intensity fields with their original meaning, and V4 meaning as itself', () => {
    expect(requestMeaningOf({ goal_preset: 'strength', requested_intensity: 8 })).toEqual({
      kind: 'legacy',
      goalPreset: 'strength',
      recovery: false,
      intensityMeaning: 'legacy_global',
      requestedIntensity: 8,
    })
    expect(requestMeaningOf({ goal_preset: 'active_recovery', requested_intensity: 3, request_meaning: null })).toMatchObject({ kind: 'legacy', recovery: true })
    expect(requestMeaningOf({ goal_preset: 'balanced', requested_intensity: 6, request_meaning: MEANING })).toEqual({
      kind: 'v4',
      meaning: MEANING,
      requestedIntensity: 6,
    })
    expect(requestMeaningOf({ goal_preset: 'balanced', requested_intensity: 6, request_meaning: { ...MEANING, version: 2 } })).toEqual({
      kind: 'unreadable',
      reason: 'unsupported_version',
    })
  })

  it('reads a structured warm-up as before and a saved guide as title, approximate time and movement names', () => {
    expect(sectionPreparation({ section_type: 'warmup' })).toEqual({ kind: 'structured' })
    expect(sectionPreparation({ section_type: 'warmup', preparation_guide: null })).toEqual({ kind: 'structured' })
    expect(sectionPreparation({ section_type: 'warmup', preparation_guide: GUIDE })).toEqual({ kind: 'guide', guide: GUIDE })
    expect(guideMovements(GUIDE).map((movement) => movement.exercise_id)).toEqual(['arm-circles', 'air-squat', 'bench-press'])

    const v4 = v4Reconstruction()
    const persisted = persistedPreparationGuide({ section: v4.sections[0].section, blocks: [] })
    expect(persisted.ok && persisted.value).toMatchObject({
      title: 'Warm-up',
      origin: 'persisted',
      movementCount: 3,
      approximateMinutes: 6,
      durationText: '~6 minutes',
    })

    const legacy = sessionReconstructionSchema.parse(legacyReconstructionInput())
    const structured = persistedPreparationGuide({ section: legacy.sections[0].section, blocks: legacy.sections[0].blocks })
    expect(structured.ok && structured.value).toMatchObject({ title: 'Warm-up', movementCount: 1 })

    const composed = generationOutputSchema.parse(v4Workout()) as GenerationOutput
    const reading = preparationGuideReading({ status: 'success', data: { origin: 'composed', workout: composed } } as never, 'cooldown')
    expect(reading).toMatchObject({ status: 'ready', guide: { title: 'Cooldown', approximateMinutes: 4, movementCount: 2 } })

    const future = persistedPreparationGuide({ section: { ...v4.sections[0].section, preparation_guide: { ...GUIDE, version: 2 } }, blocks: [] })
    expect(future.ok).toBe(false)
  })

  it('reconstructs History detail for legacy and V4 sessions without failing on a guide section', () => {
    const legacy = sessionDetail(sessionReconstructionSchema.parse(legacyReconstructionInput()))
    expect(legacy.sections.map((section) => section.blocks.length)).toEqual([1, 1, 1])
    expect(legacy.loggedSetCount).toBe(2)

    const v4 = sessionDetail(v4Reconstruction())
    expect(v4.sections.map((section) => section.type)).toEqual(['warmup', 'primary_lift', 'conditioning'])
    expect(v4.sections[0].blocks).toEqual([])
    expect(v4.loggedSetCount).toBe(2)
  })

  it('saves a legacy favorite exactly as before, stamped 4.2.0, and restores it', () => {
    const legacy = sessionReconstructionSchema.parse(legacyReconstructionInput())
    const draft = favoriteDraft(legacy)
    expect(draft.ok).toBe(true)
    if (!draft.ok) return
    expect(draft.value.snapshot_contract_version).toBe(CONTRACT_VERSION)
    expect(v4ShapesIn(draft.value.workout_snapshot)).toEqual([])
    expect(JSON.stringify(draft.value.workout_snapshot)).not.toMatch(/preparation_guide|load_range|load_recommendation|request_meaning/)
    expect(draft.value.workout_snapshot.workout.sections.map((section) => section.section_type)).toEqual(['warmup', 'primary_lift', 'carries'])
    expect(draft.value.workout_snapshot.workout.sections[2].blocks[0].exercises[0]).toMatchObject({ modality: 'distance', distance_unit: 'm', target_value: 40 })

    const restored = restore(favoriteRow(draft.value.workout_snapshot, draft.value.snapshot_contract_version), '2026-12-04')
    expect(restored.ok).toBe(true)
  })

  it('saves a V4 favorite with its guide, range, provenance and meaning, stamped 4.3.0, and restores it', () => {
    const draft = favoriteDraft(v4Reconstruction())
    expect(draft.ok).toBe(true)
    if (!draft.ok) return
    expect(draft.value.snapshot_contract_version).toBe(V4_CONTRACT_VERSION)
    const snapshot = draft.value.workout_snapshot
    expect(v4ShapesIn(snapshot)).toEqual(['preparation_guide', 'load_range', 'load_recommendation', 'request_meaning'])
    expect(snapshot.workout.sections[0]).toMatchObject({ section_type: 'warmup', blocks: [], preparation_guide: GUIDE })
    expect(snapshot.workout.sections[1].blocks[0].exercises[0]).toMatchObject({ load_type: 'absolute', load_value: 135, load_recommendation: RECOMMENDATION })
    expect(snapshot.workout.sections[2].blocks[0].exercises[0]).toMatchObject({ load_type: 'none', load_value: null, load_range: RANGE })
    expect(snapshot.request_meaning).toEqual(MEANING)

    const restored = restore(favoriteRow(snapshot, draft.value.snapshot_contract_version), '2026-12-04')
    expect(restored.ok && restored.value.workout).toEqual(snapshot.workout)
    expect(restored.ok && restored.value.date).toBe('2026-12-04')
  })

  it('carries range and provenance with their own movement, and never onto a replacement', () => {
    const ranged = exerciseRow(2, id(202), { exercise_id: 'goblet-squat', equipment_used: 'dumbbells', load_type: 'none', load_value: null, load_range: RANGE })
    expect(prescriptionFor(ranged, { exerciseId: 'goblet-squat', equipment: 'dumbbells' }, 'conditioning')).toMatchObject({ load_range: RANGE })
    expect(prescriptionFor(ranged, { exerciseId: 'thruster', equipment: 'barbell' }, 'conditioning')).not.toHaveProperty('load_range')

    const recommended = exerciseRow(1, id(201), { load_recommendation: RECOMMENDATION })
    expect(prescriptionFor(recommended, { exerciseId: 'bench-press', equipment: 'barbell' }, 'primary_lift')).toMatchObject({ load_recommendation: RECOMMENDATION })
    expect(prescriptionFor(recommended, { exerciseId: 'floor-press', equipment: 'barbell' }, 'primary_lift')).not.toHaveProperty('load_recommendation')

    // A legacy row converts to exactly the payload it always did.
    const legacy = prescriptionFor(exerciseRow(1, id(201)), { exerciseId: 'bench-press', equipment: 'barbell' }, 'primary_lift')
    expect(Object.keys(legacy ?? {})).not.toEqual(expect.arrayContaining(['load_range']))
    expect(legacy).not.toHaveProperty('load_recommendation')
  })

  it('reads a prepared context as usable only when ready and readable', () => {
    expect(trainingContextReading(trainingContextRow())).toMatchObject({ status: 'ready', usable: true, payload: { status: 'ready' } })
    for (const status of ['pending', 'failed', 'invalidated'] as const) {
      expect(trainingContextReading(trainingContextRow({ status })).usable, status).toBe(false)
    }
    expect(trainingContextReading(trainingContextRow({ payload: { version: 9 } }))).toMatchObject({
      usable: false,
      payload: { status: 'unreadable', reason: 'unsupported_version' },
    })
    expect(trainingContextReading(trainingContextRow({ status: 'pending', payload: null })).payload).toEqual({ status: 'absent' })
  })

  // Was "ships before any producer: nothing composes, persists or stamps a V4
  // shape today". V4 TASK-009 added the first producer: generate-workout emits
  // Warm-up/Cooldown as saved guides, only to a 4.3.0 reader. V4 TASK-007 added
  // the second: what the request meant (`request_meaning`), only to the same
  // reader, and the client now names that reader. V4 TASK-014 added the third:
  // the accepted target's provenance (`load_recommendation`), composed by the
  // client at acceptance in one module (`v4-accepted-target.ts`) and saved by
  // the existing `persist_session`. Nothing else emits a V4 shape.
  it('ships before any producer but the gated guide, the request meaning and the accepted target: nothing else composes, persists or stamps a V4 shape today', () => {
    const guides = read('supabase/functions/_shared/preparation-guides.ts')
    expect(guides).toContain('readsV4Shapes(readerContract) ? withPreparationGuides(acceptance) : ok(acceptance)')
    expect(guides).not.toMatch(/load_range|load_recommendation|request_meaning|GENERATION_V4_ACCEPT/)
    const meaning = read('supabase/functions/_shared/request-meaning.ts')
    expect(meaning).toContain('if (!readsV4Shapes(readerContract)) return null')
    expect(meaning).not.toMatch(/preparation_guide|load_range|load_recommendation|GENERATION_V4_ACCEPT/)
    const generate = read('supabase/functions/_shared/generate.ts')
    expect(generate).toContain(
      'preparationFor(acceptance.value, context.readerContract ?? CONTRACT_VERSION)',
    )
    expect(generate).toContain(
      'requestMeaningForReader(readerContract, program, provenance, COMPOSITION_POLICY_VERSION)',
    )
    // generate.ts calls the two gated producers and composes no V4 key itself.
    expect(generate).not.toMatch(/request_meaning:|preparation_guide:|load_range|load_recommendation|V4_CONTRACT_VERSION|GENERATION_V4_ACCEPT/)
    for (const file of [
      'supabase/functions/_shared/prompt.ts',
      'supabase/functions/_shared/persist.ts',
      'supabase/functions/_shared/swap.ts',
      'supabase/functions/_shared/weight-fill.ts',
      'src/data/sessions.ts',
      'src/state/review.ts',
      'src/state/load-suggestions.ts',
    ]) {
      expect(read(file), file).not.toMatch(/preparation_guide|load_range|load_recommendation|request_meaning|V4_CONTRACT_VERSION|GENERATION_V4_ACCEPT/)
    }
    // The accepted target's provenance: composed in one place, and only that key.
    const accepted = read('src/state/v4-accepted-target.ts')
    expect(accepted).toContain('load_recommendation: recommendation')
    expect(accepted).not.toMatch(/preparation_guide|load_range:|request_meaning|V4_CONTRACT_VERSION|GENERATION_V4_ACCEPT/)
    // The client names the 4.3.0 reader now that a producer's shape is true
    // (release order: the functions are deployed before this client).
    const client = read('src/data/generation.ts')
    expect(client).toContain('accept: GENERATION_V4_ACCEPT')
    expect(client).not.toMatch(/preparation_guide|load_range|load_recommendation|request_meaning/)
  })
})

function favoriteRow(snapshot: unknown, version: string) {
  return {
    id: id(700),
    user_id: id(2),
    original_session_id: id(1),
    workout_snapshot: snapshot,
    snapshot_contract_version: version,
    title: 'Press day',
    session_focus: 'upper_body' as const,
    intensity: 6,
    duration_mins: 45,
    times_completed: 0,
    last_completed_at: null,
    created_at: TS,
    updated_at: TS,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-002-03 — additive migration, generated types, RLS, no rewrite
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-002-03 additive migrations, current generated types and user-scoped RLS', () => {
  const sql = read(MIGRATION)
  /** Top-level statements; function bodies and DO blocks are inspected separately. */
  const topLevel = statements(sql).filter((statement) => !/^create or replace function /i.test(statement) && !/^do \$\$/i.test(statement))

  it('is in the declared chain, and the generated types are exactly what the migrations produce', () => {
    expect(migrationFiles()).toContain(MIGRATION_FILE)
    expect(read(TYPES_PATH)).toContain(`supabase/migrations/${MIGRATION_FILE}`)
    // `npm run gen:types -- --check`, in-process.
    expect(build().contents).toBe(read(TYPES_PATH))
  })

  it('rewrites, backfills and deletes nothing: no UPDATE, DELETE, TRUNCATE, DROP or type change at the top level', () => {
    for (const statement of topLevel) {
      expect(statement, statement).not.toMatch(/^(update|delete|truncate|insert)\b/i)
      expect(statement, statement).not.toMatch(/^drop (table|type|function|column)\b/i)
      expect(statement, statement).not.toMatch(/\b(alter column|drop column|rename|add value|set default|set not null)\b/i)
    }
    // DO blocks only create the two new types and add the new CHECKs.
    for (const block of statements(sql).filter((statement) => /^do \$\$/i.test(statement))) {
      expect(block).not.toMatch(/\b(update|delete from|truncate|drop|add value)\b/i)
    }
  })

  it('adds only nullable columns with no default, so every existing row reads the legacy shape', () => {
    const added = topLevel.filter((statement) => /^alter table .* add column/i.test(statement))
    expect(added.map((statement) => statement.replace(/^alter table public\.(\w+) add column if not exists (\w+) (\w+)$/i, '$1.$2 $3'))).toEqual([
      'workout_sessions.request_meaning jsonb',
      'workout_sections.preparation_guide jsonb',
      'workout_exercises.load_range jsonb',
      'workout_exercises.load_recommendation jsonb',
      'profiles.program_defaults_version text',
    ])
    const tables = readSchema().tables
    for (const [table, column] of [
      ['workout_sessions', 'request_meaning'],
      ['workout_sections', 'preparation_guide'],
      ['workout_exercises', 'load_range'],
      ['workout_exercises', 'load_recommendation'],
      ['profiles', 'program_defaults_version'],
    ]) {
      expect(tables.find((candidate) => candidate.name === table)?.columns.find((candidate) => candidate.name === column), `${table}.${column}`).toMatchObject({
        nullable: true,
        hasDefault: false,
      })
    }
  })

  it('adds new enum types rather than new values to existing ones', () => {
    expect(Constants.public.Enums.training_context_kind).toEqual(['movement', 'session_summary'])
    expect(Constants.public.Enums.training_context_status).toEqual(['pending', 'ready', 'failed', 'invalidated'])
    // Unchanged from base a6b5c7e0: no numeric range option was added here.
    expect(Constants.public.Enums.load_guidance).toEqual(['percent_1rm', 'rir', 'bodyweight', 'prior_session', 'absolute', 'none'])
    expect(Constants.public.Enums.prescription_modality).toContain('distance')
  })

  it('mirrors each zod contract in a CHECK with the same key set', () => {
    const keysOf = (constraint: string) => {
      const start = sql.indexOf(`add constraint ${constraint}`)
      const array = /array\[([^\]]+)\]/.exec(sql.slice(start))
      return array?.[1].split(',').map((key) => key.trim().replace(/'/g, ''))
    }
    expect(keysOf('workout_sessions_request_meaning_shape')).toEqual(Object.keys(requestMeaningSchema.shape))
    expect(keysOf('workout_sections_preparation_guide_shape')).toEqual(Object.keys(preparationGuideSchema.shape))
    expect(keysOf('workout_exercises_load_range_shape')).toEqual(Object.keys(loadRangeSchema.shape))
    expect(keysOf('workout_exercises_load_recommendation_shape')).toEqual(Object.keys(loadRecommendationSchema.shape))
    expect(sql).toContain("check (load_range is null or (load_type = 'none' and load_value is null))")
    for (const kind of advisoryDecisionSchema.shape.kind.options) expect(sql).toContain(`'"${kind}"'::jsonb`)
  })

  it('makes the new user-derived table user-scoped under RLS for every operation, and invisible to anon', () => {
    const { tables, rlsEnabled } = readDispositionSchema(ROOT)
    expect(tables).toContain('training_contexts')
    expect(rlsEnabled).toContain('training_contexts')
    for (const operation of ['select', 'insert', 'update', 'delete']) {
      const policy = new RegExp(
        `create policy training_contexts_${operation}_own on public\\.training_contexts\\s+for ${operation} to authenticated\\s+(using|with check) \\(user_id = \\(select auth\\.uid\\(\\)\\)\\)`,
      )
      expect(sql, operation).toMatch(policy)
    }
    expect(sql).toMatch(/revoke all on public\.training_contexts from public, anon, authenticated;/)
    expect(sql).not.toMatch(/grant [^;]* on public\.training_contexts to [^;]*anon/)
    const disposition = TABLE_DISPOSITIONS.find((entry) => entry.table === 'training_contexts')
    expect(disposition).toMatchObject({ standing: 'cross-user', ownerColumn: 'user_id' })
    expect(rowSelector('training_contexts', 'b', 'user-b')).toEqual({ user_id: 'eq.user-b' })
    expect(forgedRow('training_contexts', 'b', 'user-b')).toMatchObject({ user_id: 'user-b' })
  })

  it('keeps every write function owner-bound and closed to anon', () => {
    for (const fn of ['insert_prescription', 'persist_session', 'complete_setup']) {
      expect(sql, fn).toMatch(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\)\\s*from public, anon;`))
    }
    const setup = sql.slice(sql.indexOf('create or replace function public.complete_setup('))
    expect(setup).toContain('security invoker')
    expect(setup).toContain("v_user_id      uuid := (select auth.uid());")
    // Both restated functions still write everything they wrote before.
    expect(sql).toContain("nullif(v_block -> 'ladder_timing', 'null'::jsonb)")
    expect(sql).toContain("coalesce((p_session ->> 'is_deload')::boolean, false)")
    expect(sql).toContain("nullif(p_prescription -> 'load_range', 'null'::jsonb)")
    expect(sql).toContain("nullif(v_section -> 'preparation_guide', 'null'::jsonb)")
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-002-04 — version gating and rollback
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-002-04 unsupported clients are gated and a rollback keeps workouts readable', () => {
  it('names the reader capability as one more exact Accept value, and nothing else enables it', () => {
    expect(GENERATION_V4_ACCEPT).toBe('application/json; generation-errors=2; workout-contract=4.3.0')
    expect(generationAccept(GENERATION_V4_ACCEPT)).toEqual({ errorsV2: true, singleAttempt: false, readerContract: '4.3.0' })
    expect(generationAccept(GENERATION_V4_SINGLE_ATTEMPT_ACCEPT)).toEqual({ errorsV2: true, singleAttempt: true, readerContract: '4.3.0' })
    expect(generationAccept(GENERATION_ERROR_ACCEPT)).toEqual({ errorsV2: true, singleAttempt: false, readerContract: '4.2.0' })
    expect(generationAccept(GENERATION_SINGLE_ATTEMPT_ACCEPT)).toEqual({ errorsV2: true, singleAttempt: true, readerContract: '4.2.0' })
    for (const nearMiss of [null, 'application/json', 'application/json; workout-contract=4.3.0', `${GENERATION_ERROR_ACCEPT}; workout-contract=9.9.9`, `${GENERATION_V4_ACCEPT} `]) {
      expect(generationAccept(nearMiss), String(nearMiss)).toEqual({ errorsV2: false, singleAttempt: false, readerContract: '4.2.0' })
    }
  })

  it('finds every V4 shape a 4.2.0 reader cannot read, and none for a 4.3.0 reader', () => {
    const v4 = acceptance(v4Workout(), { request_meaning: MEANING })
    expect(shapesUnreadableBy(v4, CONTRACT_VERSION)).toEqual(['preparation_guide', 'load_range', 'load_recommendation', 'request_meaning'])
    expect(shapesUnreadableBy(v4, LEGACY_CONTRACT_VERSION)).toHaveLength(4)
    expect(shapesUnreadableBy(v4, V4_CONTRACT_VERSION)).toEqual([])
    expect(shapesUnreadableBy(acceptance(legacyWorkout()), CONTRACT_VERSION)).toEqual([])
    // Explicit nulls are the legacy shape, not a V4 one.
    expect(v4ShapesIn({ request_meaning: null, workout: { sections: [{ preparation_guide: null }] } })).toEqual([])
    expect(contractVersionFor(acceptance(legacyWorkout()))).toBe('4.2.0')
    expect(contractVersionFor(v4)).toBe('4.3.0')
  })

  describe('the server never emits a guide-only or range shape to a client that cannot read it', () => {
    const body: GenerationRequest = {
      request_id: 'req_v4gate_1',
      goal: 'balanced',
      date: '2026-12-03',
      focus: 'upper_body',
      requested_intensity: 6,
      requested_duration_mins: 45,
      location_id: id(9),
      notes: null,
      deload: false,
    }
    const contexts: EnvelopeContext<GenerationRequest>[] = []
    const answer = (workout: Record<string, unknown>) =>
      createEdgeFunction<GenerationRequest>({
        route: 'generate-workout',
        schema: generationRequestSchema,
        verifyToken: async () => ok({ id: id(2) }),
        handle: async (context) => {
          contexts.push(context)
          return ok({ acceptance: acceptance(workout) })
        },
        sink: { write: () => undefined },
      })
    const send = (handler: (request: Request) => Promise<Response>, accept: string | null) =>
      handler(
        new Request('https://edge.example/functions/v1/generate-workout', {
          method: 'POST',
          headers: { authorization: 'Bearer token', 'content-type': 'application/json', ...(accept === null ? {} : { accept }) },
          body: JSON.stringify(body),
        }),
      )

    it('refuses, rather than sends, a guide or range to a 4.2.0 reader', async () => {
      for (const accept of [null, GENERATION_ERROR_ACCEPT, GENERATION_SINGLE_ATTEMPT_ACCEPT]) {
        const response = await send(answer(v4Workout()), accept)
        expect(response.status, String(accept)).toBeGreaterThanOrEqual(500)
        const text = await response.text()
        expect(text).not.toMatch(/preparation_guide|load_range|load_recommendation/)
        expect(JSON.parse(text)).toMatchObject({ code: 'GENERATION_FAILED' })
      }
    })

    it('sends it to a 4.3.0 reader, and tells the handler which reader it is composing for', async () => {
      contexts.length = 0
      const response = await send(answer(v4Workout()), GENERATION_V4_ACCEPT)
      expect(response.status).toBe(200)
      const parsed = sessionAcceptanceSchema.safeParse((await response.json()).acceptance)
      expect(parsed.success).toBe(true)
      expect(contexts.map((context) => context.readerContract)).toEqual(['4.3.0'])

      await send(answer(legacyWorkout()), GENERATION_ERROR_ACCEPT)
      expect(contexts.map((context) => context.readerContract)).toEqual(['4.3.0', '4.2.0'])
    })

    it('still sends a legacy workout to every reader', async () => {
      for (const accept of [null, GENERATION_ERROR_ACCEPT, GENERATION_V4_ACCEPT]) {
        const response = await send(answer(legacyWorkout()), accept)
        expect(response.status, String(accept)).toBe(200)
      }
    })
  })

  it('rolls back readably: pre-V4 row schemas read V4 rows by dropping the new columns', () => {
    // The pre-V4 row schemas are these schemas without the V4 keys, and they
    // are non-strict: an older client strips what it does not know.
    const preV4Exercise = workoutExerciseRowSchema.omit({ load_range: true, load_recommendation: true })
    const preV4Section = workoutSectionRowSchema.omit({ preparation_guide: true })
    const preV4Session = workoutSessionRowSchema.omit({ request_meaning: true })
    const v4 = v4Reconstruction()

    const anchor = preV4Exercise.parse(v4.sections[1].blocks[0].exercises[0].exercise)
    expect(anchor).toMatchObject({ load_type: 'absolute', load_value: 135 })
    expect(anchor).not.toHaveProperty('load_recommendation')
    const ranged = preV4Exercise.parse(v4.sections[2].blocks[0].exercises[0].exercise)
    // An old reader of a ranged row sees no number — never a midpoint.
    expect(ranged).toMatchObject({ load_type: 'none', load_value: null })
    expect(preV4Section.parse(v4.sections[0].section)).not.toHaveProperty('preparation_guide')
    expect(preV4Session.parse(v4.session)).toMatchObject({ goal_preset: 'balanced', requested_intensity: 6 })

    // The snapshot a session read answers is readable with or without the documents.
    const snapshot: SessionSnapshot = sessionSnapshotSchema.parse({
      session: v4.session,
      state: v4.state,
      sections: v4.sections.map((entry) => ({
        section: entry.section,
        blocks: entry.blocks.map((held) => ({ block: held.block, exercises: held.exercises.map(({ exercise, set_logs }) => ({ exercise, set_logs })) })),
      })),
    })
    expect(snapshot.sections).toHaveLength(3)
  })

  it('rolls back readably: a 4.2.0 client restores every favorite without a V4 shape and names the rest outdated', () => {
    // Every favorite a 4.2.0 client can parse is stamped 4.2.0 or older…
    const legacy = favoriteDraft(sessionReconstructionSchema.parse(legacyReconstructionInput()))
    expect(legacy.ok && legacy.value.snapshot_contract_version).toBe('4.2.0')
    // …and a V4 one is stamped 4.3.0, which a 4.2.0 registry does not list, so
    // it answers "outdated" in one sentence instead of failing in a screen.
    const preV4Registry = Object.keys(SNAPSHOT_SCHEMAS).filter((version) => version !== V4_CONTRACT_VERSION)
    expect(preV4Registry).toEqual(['4.1.0', '4.2.0'])
    const v4 = favoriteDraft(v4Reconstruction())
    expect(v4.ok && preV4Registry.includes(v4.value.snapshot_contract_version)).toBe(false)

    const unknown = restore(favoriteRow({}, '9.9.9'), '2026-12-04')
    expect(!unknown.ok && isOutdatedSnapshot(unknown.error)).toBe(true)
    // This build reads all three.
    expect(SNAPSHOT_SCHEMAS['4.3.0']).toBe(workoutSnapshotSchema)
  })
})
