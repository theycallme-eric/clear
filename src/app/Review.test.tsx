/**
 * REV-01 acceptance: *all generated content renders, and Start begins a
 * session.*
 *
 * Every test mounts the screen inside a two-route harness over the real
 * `SessionsClient` seam, so "Start hands off to SES-01" is asserted as the two
 * calls it actually is — `accept` then `start` — followed by arriving at
 * `/workout`. A test that only checked a callback fired would pass for a screen
 * that navigated into a workout no row exists for.
 *
 * The content half is asserted against one schema-valid sample carrying every
 * structure type and every rep scheme (`makeStructureSpectrumWorkout`). It is
 * the criterion's own wording: a screen is shown one workout, and a briefing
 * that rendered two structures identically would pass six single-block tests.
 */
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Route, Routes } from 'react-router-dom'

import type { AnchorsClient } from '../data/anchors'
import type { TrainingContextsClient } from '../data/training-contexts'
import { createCandidatesClient, type Candidate, type CandidatesClient, type SectionCandidates } from '../data/candidates'
import type { UserConstraintRow } from '../data/constraints'
import type { GenerationInput } from '../data/generation'
import { regenerationInput } from '../state/review-handoff'
import { Constants } from '../data/database.types'
import type { SessionsClient } from '../data/sessions'
import { createError, ErrorCode, err, ok, type Result } from '../state/errors'
import { OVERRIDE_SCOPE_NOTE } from '../state/load-suggestions'
import type {
  MovementContextPayload,
  SessionAcceptance,
  SessionSnapshot,
  TrainingContextRow,
} from '../state/schemas'
import { QueryClient } from '../state/query'
import { activeSessionQueryKey } from '../state/workout-queries'
import { makeSessionAcceptance, makeStructureSpectrumWorkout } from '../test/factories'
import { suggestionAcceptance } from '../test/load-suggestion-fixtures'
import { rowPayload, targetContextRow } from '../test/v4-target-fixtures'
import { ADVISORY_POLICY_VERSION } from '../state/v4-prepared-versions'
import {
  APPLY_OVERRIDE_LABEL,
  SUGGESTIONS_ERROR_TITLE,
  SUGGESTIONS_LOADING_LABEL,
} from '../ui/load-suggestion'
import { createWarmQueryClient, renderWithProviders, signedIn } from '../test/render'
import { createCandidatesDouble, type DoubleProfile } from '../test/candidates-double'
import { onboardedProfile } from '../test/user-data-double'
import { profileQueryKey } from '../state/user-queries'
import { createWorkoutDouble, snapshotFixture } from '../test/workout-double'
import {
  EQUIPMENT_LABEL,
  FACTS_LABEL,
  OVERVIEW_LABEL,
  REGENERATE_LABEL,
  Review,
  START_LABEL,
  TEMPO_DETAIL_LABEL,
} from './Review'

const LOCATION_ID = 'd0000001-0000-4000-8000-000000000000'

const ACCEPTANCE = makeSessionAcceptance({
  session_focus: 'lower_body',
  goal_preset: 'strength',
  requested_intensity: 9,
  effective_intensity: 7,
  requested_duration_mins: 60,
  effective_duration_target_mins: 45,
  computed_duration_mins: 52,
  adjustment_reason: null,
  workout: makeStructureSpectrumWorkout({ estimated_duration_mins: 71 }),
})

/**
 * A3 TASK-109 (TASK-022; C49, R01, R13): the Warm-up and Cooldown are drawn as
 * Round 7's concise guide, which states no prescription. The old build's own
 * accommodation, carried here: the shape cases read the same spectrum with
 * those two sections composed as Mobility and Core, which Review draws as work.
 */
const SPECTRUM_AS_WORK = makeSessionAcceptance({
  ...ACCEPTANCE,
  workout: {
    ...ACCEPTANCE.workout,
    sections: ACCEPTANCE.workout.sections.map((section) =>
      section.section_type === 'warmup'
        ? { ...section, section_type: 'mobility' as const }
        : section.section_type === 'cooldown'
          ? { ...section, section_type: 'core' as const }
          : section,
    ),
  },
})

/** The sections Review draws as Round 7's concise guide rather than as blocks (A3 TASK-109). */
const isPreparation = (type: string) => type === 'warmup' || type === 'cooldown'

/** The persisted session `accept` answers with; `start` moves it to active. */
const PERSISTED = snapshotFixture({ state: 'prescribed' })

interface Recorder {
  readonly accepted: { userId: string; acceptance: SessionAcceptance }[]
  readonly started: string[]
}

interface HarnessOptions {
  /** Refuse the write, so the session is never created. */
  acceptFails?: boolean
  /** Write the session, then refuse the transition. */
  startFails?: boolean
  /** Hold `accept` open, so the in-flight state can be observed. */
  holdAccept?: boolean
  /** V4 TASK-014: the athlete's stored prepared movement records. */
  contextRows?: readonly TrainingContextRow[]
  /** Overrides for that read, for the reads that fail or hang. */
  trainingContexts?: Partial<TrainingContextsClient>
  /** The anchors client, to show Review asks it for nothing. */
  anchors?: Partial<AnchorsClient>
  /** Lets a handoff assertion inspect the same cache the screen publishes. */
  queryClient?: QueryClient
  /** U37: the swap's candidate read, and what it answers. */
  candidates?: Partial<CandidatesClient>
  candidateSets?: readonly SectionCandidates[]
}

function sessionsDouble(
  recorder: Recorder,
  options: HarnessOptions,
): Partial<SessionsClient> {
  return {
    async accept(userId, acceptance) {
      recorder.accepted.push({ userId, acceptance })
      if (options.holdAccept === true) {
        await new Promise<void>(() => {
          // Never settles: the CTA stays pending for as long as the test looks.
        })
      }
      return options.acceptFails === true
        ? err(createError(ErrorCode.PERSISTENCE_WRITE_FAILED))
        : (ok(PERSISTED) as Result<SessionSnapshot>)
    },
    async start(sessionId) {
      recorder.started.push(sessionId)
      return options.startFails === true
        ? err(createError(ErrorCode.VALIDATION_CONSTRAINT))
        : ok({ session: PERSISTED.session, state: 'active' as const })
    },
  }
}

const WORKOUT_MARKER = 'the workout shell'

function renderReview(
  options: HarnessOptions & {
    acceptance?: SessionAcceptance
    onRegenerate?: () => void
  } = {},
) {
  const recorder: Recorder = { accepted: [], started: [] }
  const workout = createWorkoutDouble({
    session: null,
    sessions: sessionsDouble(recorder, options),
    contextRows: options.contextRows,
    trainingContexts: options.trainingContexts,
    anchors: options.anchors,
    candidates: options.candidates,
    candidateSets: options.candidateSets,
  })

  const view = renderWithProviders(
    <Routes>
      <Route
        path="/review"
        element={
          <Review
            acceptance={options.acceptance ?? ACCEPTANCE}
            onRegenerate={options.onRegenerate ?? (() => undefined)}
          />
        }
      />
      <Route path="/workout" element={<p>{WORKOUT_MARKER}</p>} />
    </Routes>,
    {
      route: '/review',
      ...signedIn({ workout: workout.clients }),
      queryClient: options.queryClient,
    },
  )

  return { ...view, recorder }
}

/** The briefing, as one string — for the numbers that must never appear in it. */
function briefingText(): string {
  return screen.getByRole('main').textContent ?? ''
}

/**
 * A3 TASK-119: the old build's block-card readers (TASK-002, TASK-003) on
 * Round 7. A block's card is the Round 7 `.clr-card` in a `[data-review-section]`
 * whose movement group opens with the shared static header (the build marked
 * it `[data-workout-card="review"]`); the line stating the block's size is
 * Round 7's `.clr-timed-meta`, directly under the header (the build's
 * `[data-structure-meta]`; decision 6 of 2026-11-13: the size outside the badge).
 */
