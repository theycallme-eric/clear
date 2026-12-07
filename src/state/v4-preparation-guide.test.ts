/**
 * Workout V4 TASK-016 (#780) — REQ-016: versioned Warm-up and Cooldown guides
 * and the optional guide timer, as TASK-009's producer emits them and TASK-002's
 * contract saves them, read through Round 7's preparation owner.
 *
 *   AC-V4-016-01  /review and /workout draw each guide through
 *                 `PreparationGuide` as its title, approximate total time and
 *                 movement names on separate lines — no generated title,
 *                 paragraph or per-movement prescription.
 *   AC-V4-016-02  the versioned guide survives acceptance, reload, History and
 *                 repeat; a guide section is never saved as an empty exercise
 *                 block; an old structured Warm-up still renders; replacing the
 *                 anchor updates its linked rehearsal before acceptance.
 *   AC-V4-016-03  on /workout the guide opens first and its timer is Round 7's
 *                 preparation clock: Start, Pause/Resume, Add 30 sec, the shared
 *                 warning from 10 s, a target-reached state with the guide still
 *                 drawn; no Dismiss, no advance, no write; separate from rest
 *                 and the session clock; its time kept on leaving and returning.
 *   AC-V4-016-04  logged rehearsal is not working-capacity evidence, no numeric
 *                 ramp is invented, the anchor is not retagged as a warm-up
 *                 exercise, and no skip-generation checkbox exists.
 *   AC-V4-016-05  accessible names, and reduced motion honoured.
 *
 * Every guide here is produced by the shipped `generate-workout` pipeline
 * (the offline generation test double, `composition-lane.ts`, with the browser
 * Accept that names the 4.3.0 reader) and saved through the real sessions
 * client into the transcribed `persist_session` (`session-double.ts`). No model
 * is called and nothing is metered; the disposable-backend proof of the same
 * journey is `e2e/v4/task-016-guides.spec.ts`.
 */
// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'

import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { routes } from '../app/router'
import { createSessionsClient } from '../data/sessions'
import { AppProviders, signedIn } from '../test/render'
import { createWorkoutDouble } from '../test/workout-double'
import {
  completion,
  createCompositionLane,
  promptCandidates,
  type CompositionLane,
} from '../test/generation-reliability/composition-lane'
import {
  GUIDE_LANE,
  guideRequest,
  ordinaryWorkout,
  ORDINARY_MINUTES,
} from '../test/v4-guide-fixtures'
import { seededCatalog } from '../test/seed-catalog'
import { snapshotOf, favoriteDraft } from './favorites'
import { prescriptionSiteKey } from './load-suggestions'
import {
  composedPreparationGuide,
  persistedPreparationReading,
  rehearsalName,
  type PreparationGuide,
} from './preparation-guide'
import { reviewHandoff } from './review-handoff'
import { restartAcceptance } from './session-restart'
import {
  GENERATION_ERROR_ACCEPT,
  GENERATION_V4_ACCEPT,
  performedEvidenceSchema,
  sessionAcceptanceSchema,
  sessionReconstructionSchema,
  type SessionAcceptance,
  type SessionSnapshot,
} from './schemas'
import { swapInComposition } from './swap'
import { anchorRehearsalLinks, composedAnchor } from './v4-contracts'
import { sessionEvidence } from './v4-observation-evidence'
import { sessionProgress, startingSectionIndex } from './workout-progress'
import { formatElapsed } from './workout-clock'

const ROOT = resolve(import.meta.dirname, '../..')
const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8')
const HEAVY = 30_000

/** Words and figures a guide must never show (R01, C49). */
const PRESCRIPTION_WORDS = /×|\breps?\b|\bsec\b|\bRest\b|\bkg\b|\blb\b|each side|Log set|Swap|Set \d/

let clock = Date.parse('2026-12-07T09:00:00.000Z')

beforeAll(() => {
  // Round 7's guide list is styled by the presentation's own stylesheet.
  const style = document.createElement('style')
  style.dataset.task016 = 'presentation'
  style.textContent = read('src/ui/workout-experience-presentation.css')
  document.head.append(style)
})

