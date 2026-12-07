/**
 * Workout V4 TASK-017 (#781) — REQ-017: variable included sections navigate
 * and count truthfully (gallery clear-workout-v4 `dbaacf3`, UI-D05).
 *
 *   AC-V4-017-01  Review lists exactly the included sections, in the order
 *                 composed, with extra accessory work inside the one real
 *                 accessory section and Cooldown before Regenerate.
 *   AC-V4-017-02  the saved session's navigation counts and orders exactly the
 *                 accepted sections (normal 5, short 4, more accessories 5,
 *                 standalone core 6) with no empty or phantom section, and a
 *                 reload restores the order, the position and the progress —
 *                 including a guide the athlete had already moved past.
 *   AC-V4-017-03  navigation (Previous, a jump, Next from a guide) completes
 *                 nothing and writes nothing.
 *   AC-V4-017-04  multiple accessory groupings are blocks of the supported
 *                 accessory section; an accessory movement forced into core is
 *                 refused by the existing candidate check (the catalog's own
 *                 section tags, not retagged) and corrected; no new section type.
 *
 * Every composition is produced by the shipped `generate-workout` pipeline (the
 * offline generation test double, `composition-lane.ts`, with the V4 Accept)
 * and saved through the real sessions client into the transcribed
 * `persist_session` (`session-double.ts`). No model is called and nothing is
 * metered; the route proof is `e2e/v4/task-017-sections.spec.ts`.
 */
// @vitest-environment jsdom
import { createElement } from 'react'