function reviewBlockCards(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-review-section] .clr-card')]
    .filter((card) => card.querySelector(':scope > .clr-card__body > .clr-movement-group > [data-movement-group-header]') !== null)
}
const headerOf = (card: Element) => card.querySelector<HTMLElement>('[data-movement-group-header]')!

describe('all generated content renders', () => {
  it('heads the screen with the workout’s own title', async () => {
    renderReview()

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Full spectrum' }),
    ).toBeInTheDocument()
  })

  it('heads the facts inside one overview card, as one compact row rather than frames', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const card = screen
      .getByRole('heading', { level: 2, name: OVERVIEW_LABEL })
      .closest<HTMLElement>('.clr-card')!
    expect(card.querySelectorAll('.clr-card__bar')).toHaveLength(1)

    // The description list is the card's content (REQ-008: the compact
    // workout-facts row); each fact keeps its term and none of them draws a
    // second frame inside the card.
    const facts = card.querySelector<HTMLElement>('dl')!
    expect(facts).toHaveAttribute('aria-label', FACTS_LABEL)
    expect(facts).toHaveClass('clr-summary-facts')
    const strength = within(facts).getByText('Strength', { selector: 'dd' })
    expect(strength.closest('.clr-summary-fact')).not.toBeNull()
    expect(facts.querySelectorAll('.clr-summary-fact')).toHaveLength(5)
    expect(facts.querySelector('.clr-chamfer, .clr-metric-frame')).toBeNull()
  })

  it('keeps ordered sections and gives each shared block one card, with no nested cards', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })
    // A3 TASK-109 (TASK-022): the Warm-up and Cooldown are each one concise
    // guide card, in their own places; every other section keeps a card per block.
    const sections = document.querySelectorAll('[data-review-section], [data-preparation-guide]')
    expect(sections).toHaveLength(ACCEPTANCE.workout.sections.length)
    sections.forEach((section, index) => {
      const composed = ACCEPTANCE.workout.sections[index]
      expect(section.hasAttribute('data-preparation-guide')).toBe(isPreparation(composed.section_type))
      expect(section.querySelectorAll('.clr-card')).toHaveLength(isPreparation(composed.section_type) ? 1 : composed.blocks.length)
    })
    expect(document.querySelectorAll('.clr-card .clr-card')).toHaveLength(0)
  })

  // TASK-002 (AC-C07-01, R30, R37) supersedes one disclosure card per
  // section: each block is its own card, as the live workout draws it, under
  // the shared static header that names the section. (A3 TASK-119: on Round 7.)
  it('gives every block its own card under its section’s static header, and nests no card anywhere', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const cards = [...screen.getByRole('main').querySelectorAll<HTMLElement>('.clr-card')]
    // TASK-022: the Warm-up and Cooldown are each one concise guide card.
    const worked = ACCEPTANCE.workout.sections.filter((section) => !isPreparation(section.section_type))
    const guides = ACCEPTANCE.workout.sections.length - worked.length
    const blocks = worked.flatMap((section) => section.blocks)
    const blockCards = reviewBlockCards()

    // One overview card, one card per block and one per guide, each with its single bar.
    expect(blockCards).toHaveLength(blocks.length)
    expect(document.querySelectorAll('[data-preparation-guide] .clr-card')).toHaveLength(guides)
    expect(cards).toHaveLength(blocks.length + guides + 1)
    for (const card of blockCards) {
      expect(card.querySelectorAll('.clr-card__bar')).toHaveLength(1)
      // The header row is inside the card: the shared static header, not a trigger.
      const header = card.querySelector('[data-movement-group-header]')!
      expect(header).not.toBeNull()
      expect(header.querySelector('button, [aria-expanded]')).toBeNull()
      // The only disclosure a block's card may hold is the optional tempo detail.
      for (const trigger of card.querySelectorAll<HTMLElement>('.clr-collapsible__trigger')) {
        expect(trigger).toHaveAccessibleName(TEMPO_DETAIL_LABEL)
      }
    }
    expect(document.querySelectorAll('.clr-card .clr-card')).toHaveLength(0)
    // Nothing but the title is left on the atmosphere — and, after the last
    // section, the Regenerate action that closes the content (REQ-006).
    const stack = cards[0].closest('.clr-stack')!
    const children = [...stack.children]
    const closing = children.pop()!
    expect(closing).toHaveClass('clr-actions')
    expect(within(closing as HTMLElement).getByRole('button', { name: REGENERATE_LABEL })).toBeInTheDocument()
    expect(children.every((child) => child.querySelector('.clr-card') !== null)).toBe(
      true,
    )
  })

  it('pins Start at the measured edge and closes the content with Regenerate', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const footer = screen.getByRole('contentinfo')
    expect(footer.closest('.clr-scroll-region__foot')).toBeInTheDocument()
    expect(footer.closest('.clr-card')).toBeNull()

    const start = within(footer).getByRole('button', { name: START_LABEL })
    expect(start).toHaveClass('clr-btn--primary')
    // REQ-006: the footer holds Start alone; Regenerate is read after the
    // workout, at the end of the scrolling content.
    expect(within(footer).getAllByRole('button')).toEqual([start])
    const regenerate = within(screen.getByRole('region', { name: 'Review content' })).getByRole(
      'button',
      { name: REGENERATE_LABEL },
    )
    // Secondary is the framed button with no variant modifier.
    expect(regenerate).toHaveClass('clr-btn', 'clr-chamfer')
    expect(regenerate).not.toHaveClass('clr-btn--primary')
    expect(regenerate).not.toHaveClass('clr-btn--quiet')
    // Discarding is confirmed and irreversible, so it is never a text action.
    expect(regenerate).not.toHaveClass('clr-text-action')
    expect(regenerate.closest('.clr-card')).toBeNull()
  })

  it('uses static shared headers in section order, with all content visible', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })
    // A3 TASK-109 (TASK-022): the Warm-up and Cooldown are headed by their concise guide's card.
    const titles = [...document.querySelectorAll('[data-review-section], [data-preparation-guide]')].map(section => within(section as HTMLElement).getAllByRole('heading')[0].textContent)
    expect(titles).toEqual(['Warm-up', 'Primary lift', 'Accessory', 'Conditioning', 'Cooldown'])
    expect(screen.queryByRole('button', { name: /Warm-up/ })).not.toBeInTheDocument()
  })

  // TASK-002 (AC-R002-02): each section is named by a static semantic
  // heading in its first card's header, not by an expanded toggle. A3 TASK-119:
  // Round 7 repeats the section's heading on each of its block cards (decision
  // 2 of 2026-11-13), so the sections are read as the headings' runs, in order.
  it('renders every section, in the order it will be performed, under its type’s label', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const headings = screen
      .getAllByRole('heading', { level: 2 })
      // TASK-022: the Warm-up and Cooldown are headed by their concise guide's card.
      .filter((heading) => heading.closest('[data-review-section], [data-preparation-guide]') !== null)
      .map((heading) => heading.textContent ?? '')
    expect(headings.filter((title, index) => title !== headings[index - 1])).toEqual(['Warm-up', 'Primary lift', 'Accessory', 'Conditioning', 'Cooldown'])
    // One heading per block card and one per guide card.
    expect(headings).toHaveLength(reviewBlockCards().length + document.querySelectorAll('[data-preparation-guide] .clr-card').length)
    expect(screen.queryAllByRole('button', { expanded: true })).toEqual([])
  })

  it('never shows or follows a generated section title (REQ-011)', async () => {
    const custom = makeSessionAcceptance({
      ...ACCEPTANCE,
      workout: {
        ...ACCEPTANCE.workout,
        sections: ACCEPTANCE.workout.sections.map((section) => ({
          ...section,
          section_title: 'Leg Day Destroyer',
        })),
      },
    })
    const first = renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })
    const original = briefingText()
    first.unmount()

    const user = userEvent.setup()
    const { recorder } = renderReview({ acceptance: custom })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    expect(briefingText()).toBe(original)
    expect(briefingText()).not.toContain('Leg Day Destroyer')
    // Start still goes where it always goes, and persists the payload as given.
    await user.click(screen.getByRole('button', { name: START_LABEL }))
    expect(await screen.findByText(WORKOUT_MARKER)).toBeInTheDocument()
    expect(recorder.accepted[0].acceptance.workout.sections[0].section_title).toBe(
      'Leg Day Destroyer',
    )
  })

  it('frames each superset and circuit as one numbered group, in prescribed order', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const superset = screen.getByRole('list', { name: 'superset, 4 rounds' })
    const members = within(superset).getAllByRole('listitem')
    expect(members.map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^01 bench press/),
      expect.stringMatching(/^02 bent over row/),
    ])
    expect(screen.getByRole('list', { name: 'circuit, 3 rounds' })).toBeInTheDocument()
    for (const timed of ['emom', 'amrap', 'for time']) {
      expect(screen.getAllByRole('list', { name: timed }).length).toBeGreaterThan(0)
    }
  })

  it('states the round count in the badge, the one-round sequence, and the shared rest after it', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const group = screen.getByRole('list', { name: 'superset, 4 rounds' }).parentElement!
    const card = group.closest('.clr-card')!
    const badge = card.querySelector('[data-movement-group-header] .clr-movement-group-header__badge')!
    const sequence = group.firstElementChild!
    // Decision 6: the badge names the format only; the round count is the line under the header.
    expect(badge).toHaveTextContent(/^SUPERSET$/)
    expect(card.querySelector('.clr-timed-meta')).toHaveTextContent(/^4 ROUNDS$/)
    expect(sequence).toHaveTextContent('One round: 01 → 02')
    expect(group.lastElementChild).toHaveTextContent('Rest 90s between rounds')
    expect(group.textContent?.match(/between rounds/g)).toHaveLength(1)
  })

  it('states the round count beside the badge, the one-round sequence, and the shared rest after it', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const group = screen.getByRole('list', { name: 'superset, 4 rounds' }).parentElement!
    // TASK-002 (AC-C07-01): the badge is in the card's shared static header.
    const header = headerOf(group.closest('.clr-card')!)
    const [sequence] = [...group.children]
    // TASK-003 (AC-C08-01, AC-R003-01): the badge names the format alone; the
    // round count is read on the header's line below it, not inside it.
    expect(header.querySelector('.clr-movement-group-header__badge')).toHaveTextContent(/^SUPERSET$/)
    expect(header.nextElementSibling).toHaveClass('clr-timed-meta')
    expect(header.nextElementSibling).toHaveTextContent(/^4 ROUNDS$/)
    expect(header).not.toHaveTextContent(/ROUNDS/)
    expect(sequence).toHaveTextContent('One round: 01 → 02')
    expect(group.lastElementChild).toHaveTextContent('Rest 90s between rounds')
    expect(group.textContent?.match(/between rounds/g)).toHaveLength(1)
  })

  it('drops the STANDARD badge that says nothing, and keeps one that names a scheme', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const text = briefingText()
    expect(text).not.toMatch(/STANDARD(?! · )/)
    // Decision 6: the standard block that names a scheme keeps its badge, which
    // names the format only; the scheme is stated on the line under it.
    const ladder = [...document.querySelectorAll<HTMLElement>('[data-review-section] .clr-card')]
      .find((card) => within(card).queryByText('pull up') !== null)!
    expect(
      ladder.querySelector('[data-movement-group-header] .clr-movement-group-header__badge'),
    ).toHaveTextContent(/^LADDER$/)
    expect(ladder.querySelector('.clr-timed-meta')).toHaveTextContent(/^LADDER UP$/)
    // TASK-003 (AC-C08-01), A3 TASK-119: the one badged standard block (a
    // card whose rows are no list) is the block whose scheme the user needs
    // told; Round 7 badges it by its format, LADDER (decision 6), and reads
    // the scheme beside it, not inside it.
    const headers = reviewBlockCards()
      .filter((card) => card.querySelector('ol') === null)
      .map(headerOf)
    const standard = headers.filter((header) => header.querySelector('.clr-movement-group-header__badge') !== null)
    expect(standard).toHaveLength(1)
    expect(standard[0]).toBe(headerOf(ladder))
    expect(standard[0].nextElementSibling).toHaveTextContent(/^LADDER UP$/)
  })

  it('renders every structure type the database admits', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const text = briefingText()
    // Decision 6: badges name the format only, so the ladder-format STANDARD
    // and FOR TIME blocks are badged LADDER.
    for (const label of ['SUPERSET', 'CIRCUIT', 'EMOM', 'AMRAP', 'LADDER']) {
      expect(text).toContain(label)
    }
    // FOR TIME still reaches the screen, as its group's accessible name.
    expect(screen.getAllByRole('list', { name: 'for time' }).length).toBeGreaterThan(0)
    // TASK-003 (AC-C08-01): a For Time block raced as a ladder is named by its
    // shape, LADDER, as the ladder renderer performs it; the cap is beside it.
    expect(text).toContain('15 MIN CAP')
    // Every structure in the enum reached the screen under some label.
    expect(Constants.public.Enums.structure_type).toHaveLength(6)
  })

  it('renders every rep scheme that carries information', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const text = briefingText()
    for (const label of [
      'PYRAMID',
      'LADDER UP',
      'LADDER DOWN',
      'N+1',
      'INVERSE',
      'LADDER · FIXED INTERVAL',
    ]) {
      expect(text).toContain(label)
    }
  })

  it('states each structure’s own number — its clock, its cap, its rounds', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const text = briefingText()
    expect(text).toContain('3 ROUNDS')
    expect(text).toContain('10 MIN')
    expect(text).toContain('8 MIN')
    expect(text).toContain('15 MIN CAP')
  })

  it('renders every movement, with its structured prescription', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const text = briefingText()
    for (const movement of [
      'air squat',
      'back squat',
      'bench press',
      'bent over row',
      'goblet squat',
      'pull up',
      'kb swing',
      'burpee',
      'wall ball',
      'row erg',
      'couch stretch',
    ]) {
      expect(text).toContain(movement)
    }
  })

  it('renders each target kind as its own shape', async () => {
    // A3 TASK-109 (TASK-022): read from sections Review draws as work.
    renderReview({ acceptance: SPECTRUM_AS_WORK })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const text = briefingText()
    // A range with an en dash, a sequence as rungs, a fixed count as a product.
    expect(text).toContain('3 × 8–12 reps')
    expect(text).toContain('5 rungs · 15-12-9-6-3 reps')
    expect(text).toContain('5 × 5 reps')
  })

  it('renders time and distance as themselves rather than as reps', async () => {
    // A3 TASK-109 (TASK-022): read from sections Review draws as work.
    renderReview({ acceptance: SPECTRUM_AS_WORK })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const text = briefingText()
    expect(text).toContain('2 × 45 sec each side')
    expect(text).toContain('4 × 400 m')
  })

  it('renders the load guidance and the rest', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const text = briefingText()
    expect(text).toContain('75% 1RM')
    expect(text).toContain('2 RIR')
    expect(text).toContain('Bodyweight')
    expect(text).toContain('Match last session')
    expect(text).toContain('Rest 180s')
    expect(text).toContain('90s between rounds')
  })

  it('moves tempo off the rows into an optional, collapsed detail that keeps it', async () => {
    const user = userEvent.setup()
    // A3 TASK-109 (TASK-022): read from sections Review draws as work.
    renderReview({ acceptance: SPECTRUM_AS_WORK })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    expect(briefingText()).not.toContain('Tempo 3-1-1-0')
    const trigger = screen.getByRole('button', { name: TEMPO_DETAIL_LABEL })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    const detail = screen.getByRole('region', { name: TEMPO_DETAIL_LABEL })
    expect(detail.closest('.clr-card')).toHaveTextContent(/^.*Primary lift/)
    expect(within(detail).getByRole('listitem')).toHaveTextContent('back squat3-1-1-0')

    await user.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    // A timed prescription is the work, so it stays on its own row.
    expect(briefingText()).toContain('2 × 45 sec each side')
  })

  it('preserves execution notes in standard, timed and grouped blocks', async () => {
    const SPECTRUM = ACCEPTANCE.workout
    const noted = makeSessionAcceptance({
      ...ACCEPTANCE,
      workout: {
        ...SPECTRUM,
        sections: SPECTRUM.sections.map((section) => ({
          ...section,
          blocks: section.blocks.map((block) =>
            block.structure_type === 'emom'
              ? { ...block, block_notes: 'Hips through on every rep.' }
              : block.structure_type === 'standard' && block.rep_scheme === 'ladder_up'
                ? { ...block, block_notes: 'Strict, no kip.' }
                : block,
          ),
        })),
      },
    })
    renderReview({ acceptance: noted })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const text = briefingText()
    expect(text).toContain('Hips through on every rep.')
    expect(text).toContain('Strict, no kip.')
    expect(text).toContain('Build then come back down.')
  })

  it('keeps Review sections visible without a collapse control (R37)', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })
    expect(screen.getByRole('heading', { name: 'Warm-up' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /Warm-up/ })).not.toBeInTheDocument()
    expect(briefingText()).toContain('air squat')
  })

  // TASK-002 (AC-R002-02, R37) supersedes the collapsible section: there is
  // nothing to close, and pressing the header changes nothing.
  it('keeps every section open, with no toggle, chevron or hit area on its header', async () => {
    const user = userEvent.setup()
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    expect(screen.queryByRole('button', { name: /Warm-up/ })).toBeNull()
    const heading = screen.getByRole('heading', { level: 2, name: 'Warm-up' })
    await user.click(heading)
    expect(briefingText()).toContain('air squat')
    // No block's content sits inside a disclosure; only the tempo detail does.
    // (A3 TASK-119: Round 7's block is its card's movement group.)
    const blocks = reviewBlockCards().map((card) => card.querySelector(':scope > .clr-card__body > .clr-movement-group')!)
    expect(blocks.length).toBeGreaterThan(0)
    for (const block of blocks) {
      expect(block.closest('.clr-collapsible__region')).toBeNull()
    }
  })

})

