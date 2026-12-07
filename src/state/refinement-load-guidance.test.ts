/**
 * TASK-036 (REQ-036; AC-R036-01…03; G24, R04, R31) — the load-guidance
 * source and the actual-versus-target contract.
 *
 * Every reading is held to its existing owner (`loadText`, `equipmentName`,
 * `preparedTargets` since V4 TASK-014, the logged rows History reads) and to the contract
 * `docs/specs/LOAD_GUIDANCE_CONTRACT.md`. The repeated circuit criterion is
 * consumed from TASK-003's receipts, not re-implemented.
 *
 * A3 task 2 carried two checks later, with the live-row wiring task (F8);
 * A3 TASK-110 restores both: the check that consumes TASK-003's receipts
 * (AC-R036-02), whose evidence file `src/ui/block-panel.test.tsx` now reads
 * Round 7's cards, and AC-R036-03's live consumer, re-pointed from the
 * build's gallery cards page at the real Review and Workout rows (and
 * Round 7's accepted cards state).
 *
 * Synthetic data only: no account, no network, no write.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createElement } from 'react'
import { MemoryRouter, RouterProvider, createMemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import { verifyReceipt } from '../../scripts/refinement/lib/required-check.mjs'
import { routes } from '../app/router'
import { REVIEW_PATH } from '../app/ReviewRoute'
import type { SessionsClient } from '../data/sessions'
import { timedBlock } from '../dev/gallery-refinement-fixtures'
import { GalleryRefinements } from '../dev/gallery-refinements'
import { formatBadgesAcceptance, formatBadgesSnapshot } from '../test/format-badges-fixture'
import { AppProviders, signedIn } from '../test/render'
import { FIXTURE_USER_ID } from '../test/user-data-double'
import { createWorkoutDouble } from '../test/workout-double'
import { ok, type Result } from './errors'
import { reviewHandoff } from './review-handoff'
import type { SessionSnapshot } from './schemas'

import { Constants, type Enums } from '../data/database.types'
import { loadApplies, movementActualFromDraft } from '../data/refinement-logging-rules'
import { makeGenerationOutput, makePrescription, makeSessionAcceptance, makeWorkoutBlock } from '../test/factories'
import { reconstructionFixture } from '../test/workout-double'
import { liveMovementReadings, prescribedLoadReading } from '../ui/refinements/movement-readings'
import { preparedTargets } from './v4-accepted-target'
import { ADVISORY_POLICY_VERSION } from './v4-prepared-versions'
import { rowPayload, targetContextRow } from '../test/v4-target-fixtures'
import { EQUIPMENT_INCREMENTS, incrementFor } from './progression'
import {
  LOAD_DEFINITION_DEPENDENCIES,
  LOAD_GUIDANCE_SOURCES,
  LOAD_MEANINGS,
  performedLoad,
  prescribedLoad,
} from './refinement-load-guidance'
import { equipmentName, loadText } from './review'
import type { SessionAcceptance, WorkoutBlock } from './schemas'
import { loggedSet } from './session-detail'

const ROOT = resolve(import.meta.dirname, '../..')
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8')
const CONTRACT = 'docs/specs/LOAD_GUIDANCE_CONTRACT.md'

type LoadGuidance = Enums<'load_guidance'>
const LOAD_TYPES = Constants.public.Enums.load_guidance
const UNITS = [...Constants.public.Enums.weight_unit, null] as const

/** Anything that reads as a span, an approximation or a per-hand gloss. */
const RANGE_LIKE = /\d\s*[–—-]\s*\d|~|approx|range|\bto\b/i
const PER_HAND_GLOSS = /hand|each|per\b|pair|×|\bx\s*2/i

function value(type: LoadGuidance): number | null {
  return type === 'absolute' ? 24 : type === 'percent_1rm' ? 75 : type === 'rir' ? 2 : null
}