import { cleanup, render, renderHook, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { routes } from '../app/router'
import { Constants } from '../data/database.types'
import { createSessionsClient } from '../data/sessions'
import { AppProviders, signedIn } from '../test/render'
import { createWorkoutDouble } from '../test/workout-double'
import {
  completion,
  createCompositionLane,
  LANE_USER_ID,
  type CompositionLane,
} from '../test/generation-reliability/composition-lane'
import { GUIDE_LANE, guideRequest } from '../test/v4-guide-fixtures'
import {
  FORCED_ACCESSORY,
  SECTION_CASES,
  SECTIONS_TITLE,
  type SectionCase,
} from '../test/v4-section-fixtures'
import { seededCatalog } from '../test/seed-catalog'
import { isPreparationSection } from './preparation-guide'
import { reviewBriefing } from './review'
import {
  GENERATION_V4_ACCEPT,
  sessionAcceptanceSchema,
  type SessionAcceptance,
  type SessionSnapshot,
} from './schemas'
import {
  readWorkoutShellState,
  restoredPassedSections,
  usePersistedSection,
  WORKOUT_SHELL_STORAGE_KEY,
  writeWorkoutShellState,
  type ShellStorage,
} from './workout-persistence'
import { sessionProgress, startingSectionIndex } from './workout-progress'

const HEAVY = 30_000
let clock = Date.parse('2026-12-07T09:00:00.000Z')

beforeEach(() => {
  localStorage.clear()
  clock = Date.parse('2026-12-07T09:00:00.000Z')
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

/** One case's composition, generated for the V4 reader. */
async function generated(entry: SectionCase) {
  const lane = createCompositionLane(GUIDE_LANE, entry.replies.map(completion))
  const answer = await lane.generate(guideRequest(entry.minutes), undefined, GENERATION_V4_ACCEPT)
  expect(answer.status).toBe(200)
  const acceptance = sessionAcceptanceSchema.parse(answer.body.acceptance) as SessionAcceptance
  return { lane, acceptance }
}

/** Start's two calls, as Review makes them; then the reload's read of the running session. */
async function started(lane: CompositionLane, acceptance: SessionAcceptance): Promise<SessionSnapshot> {
  const sessions = createSessionsClient({
    url: 'https://clear.test', anonKey: 'anon', accessToken: 'lane-access-token', fetch: lane.sessions.fetch,
  })
  const accepted = await sessions.accept(LANE_USER_ID, acceptance)
  if (!accepted.ok) throw new Error(`accept failed: ${accepted.error.code}`)
  const running = await sessions.start(accepted.value.session.id)
  if (!running.ok) throw new Error(`start failed: ${running.error.code}`)
  const reloaded = await sessions.snapshot(accepted.value.session.id)
  if (!reloaded.ok || reloaded.value === null) throw new Error('the reload read nothing')
  return reloaded.value
}

/** A stored section shows something: blocks, or a Warm-up/Cooldown guide. */
const hasContent = (entry: SessionSnapshot['sections'][number]) =>
  entry.blocks.length > 0 ||
  (isPreparationSection(entry.section.section_type) && entry.section.preparation_guide != null)

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-017-01 / -02: the included sections, counted and ordered
// ─────────────────────────────────────────────────────────────────────────────

describe('V4 TASK-017 the included sections are exactly what Review lists and /workout counts (AC-V4-017-01, -02)', () => {
  for (const entry of Object.values(SECTION_CASES)) {
    it(`${entry.variant}: ${entry.labels.length} sections — ${entry.labels.join(', ')} — composed, reviewed, saved and navigated in the same order, none empty`, { timeout: HEAVY }, async () => {
      const { lane, acceptance } = await generated(entry)
      expect(acceptance.workout.title).toBe(SECTIONS_TITLE)
      expect(acceptance.workout.sections.map((section) => section.section_type)).toEqual(entry.types)

      // Review: one view per included section, in the composed order.
      const briefing = reviewBriefing(acceptance)
      expect(briefing.sections.map((section) => section.title)).toEqual(entry.labels)
      expect(briefing.sections.map((section) => section.blocks.length)).toEqual(entry.blocks)

      // Saved, then read back as a reload reads it: the same sections, each
      // holding its blocks or its guide — nothing empty, nothing added.
      const snapshot = await started(lane, acceptance)
      expect(snapshot.sections.map((section) => section.section.section_type)).toEqual(entry.types)
      expect(snapshot.sections.map((section) => section.section.order_index)).toEqual(entry.types.map((_, index) => index))
      expect(snapshot.sections.map((section) => section.blocks.length)).toEqual(entry.blocks)
      expect(snapshot.sections.every(hasContent)).toBe(true)

      // The navigator's count, order and starting position.
      const progress = sessionProgress(snapshot)
      expect(progress.total).toBe(entry.labels.length)
      expect(progress.sections.map((section) => section.title)).toEqual(entry.labels)
      expect(progress.completed).toBe(0)
      expect(startingSectionIndex(progress)).toBe(0)
      // No phantom: nothing the session does not hold.
      for (const absent of ['Core', 'Conditioning'].filter((label) => !entry.labels.includes(label))) {
        expect(progress.sections.map((section) => section.title)).not.toContain(absent)
      }
      // One accessory section, however many groupings it holds.
      expect(progress.sections.filter((section) => section.sectionType === 'accessory')).toHaveLength(1)
    })
  }
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-017-04: groupings and legal memberships
// ─────────────────────────────────────────────────────────────────────────────

describe('V4 TASK-017 accessory groupings use the supported block/section model; memberships stay legal (AC-V4-017-04)', () => {
  it('an accessory movement forced into core is refused by the existing candidate check and corrected; the extra grouping stays in the accessory section', { timeout: HEAVY }, async () => {
    const { lane, acceptance } = await generated(SECTION_CASES.core)

    // The first reply was refused once by GEN-02c check 1 (the section's
    // candidate set, read from the catalog's own tags) and corrected.
    const calls = lane.providerCalls()
    expect(calls).toHaveLength(2)
    expect(calls[1].user).toContain(`'${FORCED_ACCESSORY}' is not in the core candidate set`)
    expect(lane.providerOverruns()).toBe(0)

    const sections = acceptance.workout.sections
    const ids = (type: string) =>
      sections.filter((section) => section.section_type === type)
        .flatMap((section) => section.blocks.map((block) => block.exercises.map((exercise) => exercise.exercise_id)))
    // Core holds core work only; the accessory section holds both groupings.
    expect(ids('core')).toEqual([['dead-bugs']])
    expect(ids('accessory')).toEqual([['three-point-row', 'db-incline-press'], ['goblet-reverse-lunges', 'arnold-press']])
    expect(sections.flatMap((section) => section.blocks).flatMap((block) => block.exercises).map((exercise) => exercise.exercise_id))
      .not.toContain(FORCED_ACCESSORY)

    // The refusal came from the catalog as committed: the movement is listed
    // for the accessory section only, and nothing was retagged to fit.
    const catalog = new Map(seededCatalog().map((exercise) => [exercise.id, exercise.sections]))
    expect(catalog.get(FORCED_ACCESSORY)).toEqual(['accessory'])
    expect(catalog.get('dead-bugs')).toContain('core')
    for (const id of ['three-point-row', 'db-incline-press', 'goblet-reverse-lunges', 'arnold-press']) {
      expect(catalog.get(id), id).toContain('accessory')
      expect(catalog.get(id), id).not.toContain('core')
    }

    // No new section type: the ten the schema always had.
    expect(Constants.public.Enums.section_type).toEqual([
      'warmup', 'mobility', 'primary_lift', 'accessory', 'skill_power', 'carries', 'core',
      'stability_balance', 'conditioning', 'cooldown',
    ])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// The shell record: a guide moved past survives a reload
// ─────────────────────────────────────────────────────────────────────────────

function fakeStorage(initial: string | null = null): ShellStorage & { raw(): string | null } {
  let value = initial
  return {
    getItem: (key) => (key === WORKOUT_SHELL_STORAGE_KEY ? value : null),
    setItem: (key, next) => {
      if (key === WORKOUT_SHELL_STORAGE_KEY) value = next
    },
    removeItem: (key) => {
      if (key === WORKOUT_SHELL_STORAGE_KEY) value = null
    },
    raw: () => value,
  }
}

describe('V4 TASK-017 the shell record keeps the guides moved past, for the same session only (AC-V4-017-02)', () => {
  const SESSION = 'b0000001-0000-4000-8000-000000000000'
  const OTHER = 'b0000002-0000-4000-8000-000000000000'
  const at = () => Date.parse('2026-12-07T09:10:00.000Z')

  it('writes the passed guide ids beside the open section, and reads them back only for that session', () => {
    const storage = fakeStorage()
    const { result, rerender } = renderHook(({ passed }) => usePersistedSection(SESSION, 1, storage, at, passed), {
      initialProps: { passed: new Set<string>() as ReadonlySet<string> },
    })
    // Nothing passed: the record is the open section and nothing else.
    expect(Object.keys(JSON.parse(storage.raw() ?? '{}') as object).sort()).toEqual(['sectionIndex', 'sessionId', 'updatedAt'])

    rerender({ passed: new Set(['guide-warmup']) })
    expect(readWorkoutShellState(storage)).toEqual({
      sessionId: SESSION, sectionIndex: 1, updatedAt: '2026-12-07T09:10:00.000Z', passedSectionIds: ['guide-warmup'],
    })
    expect([...restoredPassedSections(storage, SESSION)]).toEqual(['guide-warmup'])
    expect([...restoredPassedSections(storage, OTHER)]).toEqual([])
    expect(result.current.index).toBe(1)
  })

  it('ignores a malformed passed list rather than trusting it', () => {
    const malformed = JSON.stringify({ sessionId: SESSION, sectionIndex: 0, updatedAt: 'x', passedSectionIds: ['', 3] })
    expect(readWorkoutShellState(fakeStorage(malformed))).toBeNull()
    expect([...restoredPassedSections(fakeStorage(malformed), SESSION)]).toEqual([])
    expect([...restoredPassedSections(null, SESSION)]).toEqual([])
    const storage = fakeStorage()
    writeWorkoutShellState(storage, { sessionId: SESSION, sectionIndex: 2, updatedAt: 'x' })
    expect([...restoredPassedSections(storage, SESSION)]).toEqual([])
  })

  it('a passed id completes only a guide: a section with blocks still reads from its rows', { timeout: HEAVY }, async () => {
    const { lane, acceptance } = await generated(SECTION_CASES.normal)
    const snapshot = await started(lane, acceptance)
    const ids = snapshot.sections.map((entry) => entry.section.id)
    const progress = sessionProgress(snapshot, new Set(), new Set([ids[0], ids[1]]))
    expect(progress.sections.map((section) => section.status)).toEqual([
      'complete', 'not_started', 'not_started', 'not_started', 'not_started',
    ])
    expect(progress.completed).toBe(1)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// The route: navigation writes nothing; a reload restores position and progress
// ─────────────────────────────────────────────────────────────────────────────

async function openWorkout(snapshot: SessionSnapshot, double = createWorkoutDouble({ session: snapshot })) {
  const router = createMemoryRouter(routes, { initialEntries: ['/', '/workout'], initialIndex: 1 })
  render(createElement(AppProviders, { ...signedIn({ workout: double.clients }), children: createElement(RouterProvider, { router }) }))
  await screen.findByRole('navigation', { name: 'Workout sections' })
  return { double, user: userEvent.setup({ advanceTimers: (ms) => void (clock += ms) }) }
}

/** The navigator's reading: the bar's name and value, and each jump chip's name. */
function navigatorReading() {
  const navigation = screen.getByRole('navigation', { name: 'Workout sections' })
  const bar = within(navigation).getByRole('progressbar')
  const chips = [...document.querySelectorAll('[data-section-navigation] ol[aria-label="Sections"] button')]
    .map((chip) => chip.getAttribute('aria-label'))
  return {
    bar: `${bar.getAttribute('aria-label')} · ${bar.getAttribute('aria-valuenow')}/${bar.getAttribute('aria-valuemax')}`,
    chips,
  }
}

describe('V4 TASK-017 /workout navigation writes nothing and a reload restores the accepted order, position and progress (AC-V4-017-02, -03)', () => {
  it('moving past the Warm-up, jumping and going back write nothing; a reload reopens on the same section with the guide still passed', { timeout: HEAVY }, async () => {
    const { lane, acceptance } = await generated(SECTION_CASES.core)
    const snapshot = await started(lane, acceptance)
    const running: SessionSnapshot = {
      ...snapshot,
      session: { ...snapshot.session, started_at: new Date(clock - 60_000).toISOString() },
    }
    const { double, user } = await openWorkout(running)

    expect(navigatorReading()).toEqual({
      bar: 'Section 1 of 6 · 0/6',
      chips: ['Warm-up, not started', 'Primary lift, not started', 'Accessory, not started',
        'Conditioning, not started', 'Core, not started', 'Cooldown, not started'],
    })
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()

    // Next from the guide: the guide reads passed, nothing is written.
    await user.click(screen.getByRole('button', { name: 'Next section' }))
    await screen.findByRole('heading', { name: 'Primary lift' })
    expect(navigatorReading().bar).toBe('Section 2 of 6 · 1/6')

    // A jump past the Primary lift and Accessory, then Previous: nothing completes.
    await user.click(screen.getByRole('button', { name: 'All sections' }))
    await user.click(screen.getByRole('button', { name: 'Conditioning, not started' }))
    expect(navigatorReading().bar).toBe('Section 4 of 6 · 1/6')
    await user.click(screen.getByRole('button', { name: 'Previous' }))
    expect(navigatorReading().bar).toBe('Section 3 of 6 · 1/6')
    // The one Accessory section draws both groupings, and nothing of another section.
    const main = screen.getByRole('main').textContent ?? ''
    for (const name of ['three point row', 'db incline press', 'goblet reverse lunges', 'arnold press']) {
      expect(main.toLowerCase()).toContain(name)
    }
    expect(main.toLowerCase()).not.toMatch(/dead bugs|farmers carry|rdl/)
    expect(double.recorded()).toEqual([])
    expect(double.loggedSets()).toEqual([])
    const before = navigatorReading()
    expect(before.chips).toEqual(['Warm-up, complete', 'Primary lift, not started', 'Accessory, not started',
      'Conditioning, not started', 'Core, not started', 'Cooldown, not started'])

    // Reload: the same session, read again, on a fresh shell.
    cleanup()
    await openWorkout(running, double)
    expect(navigatorReading()).toEqual(before)
    expect(double.recorded()).toEqual([])
    expect(double.loggedSets()).toEqual([])
    expect(JSON.parse(localStorage.getItem(WORKOUT_SHELL_STORAGE_KEY) ?? 'null')).toMatchObject({
      sessionId: running.session.id, sectionIndex: 2, passedSectionIds: [running.sections[0].section.id],
    })
  })
})