describe('no generated overview or section introduction (REQ-010)', () => {
  // The spectrum sample is a legacy-shaped workout: it still carries an
  // overview and a section note, as sessions composed before prompt 5.2.0 do.
  const LEGACY_OVERVIEW = 'Every structure this app can prescribe, in one session.'
  const LEGACY_SECTION_NOTE = 'Move before you load.'
  const SPECTRUM = ACCEPTANCE.workout
  const NULL_PROSE = makeSessionAcceptance({
    ...ACCEPTANCE,
    workout: {
      ...SPECTRUM,
      overview: null,
      sections: SPECTRUM.sections.map((section) => ({ ...section, section_notes: null })),
    },
  })

  it('shows neither for a legacy workout that still carries both strings', async () => {
    expect(SPECTRUM.overview).toBe(LEGACY_OVERVIEW)
    expect(SPECTRUM.sections[0].section_notes).toBe(LEGACY_SECTION_NOTE)
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const text = briefingText()
    expect(text).not.toContain(LEGACY_OVERVIEW)
    expect(text).not.toContain(LEGACY_SECTION_NOTE)
  })

  it('keeps every label and all structured work, timers and prescriptions', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    for (const [title, type] of [['Warm-up', 'warmup'], ['Primary lift', 'primary_lift']] as const) {
      expect(screen.getAllByRole('heading', { name: title }).length).toBeGreaterThan(0)
      // TASK-002 (AC-R002-02): the label is a static section heading. A3 TASK-119:
      // Round 7 heads each of a section's block cards with it (decision 2 of
      // 2026-11-13), and a guide once, so it is read once per card.
      const section = ACCEPTANCE.workout.sections.find((candidate) => candidate.section_type === type)!
      expect(screen.getAllByRole('heading', { level: 2, name: title })).toHaveLength(isPreparation(type) ? 1 : section.blocks.length)
    }
    const text = briefingText()
    expect(text).toContain('air squat')
    expect(text).toContain('75% 1RM')
    expect(text).toContain('Rest 180s')
    expect(text).toContain('90s between rounds')
    expect(text).toContain('One round: 01 → 02')
    expect(text).toContain('Build then come back down.')
  })

  it('renders a null-prose workout exactly as the legacy one, with nothing in their place', async () => {
    const legacy = renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })
    const legacyText = briefingText()
    legacy.unmount()

    renderReview({ acceptance: NULL_PROSE })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    // Identical text is the proof that no replacement narrative stands in for
    // the prose: it had no surface, so its absence changes nothing.
    expect(briefingText()).toBe(legacyText)
  })

  it('opens the overview card on its facts, with no paragraph above them', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const card = screen
      .getByRole('heading', { level: 2, name: OVERVIEW_LABEL })
      .closest<HTMLElement>('.clr-card')!
    expect(card.querySelector('.clr-summary-facts')).toBeInTheDocument()
    // A3 TASK-119: the build's card held no paragraph at all. Round 7's
    // Required equipment group (TASK-118) labels itself with one, after the
    // facts; no paragraph sits above them, and none is prose. V4 TASK-018: the
    // fixture's legacy 400 m row adds the one-line distance note, after them too.
    const facts = card.querySelector('.clr-summary-facts')!
    const paragraphs = [...card.querySelectorAll('p')]
    expect(paragraphs.map((paragraph) => paragraph.textContent)).toEqual([
      EQUIPMENT_LABEL,
      'Kept exactly: row erg 400 m stays a distance target. New work uses reps or time — regenerate Conditioning for a reps-or-time version.',
    ])
    for (const paragraph of paragraphs) {
      expect(facts.compareDocumentPosition(paragraph) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('starts a legacy workout with its prose and structured work intact', async () => {
    const user = userEvent.setup()
    const { recorder } = renderReview()
    await user.click(await screen.findByRole('button', { name: START_LABEL }))

    await screen.findByText(WORKOUT_MARKER)
    // Display removal discards nothing: the payload persisted is the composed one.
    expect(recorder.accepted[0].acceptance.workout).toEqual(SPECTRUM)
  })
})

describe('the intensity / anchor / goal header', () => {
  it('states the four facts the workout was composed under', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    expect(screen.getByText('Intensity').closest('dt')?.nextElementSibling?.textContent).toBe('7')
    expect(screen.getByText('Anchor').closest('dt')?.nextElementSibling?.textContent).toBe('Lower body')
    expect(screen.getByText('Goal').closest('dt')?.nextElementSibling?.textContent).toBe('Strength')
    expect(screen.getByText('Duration').closest('dt')?.nextElementSibling?.textContent).toBe('45 min')
  })

  it('says why the session differs from what was asked for', async () => {
    renderReview({
      acceptance: makeSessionAcceptance({
        ...ACCEPTANCE,
        adjustment_reason: 'Intensity clamped from 9 to 7 for the strength preset.',
      }),
    })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    expect(
      screen.getByText('Intensity clamped from 9 to 7 for the strength preset.'),
    ).toBeInTheDocument()
  })
})