describe('TASK-036 load-guidance source and actual-versus-target contract', () => {
  it('AC-R036-01 reads every load meaning and unit from the prescription’s own columns through loadText, and never a range', () => {
    // Total over the enum, in the same terms as the formatter.
    expect(Object.keys(LOAD_MEANINGS).sort()).toEqual([...LOAD_TYPES].sort())

    for (const type of LOAD_TYPES) {
      for (const unit of UNITS) {
        const columns = { load_type: type, load_value: value(type), equipment_used: 'barbell' }
        const reading = prescribedLoad(columns, unit)
        const meaning = LOAD_MEANINGS[type]
        expect(reading.role).toBe('prescribed-target')
        expect(reading.text, `${type} ${unit}`).toBe(loadText(type, value(type), unit))
        expect(reading.value).toBe(meaning.value)
        // A unit only for a weight, and only the profile's: none is guessed.
        expect(reading.unit).toBe(meaning.weightUnit ? unit : null)
        expect(reading.amount).toBe(meaning.value === 'none' ? null : value(type))
        // No production range rule exists (LOAD-RANGE-RULE).
        expect(reading.range).toBeNull()
        expect(reading.rangeDependency).toBe('LOAD-RANGE-RULE')
        expect(reading.text ?? '').not.toMatch(RANGE_LIKE)
      }
    }

    expect(prescribedLoad({ load_type: 'absolute', load_value: 60, equipment_used: 'barbell' }, 'kg').text).toBe('60 kg')
    expect(prescribedLoad({ load_type: 'absolute', load_value: 60, equipment_used: 'barbell' }, 'lb').text).toBe('60 lb')
    // An unread unit states the number alone.
    expect(prescribedLoad({ load_type: 'absolute', load_value: 60, equipment_used: 'barbell' }, null)).toMatchObject({ text: '60', unit: null })
    // Unloaded is not zero, and a value-less kind invents no number.
    expect(prescribedLoad({ load_type: 'none', load_value: null, equipment_used: 'bodyweight' }, 'kg')).toMatchObject({ text: null, amount: null })
    expect(prescribedLoad({ load_type: 'prior_session', load_value: 80, equipment_used: 'barbell' }, 'kg')).toMatchObject({ text: 'Match last session', amount: null })
    expect(prescribedLoad({ load_type: null, load_value: null, equipment_used: 'barbell' }, 'kg')).toMatchObject({ text: null, loadType: null })

    // The live consumer reads this model: the same text, for every kind.
    for (const type of LOAD_TYPES) {
      const prescription = { exercise_id: 'kb-swing', equipment_used: 'kettlebell', load_type: type, load_value: value(type) }
      expect(liveMovementReadings(prescription, 'kg').load).toBe(
        prescribedLoadReading(prescribedLoad(prescription, 'kg').text, 'kettlebell'),
      )
    }
    expect(read('src/ui/refinements/movement-readings.ts')).toMatch(/prescribedLoad\(prescription, weightUnit\)\.text/)
  })

  it('AC-R036-01 states no per-hand reading: the stored number is shown unchanged beside its implement, never doubled, halved or explained', () => {
    // OVR-01 states the dumbbell step per hand; progression implements it.
    expect(EQUIPMENT_INCREMENTS.dumbbells).toEqual({ lb: 5, kg: 2 })
    expect(incrementFor('dumbbells', 'kg')).toBe(2)
    expect(read('docs/specs/OVR-01_progressive-overload.md')).toContain('Dumbbell 5 lb / 2 kg per hand')

    for (const equipment of ['dumbbells', 'kettlebells', 'dumbbell-pair', 'barbell']) {
      for (const unit of ['kg', 'lb'] as const) {
        const reading = prescribedLoad({ load_type: 'absolute', load_value: 22, equipment_used: equipment }, unit)
        expect(reading.text).toBe(`22 ${unit}`)
        expect(reading.text).not.toMatch(PER_HAND_GLOSS)
        expect(reading.implement).toBe(equipmentName(equipment))
        expect(reading.perHand).toEqual({ stated: false, dependency: 'LOAD-PER-HAND' })
      }
    }
    // The implement carries the sense, beside the name, not in the load.
    const pair = liveMovementReadings({ exercise_id: 'dumbbell-row', equipment_used: 'dumbbell-pair', load_type: 'absolute', load_value: 22 }, 'kg')
    expect(pair).toEqual({ name: 'dumbbell row', equipment: 'dumbbell pair', load: '22 kg' })
  })

  it('AC-R036-01 keeps the prescribed target apart from the weight performed, each in its own unit', () => {
    // A performed weight is the logged row's, in the unit it was logged in.
    expect(performedLoad({ weight: 50, weight_unit: 'lb' })).toEqual({ role: 'performed', weight: 50, unit: 'lb' })
    // Not recorded is not zero, and is never filled from the prescription.
    expect(performedLoad({ weight: null, weight_unit: 'kg' })).toBeNull()
    expect(performedLoad({ weight: 0, weight_unit: 'kg' })).toEqual({ role: 'performed', weight: 0, unit: 'kg' })

    // History's own reader states the same weight and unit, unconverted.
    const [row] = reconstructionFixture({
      sections: [{ blocks: [{ exercises: [{ setLogs: [{ weight: 50, weight_unit: 'lb' }] }] }] }],
    }).sections[0].blocks[0].exercises[0].set_logs
    const performed = performedLoad(row)!
    expect(loggedSet(row).weight).toBe(`${performed.weight} ${performed.unit}`)
    // The target is read in the profile's unit and is unchanged by any log.
    const target = prescribedLoad({ load_type: 'absolute', load_value: 24, equipment_used: 'kettlebell' }, 'kg')
    expect(target).toMatchObject({ role: 'prescribed-target', amount: 24, unit: 'kg', text: '24 kg' })

    // The logging rules never carry the target into an actual.
    const prescription = {
      exercise_id: 'kb-swing', modality: 'reps' as const, sets: null, target_kind: 'fixed' as const, target_value: 12,
      target_min: null, target_max: null, target_sequence: null, per_side: false, distance_unit: null,
      equipment_used: 'kettlebell', load_type: 'absolute' as const, load_value: 24,
    }
    const blank = movementActualFromDraft(
      { id: 'm-1', workoutExerciseId: 'e-1', prescription, partialRound: 2, weightUnit: 'kg', draft: { amount: '5', weight: '' } },
      'amrap',
    )
    expect(blank.ok && blank.value).toMatchObject({ actual_reps: 5, weight: null })
    const typed = movementActualFromDraft(
      { id: 'm-2', workoutExerciseId: 'e-1', prescription, partialRound: null, weightUnit: 'lb', draft: { amount: '', weight: '20' } },
      'amrap',
    )
    expect(typed.ok && typed.value).toMatchObject({ weight: 20, weight_unit: 'lb' })

    // The read model reads only prescription columns.
    const source = read('src/state/refinement-load-guidance.ts')
    expect(source).toMatch(/export function prescribedLoad\(\s*columns: PrescribedLoadColumns,/)
    expect(source).toMatch(/export interface PrescribedLoadColumns \{\s*readonly load_type[^}]*readonly load_value[^}]*readonly equipment_used: string\s*\}/)
  })

  it('AC-R036-01 names one existing owner per reading and promotes no synthetic preview range into production code', () => {
    for (const { field, owner } of LOAD_GUIDANCE_SOURCES) {
      expect(existsSync(resolve(ROOT, owner.module)), field).toBe(true)
      expect(read(owner.module), `${field}: ${owner.module} exports ${owner.name}`).toMatch(
        new RegExp(`export (function|const) ${owner.name}\\b`),
      )
    }
    const contract = read(CONTRACT)
    for (const { field, owner } of LOAD_GUIDANCE_SOURCES) {
      expect(contract, field).toContain(`\`${field}\``)
      expect(contract, owner.name).toContain(`\`${owner.name}\``)
    }

    // The read model and its consumer import nothing from the gallery or a
    // fixture, and carry no band, range or sample load of their own.
    for (const file of ['src/state/refinement-load-guidance.ts', 'src/ui/refinements/movement-readings.ts']) {
      const source = read(file)
      expect(source, file).not.toMatch(/from '[^']*\/(dev|test)\//)
      expect(source, file).not.toMatch(/\d+\s*[–-]\s*\d+\s*%|\d+\s*(lb|kg)\b['`]/)
    }
    // The prompt's LOAD GUIDANCE stays a composition instruction and code fills
    // every load. V4 TASK-009 (prompt 5.6.0, REQ-008) removed its intensity
    // percent bands at the source: lifting load no longer scales by intensity.
    const prompt = read('supabase/functions/_shared/prompt.ts')
    expect(prompt).toMatch(/LOAD GUIDANCE\nLifting load ignores intensity/)
    expect(prompt).toContain('Code fills\nloads from logged history.')
    expect(prompt).not.toMatch(/roughly 0–40%|80–90%\+/)
    // A prescription holds one value. Workout v4 TASK-002 (AC-V4-002-01) adds
    // the range as its own versioned document, `load_range`, beside that value
    // — never a second scalar weight column — and no producer emits it yet, so
    // this read model still states no range.
    const types = read('src/data/database.types.ts')
    expect(types).toMatch(/load_value: number \| null/)
    expect(types).not.toMatch(/load_(min|max|low|high)\b|weight_suggested/)
    expect([...types.matchAll(/load_range\??: (.+)/g)].map((match) => match[1])).toEqual([
      'Json | null',
      'Json | null',
      'Json | null',
    ])
    expect(prescribedLoad({ load_type: 'none', load_value: null, equipment_used: 'dumbbells' }, 'lb').range).toBeNull()
  })

  // A3 TASK-110 (F8): the build's case, restored once TASK-003's evidence
  // file (src/ui/block-panel.test.tsx) is carried onto Round 7.
  it('AC-R036-02 consumes TASK-003’s current passing evidence that the verified circuit has no Review weight change and keeps its optional logger', () => {
    const manifestPath = resolve(ROOT, 'evidence/refinement/task-003/required-cases.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      checks: Record<string, { runner: string; files: string[]; cases: { name: string; criterion: string }[] }>
    }
    const expected: Record<string, string> = {
      'check-01': 'TASK-003 consistent format badges and truthful prescribed load > AC-R003-04 offers no Review Change weight control on the verified circuit and keeps its actual weight entry in the optional logger',
      'check-02': 'TASK-003 consistent format badges and truthful prescribed load > AC-R003-04 keyboard and touch: the verified circuit explains its suggestion without a Review weight change, and its optional logger takes the actual weight',
    }
    for (const [checkId, name] of Object.entries(expected)) {
      const check = manifest.checks[checkId]
      expect(check.cases.map((testCase) => testCase.name), checkId).toContain(name)
      const problems = verifyReceipt({
        cwd: ROOT,
        evidenceRoot: resolve(ROOT, 'evidence/refinement'),
        task: 'TASK-003',
        checkId,
        check,
        manifestPath,
      })
      expect(problems, checkId).toEqual([])
      const receipt = JSON.parse(read(`evidence/refinement/task-003/results/${checkId}.json`)) as {
        verdict: string
        requiredCases: { name: string; status: string }[]
      }
      expect(receipt.verdict).toBe('passed')
      expect(receipt.requiredCases.find((testCase) => testCase.name === name)?.status, checkId).toBe('passed')
    }
    // The contract names both consumed cases (prose is wrapped, so spaces are folded).
    const contract = read(CONTRACT).replace(/\s+/g, ' ')
    expect(contract).toContain(expected['check-01'].split(' > ')[1])
    expect(contract).toContain(expected['check-02'].split(' > ')[1])
  })

  // V4 TASK-014 (REQ-014, AC-V4-014-05) replaced the anchor-only Review
  // suggestion this case read: Review's weight change now belongs to a
  // supported prepared target, which TASK-011's engine decides only for
  // ordinary standard and superset work. So the circuit still has none (the
  // receipt this case consumes), and — a V4 consequence, recorded for UAT —
  // neither have EMOM, AMRAP and For Time, which have no prepared decision.
  it('AC-R036-02 keeps the circuit without a Review weight change; since V4 TASK-014 only a supported prepared target offers one', () => {
    const lifted = makePrescription({ exercise_id: 'kb-swing', equipment: 'kettlebell', session_function: 'accessory', load_type: 'rir', load_value: 2 })
    const structures: readonly WorkoutBlock['structure_type'][] = ['standard', 'superset', 'circuit', 'emom', 'amrap', 'for_time']
    const blocks = structures.map((structure_type) =>
      makeWorkoutBlock({
        structure_type,
        rounds: structure_type === 'circuit' || structure_type === 'superset' ? 2 : null,
        timer_type: structure_type === 'emom' ? 'per_minute' : structure_type === 'amrap' || structure_type === 'for_time' ? 'countdown' : 'none',
        timer_seconds: structure_type === 'emom' || structure_type === 'amrap' || structure_type === 'for_time' ? 600 : null,
        exercises: [lifted],
      }),
    )
    const acceptance: SessionAcceptance = makeSessionAcceptance({
      workout: makeGenerationOutput({ sections: [{ section_type: 'accessory', section_title: 'Accessory', section_notes: null, blocks }] }),
    })
    // A stored record for every format's context, as if each had been decided.
    const contexts = structures.map((format) => {
      const contextKey = `movement|kb-swing|kettlebell|accessory|${format}|kg|fixed:15`
      const load = { value: 24, unit: 'kg' as const, per_hand: true }
      return targetContextRow('a0000001-0000-4000-8000-000000000000', {
        context_key: contextKey, exercise_id: 'kb-swing', equipment_used: 'kettlebell',
        payload: rowPayload({
          structure_type: format,
          reference: { load, reps: 15, date: '2026-09-20' },
          decision: { rule_version: ADVISORY_POLICY_VERSION, kind: 'hold', suggested: load, evidence: { context_key: contextKey, source_revision: 1, digest: null } },
        }),
      })
    })
    const targets = preparedTargets({ acceptance, contexts, weightUnit: 'kg' })
    const offered = structures.map((_, blockIndex) => targets.has(`section-0-block-${blockIndex}-exercise-0`))
    expect(offered).toEqual([true, true, false, false, false, false])
    // The circuit's movement still takes an actual weight in the optional logger (a loaded implement).
    expect(loadApplies({ equipment_used: 'kettlebell' })).toBe(true)
    // The rule is the engine's own context scope, in one place.
    expect(read('src/state/v4-accepted-target.ts')).toMatch(/contextExclusions\(context\)\.length === 0/)
  })

  it('AC-R036-03 records each definition dependency the source cannot establish, with its owner and what continues meanwhile', () => {
    expect(LOAD_DEFINITION_DEPENDENCIES.map((dependency) => dependency.id)).toEqual(['LOAD-RANGE-RULE', 'LOAD-PER-HAND'])
    const contract = read(CONTRACT)
    for (const dependency of LOAD_DEFINITION_DEPENDENCIES) {
      expect(dependency.owner).toBe('Eric')
      for (const text of [dependency.blocks, dependency.reason, dependency.continues]) expect(text.length).toBeGreaterThan(20)
      expect(contract).toMatch(new RegExp(`\`${dependency.id}\` — Owner: Eric\\. Blocks:`))
    }
    // Recorded as open, with no option chosen and no implementation claimed.
    expect(contract).toContain('no option is pre-selected')
    expect(contract).not.toMatch(/\b(recommended|selected) option\b/i)
    expect(contract).toMatch(/does not claim a load range, a per-hand label or any other undefined feature is\s+implemented/)
    for (const id of ['REQ-036', '#663', 'TASK-036', 'G24', 'R04', 'R31', 'AC-R036-01', 'AC-R036-02', 'AC-R036-03',
      'EVID-8D879C0997E4', 'EVID-76CED19E0F10', 'eded158cfd928d382c9a9409e2c372270312741d', '/gallery/refinements?state=cards',
      'src/ui/refinements/movement.tsx', 'src/ui/refinements/workout-card.tsx']) {
      expect(contract, id).toContain(id)
    }
  })

  // A3 TASK-110 (F8; Q-002, owner decision 6): re-pointed from the build's
  // gallery cards page, which Round 7 replaced, at the real Review and Workout
  // rows — the same reading on the actual routes, for every load meaning,
  // and on Round 7's accepted cards state, whose live rows are the route's
  // own TimedWorkoutFlow. The prescription's own load is the load shown; no
  // gallery sample (suggested loads) reaches either route.
  it('AC-R036-03 continues the prescribed-load presentation on the gallery cards state through the read model, with no range', { timeout: 30_000 }, async () => {
    const user = userEvent.setup()
    const acceptance = formatBadgesAcceptance()
    const startedAt = new Date(Date.now() - 60_000).toISOString()
    const running = formatBadgesSnapshot(acceptance, { userId: FIXTURE_USER_ID, startedAt })
    let started = false
    const sessions: Partial<SessionsClient> = {
      accept: async () => ok(formatBadgesSnapshot(acceptance, { userId: FIXTURE_USER_ID })) as Result<SessionSnapshot>,
      start: async () => { started = true; return ok({ session: running.session, state: 'active' as const }) },
      resume: async () => ok(started ? running : null),
      snapshot: async () => ok(running),
    }
    const double = createWorkoutDouble({ session: null, sessions })
    const router = createMemoryRouter(routes, {
      initialEntries: ['/', { pathname: REVIEW_PATH, state: reviewHandoff(acceptance) }],
      initialIndex: 1,
    })
    render(createElement(AppProviders, { ...signedIn({ workout: double.clients }), children: createElement(RouterProvider, { router }) }))
    await screen.findByRole('heading', { level: 1, name: acceptance.workout.title })

    // What the read model says each prescription's target is, in the profile's unit.
    const blocks = acceptance.workout.sections[0].blocks
    const expected = (index: number) => blocks[index].exercises.map((exercise) =>
      prescribedLoadReading(
        prescribedLoad({ ...exercise, equipment_used: exercise.equipment }, 'kg').text,
        equipmentName(exercise.equipment),
      ))
    // Each block's rows, as the route draws them: every MovementIdentity's
    // load (Round 7 states it beside the prescription), and the live ladder's
    // summary line.
    const loads = (card: HTMLElement) => {
      const ladder = [...card.querySelectorAll<HTMLElement>('[data-ladder-movement]')]
      if (ladder.length > 0) return ladder.map((line) => line.querySelector('[data-movement-load]')?.textContent ?? null)
      return [...card.querySelectorAll<HTMLElement>('.clr-movement-identity')]
        .filter((identity) => identity.closest('dialog') === null)
        .map((identity) => identity.querySelector('[data-movement-detail]')?.children[1]?.textContent ?? null)
    }
    const blockCards = () => [...document.querySelectorAll<HTMLElement>('main .clr-card')].filter((card) =>
      card.querySelector('[data-movement-group-header]')?.closest('.clr-card') === card)
    const check = (context: string) => {
      const cards = blockCards()
      expect(cards, context).toHaveLength(blocks.length)
      cards.forEach((card, index) => {
        const want = expected(index)
        expect(loads(card), `${context} ${index}`).toEqual(want)
        for (const load of loads(card)) {
          expect(load ?? '').not.toMatch(RANGE_LIKE)
          expect(load ?? '').not.toMatch(PER_HAND_GLOSS)
        }
      })
    }
    expect(blocks.flatMap((_, index) => expected(index)).some((load) => load !== null)).toBe(true)
    check('review')
    await user.click(screen.getByRole('button', { name: 'Start workout' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/workout'))
    await screen.findByRole('list', { name: 'Movements in this superset' })
    check('workout')
    cleanup()

    // Round 7's accepted cards state draws the same reading on its live rows.
    render(createElement(MemoryRouter, { initialEntries: ['/gallery/refinements?state=cards'] }, createElement(GalleryRefinements)))
    const state = document.querySelector<HTMLElement>('[data-refinement-state="cards"]')!
    const galleryLoads = [...state.querySelectorAll<HTMLElement>('.clr-movement-identity')]
      .map((identity) => identity.querySelector('[data-movement-detail]')?.children[1]?.textContent ?? null)
    const galleryWant = (['emom', 'amrap', 'for_time'] as const).flatMap((kind) => timedBlock(kind).exercises.map(({ prescription }) =>
      prescribedLoadReading(prescribedLoad(prescription, 'lb').text, equipmentName(prescription.equipment_used))))
    expect(galleryWant.some((load) => load !== null)).toBe(true)
    expect(galleryLoads).toEqual(galleryWant)
    for (const load of galleryLoads) {
      expect(load ?? '').not.toMatch(RANGE_LIKE)
      expect(load ?? '').not.toMatch(PER_HAND_GLOSS)
    }
  })
})