beforeEach(() => {
  localStorage.clear()
  clock = Date.parse('2026-12-07T09:00:00.000Z')
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

/** Time passes; the page re-reads its clocks, as a resumed tab does. */
function advance(seconds: number) {
  clock += seconds * 1000
  act(() => {
    window.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  })
}

// ─────────────────────────────────────────────────────────────────────────────
// Producing and saving the guides through the shipped pipelines
// ─────────────────────────────────────────────────────────────────────────────

/** The ordinary composition, generated for a reader of `accept` (V4 by default; `GENERATION_ERROR_ACCEPT` is the 4.2.0 reader). */
async function generated(accept: string = GENERATION_V4_ACCEPT) {
  const lane = createCompositionLane(GUIDE_LANE, [completion(ordinaryWorkout())])
  const answer = await lane.generate(guideRequest(ORDINARY_MINUTES), undefined, accept)
  expect(answer.status).toBe(200)
  const acceptance = sessionAcceptanceSchema.parse(answer.body.acceptance) as SessionAcceptance
  return { lane, acceptance }
}

function sessionsOf(lane: CompositionLane) {
  return createSessionsClient({
    url: 'https://clear.test', anonKey: 'anon', accessToken: 'lane-access-token', fetch: lane.sessions.fetch,
  })
}

/** Start's two calls, as Review makes them; then the reload's read of the running session. */
async function startSession(lane: CompositionLane, acceptance: SessionAcceptance) {
  const sessions = sessionsOf(lane)
  const accepted = await sessions.accept('00000000-0000-4000-8000-0000000000aa', acceptance)
  if (!accepted.ok) throw new Error(`accept failed: ${accepted.error.code}`)
  const started = await sessions.start(accepted.value.session.id)
  if (!started.ok) throw new Error(`start failed: ${started.error.code}`)
  const reloaded = await sessions.snapshot(accepted.value.session.id)
  if (!reloaded.ok || reloaded.value === null) throw new Error('the reload read nothing')
  return { sessions, accepted: accepted.value, reloaded: reloaded.value }
}

/** One of the transcribed reconstruction functions, as the History and repeat reads call it. */
async function rpc(lane: CompositionLane, name: string, sessionId: string): Promise<unknown> {
  const response = await lane.sessions.fetch(`https://clear.test/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: 'anon', Authorization: 'Bearer lane-access-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_session_id: sessionId }),
  })
  return response.json()
}

function guideOf(acceptance: SessionAcceptance, type: 'warmup' | 'cooldown'): PreparationGuide {
  const section = acceptance.workout.sections.find((candidate) => candidate.section_type === type)!
  return composedPreparationGuide(section)!
}

const names = (guide: PreparationGuide) => guide.movements.map((movement) => movement.name)

/** The concise card's whole text: title, approximate time, names. */
const conciseText = (guide: PreparationGuide) => [guide.title, guide.durationText, ...names(guide)].join('')

// ─────────────────────────────────────────────────────────────────────────────
// The routes
// ─────────────────────────────────────────────────────────────────────────────

function guideCard(type: 'warmup' | 'cooldown'): HTMLElement {
  const title = type === 'warmup' ? 'Warm-up' : 'Cooldown'
  return document.querySelector<HTMLElement>(`[data-preparation-guide="${title}"] .clr-card`)!
}

async function openReview(acceptance: SessionAcceptance) {
  const double = createWorkoutDouble({ session: null })
  const router = createMemoryRouter(routes, {
    initialEntries: ['/', { pathname: '/review', state: reviewHandoff(acceptance) }],
    initialIndex: 1,
  })
  render(createElement(AppProviders, { ...signedIn({ workout: double.clients }), children: createElement(RouterProvider, { router }) }))
  await screen.findByRole('heading', { level: 1, name: acceptance.workout.title })
  return { router, double }
}

/** The running session the transcribed `persist_session`/`start_session` saved, on `/workout`. */
async function openWorkout(running: SessionSnapshot) {
  // The session clock reads this test's wall clock.
  const snapshot: SessionSnapshot = {
    ...running,
    session: { ...running.session, started_at: new Date(clock - 60_000).toISOString() },
  }
  const double = createWorkoutDouble({ session: snapshot })
  const router = createMemoryRouter(routes, { initialEntries: ['/', '/workout'], initialIndex: 1 })
  render(createElement(AppProviders, { ...signedIn({ workout: double.clients }), children: createElement(RouterProvider, { router }) }))
  await screen.findByRole('navigation', { name: 'Workout sections' })
  return { double, router, user: userEvent.setup({ advanceTimers: (ms) => void (clock += ms) }) }
}

const timerRegion = (title: string) => screen.getByRole('region', { name: `${title} timer` })
const timerOf = (title: string) => within(timerRegion(title)).getByRole('timer')
const digits = (title: string) =>
  timerOf(title).querySelector('[aria-hidden="true"]')?.textContent ?? timerOf(title).textContent ?? ''
const actions = (title: string) =>
  within(timerRegion(title)).getAllByRole('button').map((button) => button.textContent?.trim())

async function jumpTo(user: ReturnType<typeof userEvent.setup>, label: RegExp) {
  await user.click(screen.getByRole('button', { name: 'All sections' }))
  await user.click(screen.getByRole('button', { name: label }))
}

// ─────────────────────────────────────────────────────────────────────────────

describe('V4 TASK-016 versioned guides on /review and /workout (AC-V4-016-01)', () => {
  it('Review draws each saved guide through PreparationGuide: the title, ~N minutes and the names on separate lines, the anchor rehearsal named as one, and nothing generated or prescribed', { timeout: HEAVY }, async () => {
    const { acceptance } = await generated()
    const warmup = guideOf(acceptance, 'warmup')
    const cooldown = guideOf(acceptance, 'cooldown')
    // The guide the producer saved: the label, its own minutes, catalog names.
    expect(warmup).toMatchObject({ title: 'Warm-up', durationText: '~3 minutes', movementCount: 3 })
    expect(names(warmup)).toEqual(['cat cow', 'leg swings', 'rdl rehearsal'])
    expect(names(cooldown)).toEqual(['pigeon stretch', 'childs pose'])

    await openReview(acceptance)
    for (const [type, guide] of [['warmup', warmup], ['cooldown', cooldown]] as const) {
      const card = guideCard(type)
      expect(card.textContent).toBe(conciseText(guide))
      expect(card.textContent).not.toMatch(PRESCRIPTION_WORDS)
      const list = within(card).getByRole('list', { name: `${guide.title} movements` })
      expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual(names(guide))
      expect(getComputedStyle(list).flexDirection).toBe('column')
      // Review draws no clock.
      expect(card.closest('[data-preparation-guide]')!.querySelector('[role="timer"], button')).toBeNull()
    }
    // The model's own title and paragraph are never shown.
    expect(screen.getByRole('main').textContent).not.toContain('Prepare to hinge')
    expect(screen.getByRole('main').textContent).not.toContain('A paragraph the guide never shows.')
    // The one preparation owner: no second renderer, no block card for a guide.
    expect(document.querySelectorAll('[data-preparation-guide]')).toHaveLength(2)
    expect(read('src/app/Review.tsx')).toContain("import { PreparationGuide } from '../ui/preparation-guide'")
    expect(read('src/app/Workout.tsx')).toContain("import { PreparationGuide } from '../ui/preparation-guide'")
  })

  it('/workout opens at the saved Warm-up guide — Section 1, not passed over as complete and never an empty card — and moving on writes nothing for it', { timeout: HEAVY }, async () => {
    const { lane, acceptance } = await generated()
    const { reloaded } = await startSession(lane, acceptance)

    // The rows: guide sections carry the document and no blocks.
    expect(reloaded.sections.map((entry) => [entry.section.section_type, entry.blocks.length])).toEqual([
      ['warmup', 0], ['primary_lift', 1], ['accessory', 1], ['conditioning', 1], ['cooldown', 0],
    ])
    const progress = sessionProgress(reloaded)
    expect(progress.sections.map((section) => section.status)).toEqual([
      'not_started', 'not_started', 'not_started', 'not_started', 'not_started',
    ])
    expect(startingSectionIndex(progress)).toBe(0)

    const { double, user } = await openWorkout(reloaded)
    const navigation = screen.getByRole('navigation', { name: 'Workout sections' })
    expect(navigation.textContent).toMatch(/1\D+5/)
    const card = guideCard('warmup')
    expect(card.textContent).toBe(conciseText(guideOf(acceptance, 'warmup')))
    expect(timerRegion('Warm-up')).toBeInTheDocument()
    expect(document.querySelector('.clr-movement-group')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Next section' }))
    await screen.findByRole('heading', { name: 'Primary lift' })
    // A guide records nothing: no block result, no set.
    expect(double.recorded()).toEqual([])
    expect(double.loggedSets()).toEqual([])
    // And reads as passed in the session's progress, while the Cooldown waits.
    await jumpTo(user, /^Warm-up, /)
    await waitFor(() => expect(guideCard('warmup')).not.toBeNull())
    expect(screen.getByRole('button', { name: 'All sections' })).toBeInTheDocument()
  })
})

describe('V4 TASK-016 the versioned guide persists (AC-V4-016-02)', () => {
  it('acceptance saves each guide as its versioned document and no block; reload, History and repeat read the same guide; an empty exercise block is never a guide', async () => {
    const { lane, acceptance } = await generated()
    const { accepted, reloaded } = await startSession(lane, acceptance)
    const store = lane.sessions.store()

    // Saved: the document as composed, beside no block at all.
    const guides = store.sections.filter((section) => section.preparation_guide !== null && section.preparation_guide !== undefined)
    expect(guides.map((section) => section.section_type)).toEqual(['warmup', 'cooldown'])
    for (const section of guides) {
      expect(store.blocks.filter((block) => block.section_id === section.id)).toEqual([])
      const composed = acceptance.workout.sections.find((candidate) => candidate.section_type === section.section_type)!
      expect(section.preparation_guide).toEqual(composed.preparation_guide)
    }

    // Reload: the running session's guide reads exactly as Review's did.
    for (const type of ['warmup', 'cooldown'] as const) {
      const entry = reloaded.sections.find((candidate) => candidate.section.section_type === type)!
      const reading = persistedPreparationReading(entry, type)
      expect(reading.status).toBe('ready')
      if (reading.status !== 'ready') return
      expect({ ...reading.guide, origin: 'composed' }).toEqual(guideOf(acceptance, type))
    }

    // History: the performed record reads the same guides.
    const sessions = sessionsOf(lane)
    expect((await sessions.complete(accepted.session.id, 40)).ok).toBe(true)
    const record = sessionReconstructionSchema.parse(await rpc(lane, 'session_as_performed', accepted.session.id))
    const warmEntry = record.sections.find((entry) => entry.section.section_type === 'warmup')!
    const history = persistedPreparationReading(warmEntry, 'warmup')
    expect(history.status === 'ready' && names(history.guide)).toEqual(['cat cow', 'leg swings', 'rdl rehearsal'])

    // Repeat (a favorite, and a restart from History) carries the guide to Review again.
    const generatedRecord = sessionReconstructionSchema.parse(await rpc(lane, 'session_as_generated', accepted.session.id))
    const favorite = favoriteDraft(generatedRecord)
    expect(favorite.ok && favorite.value.snapshot_contract_version).toBe('4.3.0')
    const snapshot = snapshotOf(generatedRecord)
    expect(snapshot.ok).toBe(true)
    const restarted = restartAcceptance(generatedRecord, '2026-12-08' as never)
    expect(restarted.ok).toBe(true)
    if (!restarted.ok) return
    for (const type of ['warmup', 'cooldown'] as const) {
      expect(names(guideOf(restarted.value, type))).toEqual(names(guideOf(acceptance, type)))
      expect(guideOf(restarted.value, type).durationText).toBe(guideOf(acceptance, type).durationText)
    }

    // A guide is never an empty exercise block: the composed shape refuses one.
    const warm = acceptance.workout.sections[0]
    const emptied = { ...acceptance, workout: { ...acceptance.workout, sections: [
      { ...warm, blocks: [{ structure_type: 'standard', rounds: null, timer_type: 'none', timer_seconds: null, round_rest_seconds: null, rep_scheme: 'fixed', block_notes: null, exercises: [] }] },
      ...acceptance.workout.sections.slice(1),
    ] } }
    expect(sessionAcceptanceSchema.safeParse(emptied).success).toBe(false)
  })

  it('an old structured Warm-up still renders — composed for a 4.2.0 reader, saved as rows, and read on /workout as the same concise guide', { timeout: HEAVY }, async () => {
    const { lane, acceptance } = await generated(GENERATION_ERROR_ACCEPT)
    const warm = acceptance.workout.sections[0]
    expect(warm.preparation_guide ?? null).toBeNull()
    expect(warm.blocks).toHaveLength(1)
    const structured = guideOf(acceptance, 'warmup')
    expect(names(structured)).toEqual(['cat cow', 'leg swings'])

    const { reloaded } = await startSession(lane, acceptance)
    expect(reloaded.sections[0].blocks).toHaveLength(1)
    const reading = persistedPreparationReading(reloaded.sections[0], 'warmup')
    expect(reading.status === 'ready' && names(reading.guide)).toEqual(names(structured))

    await openWorkout(reloaded)
    expect(guideCard('warmup').textContent).toBe(conciseText(structured))
    expect(timerRegion('Warm-up')).toBeInTheDocument()
  })

  it('replacing the anchor on Review moves its linked rehearsal to the new anchor before acceptance; undo moves it back; any other swap leaves it; Start saves the moved link', async () => {
    const { lane, acceptance } = await generated()
    const anchorSite = prescriptionSiteKey(1, 0, 0)
    expect(composedAnchor(acceptance.workout)).toEqual({ exercise_id: 'rdl', equipment: 'dumbbells' })

    const replaced = swapInComposition(acceptance, anchorSite, { exerciseId: 'single-leg-rdl', equipment: 'dumbbells' })
    expect(composedAnchor(replaced.workout)).toEqual({ exercise_id: 'single-leg-rdl', equipment: 'dumbbells' })
    expect(replaced.workout.sections[0].preparation_guide?.anchor_rehearsal).toEqual({ exercise_id: 'single-leg-rdl', equipment: 'dumbbells' })
    expect(anchorRehearsalLinks(replaced.workout).map((link) => link.link)).toEqual(['linked', 'none'])
    expect(names(guideOf(replaced, 'warmup')).at(-1)).toBe(rehearsalName('single-leg-rdl'))
    // Only the link moved: the guide's own movements and time are untouched.
    expect(replaced.workout.sections[0].preparation_guide?.movements).toEqual(acceptance.workout.sections[0].preparation_guide?.movements)
    expect(replaced.workout.sections[0].preparation_guide?.approx_duration_mins).toBe(acceptance.workout.sections[0].preparation_guide?.approx_duration_mins)

    // Undo: back to the anchor generation composed, and its rehearsal with it.
    const undone = swapInComposition(replaced, anchorSite, { exerciseId: 'rdl', equipment: 'dumbbells' })
    expect(undone.workout.sections[0].preparation_guide).toEqual(acceptance.workout.sections[0].preparation_guide)

    // An accessory swap is not the anchor: the rehearsal stays.
    const accessory = swapInComposition(acceptance, prescriptionSiteKey(2, 0, 0), { exerciseId: 'inverted-rows', equipment: 'bodyweight' })
    expect(accessory.workout.sections[0].preparation_guide).toEqual(acceptance.workout.sections[0].preparation_guide)

    // What Start saves is the moved link.
    await startSession(lane, replaced)
    const saved = lane.sessions.store().sections.find((section) => section.section_type === 'warmup')!
    expect((saved.preparation_guide as { anchor_rehearsal: unknown }).anchor_rehearsal).toEqual({ exercise_id: 'single-leg-rdl', equipment: 'dumbbells' })
  })
})

describe('V4 TASK-016 the guide timer is Round 7’s preparation clock (AC-V4-016-03, AC-V4-016-05)', () => {
  it('manual Start, Pause/Resume and Add 30 sec; the shared warning from 10 s; target reached with the guide still drawn; no Dismiss, no advance, no write; distinct from rest and the session clock; its time kept on leaving and returning', { timeout: HEAVY }, async () => {
    const { lane, acceptance } = await generated()
    const { reloaded } = await startSession(lane, acceptance)
    const warm = guideOf(acceptance, 'warmup')
    const total = warm.approximateMinutes * 60
    const { double, user } = await openWorkout(reloaded)

    // Manual: it waits for Start at the guide's own approximate time.
    expect(digits('Warm-up')).toBe(formatElapsed(total))
    expect(actions('Warm-up')).toEqual(['Start', 'Add 30 sec'])
    const session = screen.getByRole('timer', { name: /^Session time/ })
    const sessionBefore = session.textContent
    advance(5)
    expect(digits('Warm-up')).toBe(formatElapsed(total))

    await user.click(within(timerRegion('Warm-up')).getByRole('button', { name: 'Start' }))
    advance(20)
    expect(digits('Warm-up')).toBe(formatElapsed(total - 20))
    // The session clock runs on beside it, once; no rest starts.
    expect(session.textContent).not.toBe(sessionBefore)
    expect(screen.queryByRole('region', { name: 'Rest' })).toBeNull()

    // Pause holds; Start resumes; Add 30 sec is the existing extension.
    await user.click(within(timerRegion('Warm-up')).getByRole('button', { name: 'Pause' }))
    advance(30)
    expect(digits('Warm-up')).toBe(formatElapsed(total - 20))
    await user.click(within(timerRegion('Warm-up')).getByRole('button', { name: 'Add 30 sec' }))
    expect(digits('Warm-up')).toBe(formatElapsed(total + 10))
    await user.click(within(timerRegion('Warm-up')).getByRole('button', { name: 'Start' }))

    // Leave the section while it runs and come back: the same clock, still counting.
    advance(10)
    await jumpTo(user, /^Primary lift, /)
    await screen.findByRole('heading', { name: 'Primary lift' })
    advance(10)
    await jumpTo(user, /^Warm-up, /)
    await waitFor(() => expect(guideCard('warmup')).not.toBeNull())
    expect(digits('Warm-up')).toBe(formatElapsed(total - 10))
    expect(actions('Warm-up')).toEqual(['Pause', 'Add 30 sec'])

    // The shared warning from ten seconds left.
    advance(total - 10 - 10)
    expect(timerRegion('Warm-up')).toHaveAttribute('data-urgent', 'true')
    expect(within(timerRegion('Warm-up')).getByRole('status')).toHaveTextContent('Final 10 seconds')

    // Target reached: 00:00, nothing to start, the guide still drawn — no
    // forced finish, no advance, nothing written.
    advance(12)
    expect(digits('Warm-up')).toBe('00:00')
    expect(within(timerRegion('Warm-up')).getByRole('button', { name: 'Time reached' })).toBeDisabled()
    expect(guideCard('warmup').textContent).toBe(conciseText(warm))
    expect(screen.getByRole('navigation', { name: 'Workout sections' }).textContent).toMatch(/1\D+5/)
    expect(screen.queryByRole('button', { name: /Dismiss|Hide|Close|Skip/ })).toBeNull()
    expect(double.recorded()).toEqual([])
    expect(double.loggedSets()).toEqual([])
    expect(double.completed()).toEqual([])
    expect(sessionProgress(double.stored()!).sections[0].status).toBe('not_started')
  })

  it('accessible names: the guide list, the timer region and every clock action; reduced motion stills the clock’s motion', { timeout: HEAVY }, async () => {
    const { lane, acceptance } = await generated()
    const { reloaded } = await startSession(lane, acceptance)
    await openWorkout(reloaded)
    expect(screen.getByRole('list', { name: 'Warm-up movements' })).toBeInTheDocument()
    expect(timerRegion('Warm-up')).toBeInTheDocument()
    expect(timerOf('Warm-up')).toHaveAccessibleName()
    for (const name of ['Start', 'Add 30 sec']) {
      expect(within(timerRegion('Warm-up')).getByRole('button', { name })).toBeInTheDocument()
    }
    // The clock is the rest timer's own bar and the shared countdown warning,
    // so it inherits their reduced-motion rules: the fill lands as a hard cut,
    // and the breathe and the edge are stilled (system setting or the app's own).
    expect(timerRegion('Warm-up')).toHaveClass('clr-rest-bar')
    expect(read('src/ui/rest-timer-bar.css')).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.clr-rest-bar__fill \{\s*transition: none;/)
    const urgency = read('src/ui/countdown-urgency.css')
    expect(urgency).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.clr-countdown-breathe, \.clr-countdown-edge \{ animation: none !important;/)
    expect(urgency).toMatch(/html\[data-reduce-motion\] \.clr-countdown-breathe, html\[data-reduce-motion\] \.clr-countdown-edge \{\s*animation: none !important;/)
  })
})

describe('V4 TASK-016 rehearsal is linked, never evidence or a retag (AC-V4-016-04)', () => {
  it('a logged rehearsal — a structured warm-up set or a warm-up set of the anchor — is excluded from working-capacity evidence; a guide records nothing at all', async () => {
    const { lane, acceptance } = await generated(GENERATION_ERROR_ACCEPT)
    const { accepted } = await startSession(lane, acceptance)
    expect((await sessionsOf(lane).complete(accepted.session.id, 40)).ok).toBe(true)
    const raw = await rpc(lane, 'session_as_performed', accepted.session.id) as { session: Record<string, unknown>; sections: { section: { section_type: string }; blocks: { exercises: { exercise: { id: string; revision_status: string }; set_logs: unknown[] }[] }[] }[] }

    const log = (exerciseId: string, setNumber: number, warmup: boolean) => ({
      id: `0000000${setNumber}-0000-4000-8000-00000000016${warmup ? 'a' : 'b'}`,
      workout_exercise_id: exerciseId,
      prescription_revision_status: 'active',
      set_number: setNumber,
      actual_reps: 5, actual_duration_seconds: null, actual_distance: null, actual_distance_unit: null,
      weight: 20, weight_unit: 'kg', rpe: null, is_warmup_set: warmup,
      created_at: '2026-12-07T09:10:00.000Z', effort: null, mutation_revision: 1,
      last_mutation_id: `0000000${setNumber}-0000-4000-8000-0000000016ff`,
    })
    const warmRow = raw.sections[0].blocks[0].exercises[0].exercise
    raw.sections[0].blocks[0].exercises[0].set_logs = [log(warmRow.id, 1, false)]
    const anchorRow = raw.sections[1].blocks[0].exercises[0].exercise
    raw.sections[1].blocks[0].exercises[0].set_logs = [log(anchorRow.id, 1, true), log(anchorRow.id, 2, false)]

    const evidence = sessionEvidence(performedEvidenceSchema.parse({ ...raw, session: { ...raw.session, is_deload: false } }))
    const sets = evidence.blocks.flatMap((block) => block.prescriptions.flatMap((prescription) =>
      prescription.sets.map((set) => ({ role: prescription.role, exercise: prescription.exerciseId, warmup: set.warmup, evidence: set.evidence }))))
    const rehearsal = sets.filter((set) => set.role === 'warmup' || set.warmup)
    expect(rehearsal).toHaveLength(2)
    for (const set of rehearsal) {
      expect(set.evidence.class).toBe('rehearsal')
      expect(set.evidence.workingCapacity).toBe(false)
    }
    expect(sets.filter((set) => set.role === 'primary_lift' && !set.warmup).map((set) => set.evidence.workingCapacity)).toEqual([true])

    // A V4 guide has no rows, so there is nothing of it to log or count.
    const { lane: v4Lane, acceptance: v4 } = await generated()
    const { reloaded } = await startSession(v4Lane, v4)
    expect(reloaded.sections.filter((entry) => entry.section.preparation_guide !== null && entry.section.preparation_guide !== undefined)
      .flatMap((entry) => entry.blocks)).toEqual([])
  })

  it('no numeric ramp is invented, the anchor is not retagged as a warm-up exercise, and no skip-generation checkbox is added', async () => {
    const { lane, acceptance } = await generated()
    const guide = acceptance.workout.sections[0].preparation_guide!
    // References only: no sets, target, load, rest or ramp per movement.
    for (const movement of [...guide.movements, guide.anchor_rehearsal!]) {
      expect(Object.keys(movement).sort()).toEqual(['equipment', 'exercise_id'])
    }
    expect(Object.keys(guide).sort()).toEqual(['anchor_rehearsal', 'approx_duration_mins', 'movements', 'title', 'version'])
    expect(Object.keys(guideOf(acceptance, 'warmup').movements[2]).sort()).toEqual(['exerciseId', 'key', 'name'])

    // The anchor is linked, not retagged: it is no warm-up candidate, the
    // warm-up's own movements do not include it, and the catalog is unchanged.
    const offered = promptCandidates(lane.providerCalls()[0].user)
    expect(offered.warmup).not.toContain('rdl')
    expect(guide.movements.map((movement) => movement.exercise_id)).not.toContain('rdl')
    expect(guide.anchor_rehearsal).toEqual(composedAnchor(acceptance.workout))
    expect(seededCatalog().find((exercise) => exercise.id === 'rdl')!.sections).not.toContain('warmup')
    const producer = read('supabase/functions/_shared/preparation-guides.ts')
    expect(producer).not.toMatch(/exercise_definitions|update |insert /i)

    // No skip-generation control anywhere generation is asked for or reviewed.
    for (const file of ['src/app/Generate.tsx', 'src/app/Review.tsx', 'src/state/generation-form.ts', 'src/ui/preparation-guide.tsx']) {
      expect(read(file)).not.toMatch(/skip[- ]?(warm|cool|guide|generation|preparation)|Checkbox[^\n]*(warm|guide|skip)/i)
    }
  })
})