describe('the duration shown is the effective target', () => {
  it('shows the number generation was asked to hit', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    expect(briefingText()).toContain('45 min')
  })

  it('never surfaces the computed estimate or Claude’s diagnostic estimate', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const text = briefingText()
    // 52 is GEN-06's plausibility estimate and 71 is the model's own guess.
    expect(text).not.toContain('52')
    expect(text).not.toContain('71')
  })

  it('never surfaces the requested duration in place of the effective one', async () => {
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    expect(briefingText()).not.toContain('60 min')
  })
})

describe('Regenerate confirms before discarding', () => {
  it('discards nothing until the confirm is answered', async () => {
    const user = userEvent.setup()
    let regenerated = 0
    renderReview({ onRegenerate: () => (regenerated += 1) })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: REGENERATE_LABEL }))

    expect(regenerated).toBe(0)
    expect(
      await screen.findByRole('heading', { name: 'Discard this workout?' }),
    ).toBeInTheDocument()
  })

  it('says what is lost, and that nothing is deleted', async () => {
    const user = userEvent.setup()
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: REGENERATE_LABEL }))
    const dialog = await screen.findByRole('dialog')

    expect(dialog.textContent).toContain('has not been saved')
    expect(dialog.textContent).toContain('cannot be brought back')
  })

  it('keeps the workout when the confirm is declined', async () => {
    const user = userEvent.setup()
    let regenerated = 0
    renderReview({ onRegenerate: () => (regenerated += 1) })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: REGENERATE_LABEL }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Keep it' }))

    expect(regenerated).toBe(0)
    expect(briefingText()).toContain('air squat')
  })

  it('discards once the confirm is taken', async () => {
    const user = userEvent.setup()
    let regenerated = 0
    renderReview({ onRegenerate: () => (regenerated += 1) })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: REGENERATE_LABEL }))
    const dialog = await screen.findByRole('dialog')
    await user.click(
      within(dialog).getByRole('button', { name: 'Discard and regenerate' }),
    )

    expect(regenerated).toBe(1)
  })

  // REQ-009: the request a regeneration restates is the accepted session's
  // own, so a Recovery session regenerates as one and the Focus does not move.
  it.each([
    ['a standing Goal', 'strength', 'lower_body'],
    ['a Recovery session', 'active_recovery', 'upper_body'],
  ] as const)('restates the accepted Goal and Focus for %s', async (_, goal, focus) => {
    const user = userEvent.setup()
    const acceptance = makeSessionAcceptance({
      ...ACCEPTANCE,
      goal_preset: goal,
      session_focus: focus,
      location_id: LOCATION_ID,
    })
    const restated: (GenerationInput | null)[] = []
    renderReview({
      acceptance,
      onRegenerate: () => restated.push(regenerationInput(acceptance)),
    })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: REGENERATE_LABEL }))
    const dialog = await screen.findByRole('dialog')
    await user.click(
      within(dialog).getByRole('button', { name: 'Discard and regenerate' }),
    )

    expect(restated).toHaveLength(1)
    expect(restated[0]).toMatchObject({
      goal,
      focus,
      requested_intensity: acceptance.requested_intensity,
    })
  })

  it('writes nothing on the way out — a discarded workout leaves no session', async () => {
    const user = userEvent.setup()
    const { recorder } = renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: REGENERATE_LABEL }))
    const dialog = await screen.findByRole('dialog')
    await user.click(
      within(dialog).getByRole('button', { name: 'Discard and regenerate' }),
    )

    expect(recorder.accepted).toEqual([])
    expect(recorder.started).toEqual([])
  })
})

describe('swapping a movement happens in Review, under the original constraints (U37)', () => {
  /** Back squat (barbell) and kb swing in the primary lift; air squat warms up. */
  const SWAPPABLE = makeSessionAcceptance()

  function candidate(overrides: Partial<Candidate>): Candidate {
    return {
      exerciseId: 'romanian-deadlift',
      name: 'Romanian deadlift',
      patterns: ['hinge'],
      primaryPatterns: ['hinge'],
      role: 'compound_lift',
      components: [],
      muscles: [],
      canBePrimary: true,
      usableEquipment: ['barbell', 'dumbbell'],
      ...overrides,
    }
  }

  /**
   * What the constrained retrieval answers: the primary lift's pool includes a
   * movement already in the workout, and another section's pool has a
   * movement that would be fine anywhere but here.
   */
  const CANDIDATE_SETS: readonly SectionCandidates[] = [
    {
      section: 'primary_lift',
      relaxed: false,
      candidates: [
        candidate({}),
        candidate({ exerciseId: 'kb-swing', name: 'Kettlebell swing', usableEquipment: ['kettlebell'] }),
        candidate({ exerciseId: 'goblet-squat', name: 'Goblet squat', usableEquipment: ['dumbbell'] }),
      ],
    },
    {
      section: 'warmup',
      relaxed: false,
      candidates: [candidate({ exerciseId: 'world-greatest-stretch', name: 'World’s greatest stretch', usableEquipment: ['bodyweight'] })],
    },
  ]

  function alternatives() {
    return within(screen.getByRole('list', { name: 'Alternatives' }))
  }

  function constrainedClient(profile: DoubleProfile, constraints: readonly UserConstraintRow[] = []) {
    const double = createCandidatesDouble({
      url: 'https://clear.test', anonKey: 'public-test-key', users: { token: 'user-1' },
      profiles: { 'user-1': profile }, constraints,
    })
    return {
      double,
      client: createCandidatesClient({
        url: 'https://clear.test', anonKey: 'public-test-key', accessToken: 'token', fetch: double.fetch,
      }),
    }
  }

  const SAVED_PROFILE: DoubleProfile = {
    goalPreset: 'strength', enabledSections: ['warmup', 'primary_lift'],
    locations: [{ id: SWAPPABLE.location_id!, isDefault: true, equipment: ['bodyweight', 'barbell', 'dumbbells', 'kettlebells'] }],
  }

  it('uses the actual retrieval adapter with the workout goal, not a different saved goal', async () => {
    const user = userEvent.setup()
    const { client, double } = constrainedClient({ ...SAVED_PROFILE, goalPreset: 'active_recovery' })
    const queryClient = createWarmQueryClient()
    queryClient.setData(profileQueryKey('user-1'), onboardedProfile({ goal_preset: 'active_recovery' }))
    renderReview({ acceptance: { ...SWAPPABLE, goal_preset: 'strength' }, candidates: client, queryClient })

    await user.click(screen.getByRole('button', { name: 'Swap back squat' }))
    expect(await screen.findByRole('button', { name: /^Deadlift\s*BARBELL$/ })).toBeInTheDocument()
    expect(double.requests()).toEqual([{ method: 'POST', path: '/rpc/generation_candidate_sets_for_goal' }])
  })

  it('reads current limitations and equipment for a subsequent Review sharing the same app cache', async () => {
    const user = userEvent.setup()
    const queryClient = createWarmQueryClient()
    const constraints: UserConstraintRow[] = []
    const profile = { ...SAVED_PROFILE }
    const { client, double } = constrainedClient(profile, constraints)
    const first = renderReview({ acceptance: SWAPPABLE, candidates: client, queryClient })

    await user.click(screen.getByRole('button', { name: 'Swap back squat' }))
    expect(await screen.findByRole('button', { name: /^Deadlift\s*BARBELL$/ })).toBeInTheDocument()
    first.unmount()

    // These are the saved changes the next SQL retrieval reads, not a replacement
    // canned answer: exclude a movement and remove barbell at the same location.
    constraints.push({
      id: 'exclude-rdl', user_id: 'user-1', action: 'exclude', persistence: 'persistent',
      applies_to_session_id: null, scope: 'exercise', target_exercise_id: 'rdl',
      target_pattern: null, target_equipment: null, note: null, created_at: '2026-10-21T21:00:00Z',
    })
    profile.locations = [{ id: SWAPPABLE.location_id!, isDefault: true, equipment: ['bodyweight', 'dumbbells', 'kettlebells'] }]
    renderReview({ acceptance: { ...SWAPPABLE }, candidates: client, queryClient })
    await user.click(screen.getByRole('button', { name: 'Swap back squat' }))

    await screen.findByRole('list', { name: 'Alternatives' })
    expect(alternatives().queryByRole('button', { name: /^Deadlift\s*BARBELL$/ })).toBeNull()
    expect(alternatives().queryByRole('button', { name: /^RDL\s/ })).toBeNull()
    expect(alternatives().queryByText('BARBELL')).toBeNull()
    expect(double.requests().filter((request) => request.path.includes('generation_candidate_sets'))).toHaveLength(2)
  })

  it('locks both swap and undo while Start persists the chosen composition', async () => {
    const user = userEvent.setup()
    const { recorder } = renderReview({ acceptance: SWAPPABLE, candidateSets: CANDIDATE_SETS, holdAccept: true })
    await user.click(screen.getByRole('button', { name: 'Swap back squat' }))
    await user.click(await screen.findByRole('button', { name: /Romanian deadlift/ }))
    await user.click(screen.getByRole('button', { name: START_LABEL }))

    expect(screen.getByRole('button', { name: 'Swap romanian deadlift' })).toBeDisabled()
    const undo = screen.getByRole('button', { name: 'Undo swap — back to back squat' })
    expect(undo).toBeDisabled()
    await user.click(undo)
    expect(recorder.accepted).toHaveLength(1)
    expect(recorder.accepted[0]?.acceptance.workout.sections[1].blocks[0].exercises[0].exercise_id).toBe('romanian-deadlift')
  })

  it('ignores a late answer from a disclosure that was closed and reopened', async () => {
    const user = userEvent.setup()
    let release!: (value: Result<SectionCandidates[]>) => void
    const retrieve = vi.fn<CandidatesClient['retrieve']>()
      .mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
      .mockResolvedValue(ok([...CANDIDATE_SETS]))
    renderReview({ acceptance: SWAPPABLE, candidates: { retrieve } })

    await user.click(screen.getByRole('button', { name: 'Swap back squat' }))
    await screen.findByText('Finding alternatives')
    await user.click(screen.getByRole('button', { name: 'Keep back squat' }))
    await user.click(screen.getByRole('button', { name: 'Swap kb swing' }))
    expect(await screen.findByRole('button', { name: /Romanian deadlift/ })).toBeInTheDocument()

    await act(async () => { release(err(createError(ErrorCode.PERSISTENCE_READ_FAILED))) })
    expect(alternatives().getByRole('button', { name: /Romanian deadlift/ })).toBeInTheDocument()
    expect(screen.queryByText('Alternatives didn’t load')).toBeNull()
    expect(retrieve).toHaveBeenCalledTimes(2)
  })

  it('does not carry the previous movement’s manual load override into a swap', async () => {
    const user = userEvent.setup()
    const acceptance = suggestionAcceptance()
    const { recorder } = renderReview({ acceptance, contextRows: [squatRecord()], candidateSets: CANDIDATE_SETS })
    await user.click(await screen.findByRole('button', { name: /^Suggested/ }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByRole('spinbutton'), '205')
    await user.click(within(dialog).getByRole('button', { name: APPLY_OVERRIDE_LABEL }))
    expect(await screen.findByRole('button', { name: /^Your weight 205 kg/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Swap back squat' }))
    await user.click(await screen.findByRole('button', { name: /Romanian deadlift/ }))
    expect(screen.queryByRole('button', { name: /^Your weight 205 kg/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: START_LABEL }))
    await screen.findByText(WORKOUT_MARKER)
    expect(recorder.accepted[0]?.acceptance.workout.sections[0].blocks[0].exercises[0]).toMatchObject({
      exercise_id: 'romanian-deadlift', load_type: 'rir', load_value: 2,
    })
  })

  it('offers a swap on every movement, named for the movement', () => {
    renderReview({ acceptance: SWAPPABLE, candidateSets: CANDIDATE_SETS })

    for (const name of ['back squat', 'kb swing']) {
      expect(screen.getByRole('button', { name: `Swap ${name}` })).toBeEnabled()
    }
    // A3 TASK-109 (TASK-022; C49; R01, R36), as the old build read it: the
    // Warm-up is its accepted concise guide — the movement's name on its own
    // line, with no per-movement row or action.
    const guide = screen.getByRole('list', { name: 'Warm-up movements' })
    expect(within(guide).getByRole('listitem')).toHaveTextContent(/^air squat$/)
    expect(screen.queryByRole('button', { name: 'Swap air squat' })).toBeNull()
  })

  it('offers a swap on every prescribed movement, named for the movement', () => {
    renderReview({ acceptance: SWAPPABLE, candidateSets: CANDIDATE_SETS })

    for (const name of ['back squat', 'kb swing']) {
      expect(screen.getByRole('button', { name: `Swap ${name}` })).toBeEnabled()
    }
    // TASK-022 (C49; R01, R36): the Warm-up is its accepted concise guide —
    // the movement's name on its own line, with no per-movement row or action.
    const guide = screen.getByRole('list', { name: 'Warm-up movements' })
    expect(within(guide).getByRole('listitem')).toHaveTextContent(/^air squat$/)
    expect(screen.queryByRole('button', { name: 'Swap air squat' })).toBeNull()
  })

  it('reads alternatives for this composition only when asked, and offers only what fits', async () => {
    const user = userEvent.setup()
    const retrieve = vi.fn(async () => ok([...CANDIDATE_SETS]))
    renderReview({ acceptance: SWAPPABLE, candidates: { retrieve } })
    expect(retrieve).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Swap back squat' }))

    expect(await screen.findByRole('heading', { name: 'Swap back squat' })).toBeInTheDocument()
    expect(retrieve).toHaveBeenCalledWith(
      expect.objectContaining({ focus: 'lower_body', locationId: SWAPPABLE.location_id }),
    )
    const offered = (await screen.findByRole('list', { name: 'Alternatives' })).textContent
    // The same section, never a movement already in the workout, never another
    // section's pool — and the barbell already in hand where the movement takes it.
    expect(alternatives().getByRole('button', { name: /Romanian deadlift\s*BARBELL/ })).toBeInTheDocument()
    expect(alternatives().getByRole('button', { name: /Goblet squat\s*DUMBBELL/ })).toBeInTheDocument()
    expect(offered).not.toMatch(/Kettlebell swing/)
    expect(offered).not.toMatch(/greatest stretch/)
  })

  it('swaps the movement and keeps the slot’s work, and Start persists the swap', async () => {
    const user = userEvent.setup()
    const { recorder } = renderReview({ acceptance: SWAPPABLE, candidateSets: CANDIDATE_SETS })

    await user.click(screen.getByRole('button', { name: 'Swap back squat' }))
    await user.click(await screen.findByRole('button', { name: /Romanian deadlift/ }))

    await waitFor(() => expect(screen.queryByRole('list', { name: 'Alternatives' })).toBeNull())
    expect(screen.getByRole('button', { name: 'Swap romanian deadlift' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Swap back squat' })).toBeNull()

    await user.click(screen.getByRole('button', { name: START_LABEL }))
    await screen.findByText(WORKOUT_MARKER)

    const before = SWAPPABLE.workout.sections[1].blocks[0].exercises[0]
    const after = recorder.accepted[0]?.acceptance.workout.sections[1].blocks[0].exercises[0]
    expect(after).toEqual({ ...before, exercise_id: 'romanian-deadlift', equipment: 'barbell' })
    // Nothing else in the composition moved.
    expect(recorder.accepted[0]?.acceptance.workout.sections[0]).toEqual(SWAPPABLE.workout.sections[0])
  })

  it('undoes a swap back to the movement generation composed', async () => {
    const user = userEvent.setup()
    const { recorder } = renderReview({ acceptance: SWAPPABLE, candidateSets: CANDIDATE_SETS })
    expect(screen.queryByRole('button', { name: /Undo swap/ })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Swap back squat' }))
    await user.click(await screen.findByRole('button', { name: /Goblet squat/ }))
    await user.click(await screen.findByRole('button', { name: 'Undo swap — back to back squat' }))

    expect(screen.getByRole('button', { name: 'Swap back squat' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Undo swap/ })).toBeNull()

    await user.click(screen.getByRole('button', { name: START_LABEL }))
    await screen.findByText(WORKOUT_MARKER)
    expect(recorder.accepted[0]?.acceptance.workout).toEqual(SWAPPABLE.workout)
  })

  it('says so when nothing else fits the slot, and leaves the movement as it was', async () => {
    const user = userEvent.setup()
    renderReview({
      acceptance: SWAPPABLE,
      candidateSets: [{ section: 'primary_lift', relaxed: false, candidates: [candidate({ exerciseId: 'kb-swing' })] }],
    })

    await user.click(screen.getByRole('button', { name: 'Swap back squat' }))
    expect(await screen.findByText('Nothing else fits this slot')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Keep back squat' }))
    expect(screen.getByRole('button', { name: 'Swap back squat' })).toBeInTheDocument()
  })

  it('shows a failed read in the dialog and retries it', async () => {
    const user = userEvent.setup()
    let fail = true
    const retrieve = vi.fn(async () =>
      fail ? err(createError(ErrorCode.PERSISTENCE_READ_FAILED)) : ok([...CANDIDATE_SETS]),
    )
    renderReview({ acceptance: SWAPPABLE, candidates: { retrieve } })

    await user.click(screen.getByRole('button', { name: 'Swap back squat' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Alternatives didn’t load')

    fail = false
    await user.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: /Romanian deadlift/ })).toBeInTheDocument()
  })
})

describe('Start hands off to SES-01', () => {
  it('persists the composed workout as a session', async () => {
    const user = userEvent.setup()
    const { recorder } = renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: START_LABEL }))

    await waitFor(() => expect(recorder.accepted).toHaveLength(1))
    expect(recorder.accepted[0].userId).toBe('user-1')
    expect(recorder.accepted[0].acceptance).toEqual(ACCEPTANCE)
  })

  it('starts the session acceptance created, and no other', async () => {
    const user = userEvent.setup()
    const { recorder } = renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: START_LABEL }))

    await waitFor(() => expect(recorder.started).toEqual([PERSISTED.session.id]))
  })

  it('arrives at the workout shell once the session is running', async () => {
    const user = userEvent.setup()
    renderReview()
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: START_LABEL }))

    expect(await screen.findByText(WORKOUT_MARKER)).toBeInTheDocument()
  })

  it('publishes the running snapshot before Workout reads the shared cache', async () => {
    const user = userEvent.setup()
    const queryClient = new QueryClient()
    renderReview({ queryClient })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: START_LABEL }))

    await waitFor(() =>
      expect(queryClient.getState<SessionSnapshot>(activeSessionQueryKey('user-1'))).toEqual({
        status: 'ready',
        data: expect.objectContaining({
          state: 'active',
          session: expect.objectContaining({ id: PERSISTED.session.id }),
          sections: PERSISTED.sections,
        }),
      }),
    )
  })

  it('does not start a session the write never created', async () => {
    const user = userEvent.setup()
    const { recorder } = renderReview({ acceptFails: true })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: START_LABEL }))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(recorder.started).toEqual([])
  })

  it('says a failed write failed, rather than moving on quietly', async () => {
    const user = userEvent.setup()
    renderReview({ acceptFails: true })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: START_LABEL }))
    const dialog = await screen.findByRole('dialog')

    expect(
      within(dialog).getByRole('heading', { name: 'Couldn’t start this workout' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(WORKOUT_MARKER)).not.toBeInTheDocument()
  })

  it('says a refused transition failed, and stays on the briefing', async () => {
    const user = userEvent.setup()
    renderReview({ startFails: true })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: START_LABEL }))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByText(WORKOUT_MARKER)).not.toBeInTheDocument()
    expect(briefingText()).toContain('air squat')
  })

  it('leaves the workout on screen after a failure is dismissed', async () => {
    const user = userEvent.setup()
    renderReview({ startFails: true })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: START_LABEL }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: START_LABEL })).toBeEnabled()
  })

  it('refuses a second start while the first is still in flight', async () => {
    const user = userEvent.setup()
    const { recorder } = renderReview({ holdAccept: true })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    const start = screen.getByRole('button', { name: START_LABEL })
    await user.click(start)
    await waitFor(() => expect(start).toHaveAttribute('aria-busy', 'true'))
    await user.click(start)

    expect(recorder.accepted).toHaveLength(1)
  })

  it('does not offer to regenerate a workout that is being started', async () => {
    const user = userEvent.setup()
    renderReview({ holdAccept: true })
    await screen.findByRole('heading', { level: 1, name: 'Full spectrum' })

    await user.click(screen.getByRole('button', { name: START_LABEL }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: REGENERATE_LABEL })).toBeDisabled(),
    )
  })
})

/**
 * The squat's stored prepared record (TASK-012), as Review reads it: a ready
 * hold of 85 kg in its own comparable context — back squat, barbell, Primary
 * lift, a standard block, kilograms, a fixed 8.
 */
function squatRecord(overrides: Partial<TrainingContextRow> = {}): TrainingContextRow {
  const contextKey = 'movement|back-squat|barbell|primary_lift|standard|kg|fixed:8'
  const load = { value: 85, unit: 'kg' as const, per_hand: false }
  return targetContextRow('a0000001-0000-4000-8000-000000000000', {
    context_key: contextKey,
    exercise_id: 'back-squat',
    equipment_used: 'barbell',
    payload: rowPayload({
      role: 'primary',
      reference: { load, reps: 8, date: '2026-09-15' },
      decision: {
        rule_version: ADVISORY_POLICY_VERSION, kind: 'hold', suggested: load,
        evidence: { context_key: contextKey, source_revision: 3, digest: null },
      },
    }),
    ...overrides,
  })
}

/**
 * V4 TASK-014 (REQ-014, AC-V4-014-01/-02/-05). The acceptance has two primary
 * lifts: back squat, whose prepared record holds 85 kg, and bench press, which
 * has none. Replaced OVR-01c's anchor-only cases (the rule table's weight, its
 * session count and confidence, "why this number" and the rep advance): that
 * path is gone and the prepared decision is shown in the movement's own row.
 */
describe('the prepared target in the movement row (V4 TASK-014)', () => {
  const SQUAT_DAY = suggestionAcceptance()
  /** The action, in either of its readings. */
  const SUGGESTION_NAME = /^(Suggested|Your weight)/

  function renderSquatDay(options: HarnessOptions = {}) {
    return renderReview({ acceptance: SQUAT_DAY, contextRows: [squatRecord()], ...options })
  }

  /** One movement's MovementIdentity: its prescription and its load slot. */
  function targetRow(name: string) {
    const identity = [...document.querySelectorAll<HTMLElement>('main .clr-movement-identity')]
      .find((node) => node.querySelector('.clr-movement-identity__name')?.textContent?.includes(name))
    if (identity === undefined) throw new Error(`no row for ${name}`)
    const detail = identity.querySelector('[data-movement-detail]')
    return { prescription: detail?.children[0]?.textContent ?? null, load: detail?.children[1]?.textContent ?? null }
  }

  it('shows the prepared decision in the squat’s own target row, beside its set/rep scheme', async () => {
    renderSquatDay()
    await screen.findByRole('button', { name: SUGGESTION_NAME })

    expect(targetRow('back squat')).toEqual({ prescription: '3 × 8 reps', load: '85 kg' })
    // The lift with no record keeps its composed guidance and shows no weight.
    expect(targetRow('bench press')).toEqual({ prescription: '3 × 8 reps', load: '2 RIR' })
  })

  it('offers the suggestion’s action as a text action inside its section’s card', async () => {
    renderSquatDay()

    const suggestion = await screen.findByRole('button', { name: 'Suggested 85 kg' })
    expect(suggestion).toHaveClass('clr-text-action')
    expect(suggestion).not.toHaveClass('clr-btn')
    expect(suggestion.closest('.clr-chamfer')).toBe(suggestion.closest('.clr-card__body'))
    expect(suggestion.closest('[data-review-section]')).not.toBeNull()
    // TASK-002 (AC-R002-02): the section's card is static; no disclosure holds it.
    expect(reviewBlockCards()).toContain(suggestion.closest('.clr-card'))
    expect(suggestion.closest('.clr-collapsible__region')).toBeNull()
    expect(document.querySelectorAll('.clr-card .clr-card')).toHaveLength(0)
    // Quiet beside the screen's one primary, which stays in the footer.
    expect(document.querySelectorAll('.clr-btn--primary')).toHaveLength(1)
    expect(screen.getByRole('button', { name: START_LABEL })).toHaveClass('clr-btn--primary')
  })

  it('shows no number where guidance is unsupported, and no action', async () => {
    renderSquatDay()
    await screen.findByRole('button', { name: SUGGESTION_NAME })

    // One supported lift, one action: bench press has none at all.
    expect(screen.getAllByRole('button', { name: SUGGESTION_NAME })).toHaveLength(1)
    expect(briefingText()).toContain('bench press')
    expect(briefingText()).not.toMatch(/\b0 kg\b/)
  })

  it('renders no target for an athlete with no supported record, rather than a state of zero', async () => {
    for (const contextRows of [[], [squatRecord({ status: 'pending', payload: null, processed_at: null })]]) {
      const view = renderSquatDay({ contextRows })
      await screen.findByRole('heading', { level: 1, name: 'Squat day' })
      await waitFor(() =>
        expect(screen.queryByText(new RegExp(SUGGESTIONS_LOADING_LABEL))).not.toBeInTheDocument(),
      )
      expect(screen.queryByRole('button', { name: SUGGESTION_NAME })).not.toBeInTheDocument()
      expect(targetRow('back squat').load).toBe('2 RIR')
      view.unmount()
    }
  })

  it('opens the optional override for this session, with no rule, last session or confidence', async () => {
    const user = userEvent.setup()
    renderSquatDay()

    await user.click(await screen.findByRole('button', { name: SUGGESTION_NAME }))

    const dialog = await screen.findByRole('dialog', { name: 'Your weight · back squat' })
    expect(dialog).toHaveTextContent('Suggested 85 kg')
    expect(dialog).toHaveTextContent(OVERRIDE_SCOPE_NOTE)
    expect(within(dialog).queryAllByRole('listitem')).toHaveLength(0)
    expect(dialog).not.toHaveTextContent(/RPE|confidence|increment/i)
  })

  it('accepts the athlete’s explicit override with its provenance, and never touches an anchor', async () => {
    const user = userEvent.setup()
    let recomputed = 0
    const { recorder } = renderSquatDay({
      anchors: {
        async recompute() {
          recomputed += 1
          return ok([])
        },
      },
    })

    await user.click(await screen.findByRole('button', { name: SUGGESTION_NAME }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByRole('spinbutton'), '90')
    await user.click(within(dialog).getByRole('button', { name: APPLY_OVERRIDE_LABEL }))

    expect(await screen.findByRole('button', { name: 'Your weight 90 kg · suggested 85 kg' })).toBeInTheDocument()
    // The row shows the number Start will accept.
    expect(targetRow('back squat').load).toBe('90 kg')

    await user.click(screen.getByRole('button', { name: START_LABEL }))
    await screen.findByText(WORKOUT_MARKER)

    const [squat, bench] = recorder.accepted[0].acceptance.workout.sections[0].blocks[0].exercises
    expect(squat).toMatchObject({ load_type: 'absolute', load_value: 90, target_value: 8 })
    expect(squat.load_recommendation).toEqual({
      version: 1,
      // The decision shown, exactly as stored.
      decision: (squatRecord().payload as MovementContextPayload).decision,
      accepted: { source: 'override', load: { value: 90, unit: 'kg', per_hand: false } },
    })
    // The lift with no target keeps the prescription generation gave it.
    expect(bench).toMatchObject({ load_type: 'rir', load_value: 2 })
    expect(bench.load_recommendation).toBeUndefined()
    // Nothing on this screen asks for the anchors to be rewritten.
    expect(recomputed).toBe(0)
  })

  it('accepts the displayed suggestion with its provenance when nothing was overridden, and keeps the rep target', async () => {
    const user = userEvent.setup()
    const { recorder } = renderSquatDay()
    await screen.findByRole('button', { name: SUGGESTION_NAME })

    await user.click(screen.getByRole('button', { name: START_LABEL }))
    await screen.findByText(WORKOUT_MARKER)

    const accepted = recorder.accepted[0].acceptance
    const [squat, bench] = accepted.workout.sections[0].blocks[0].exercises
    expect(squat).toMatchObject({ load_type: 'absolute', load_value: 85, target_kind: 'fixed', target_value: 8 })
    expect(squat.load_recommendation?.accepted).toEqual({ source: 'suggestion', load: { value: 85, unit: 'kg', per_hand: false } })
    expect(bench).toEqual(SQUAT_DAY.workout.sections[0].blocks[0].exercises[1])
    // Nothing else of the composition moved.
    expect({ ...accepted, workout: { ...accepted.workout, sections: [] } }).toEqual({ ...SQUAT_DAY, workout: { ...SQUAT_DAY.workout, sections: [] } })
  })

  it('shows loading in the suggestion surface while the briefing renders and starts', async () => {
    const user = userEvent.setup()
    const { recorder } = renderSquatDay({
      trainingContexts: {
        movements: () => new Promise(() => undefined),
      },
    })

    const loading = await screen.findByText(new RegExp(SUGGESTIONS_LOADING_LABEL))
    expect(loading.closest('[aria-busy="true"]')).not.toBeNull()
    expect(document.querySelectorAll('.clr-card .clr-card')).toHaveLength(0)
    expect(screen.getByRole('heading', { level: 1, name: 'Squat day' })).toBeInTheDocument()
    expect(briefingText()).toContain('back squat')

    await user.click(screen.getByRole('button', { name: START_LABEL }))
    await screen.findByText(WORKOUT_MARKER)
    expect(recorder.accepted).toHaveLength(1)
    // Nothing was displayed, so nothing is accepted in its place.
    expect(recorder.accepted[0].acceptance).toBe(SQUAT_DAY)
  })

  it('shows a failed read in the suggestion surface and keeps the briefing', async () => {
    renderSquatDay({
      trainingContexts: {
        async movements() {
          return err(createError(ErrorCode.PERSISTENCE_READ_FAILED))
        },
      },
    })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(SUGGESTIONS_ERROR_TITLE)
    // The failure is a card of its own between the overview and the sections.
    expect(alert.closest('.clr-card')).toBeNull()
    expect(alert.querySelectorAll('.clr-card')).toHaveLength(1)
    expect(document.querySelectorAll('.clr-card .clr-card')).toHaveLength(0)
    expect(screen.getByRole('heading', { level: 1, name: 'Squat day' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: SUGGESTION_NAME })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: START_LABEL })).toBeEnabled()
  })

  it('recovers on retry', async () => {
    const user = userEvent.setup()
    let calls = 0
    renderSquatDay({
      trainingContexts: {
        async movements() {
          calls += 1
          return calls === 1
            ? err(createError(ErrorCode.PERSISTENCE_READ_FAILED))
            : ok([squatRecord()])
        },
      },
    })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(SUGGESTIONS_ERROR_TITLE)

    await user.click(within(alert).getByRole('button', { name: 'Retry' }))

    expect(await screen.findByRole('button', { name: SUGGESTION_NAME })).toBeInTheDocument()
    expect(targetRow('back squat').load).toBe('85 kg')
  })
})
