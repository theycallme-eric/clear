/**
 * GEN-04's acceptance, on the real route tree.
 *
 * Two criteria: the screen is the export's Form Screen template — the standing
 * Goal as context, anchor chips, the intensity slider, the place, the time
 * target and the notes, one full-width primary action — and no payload the
 * CORE-03 request schema would refuse ever reaches the generation client.
 *
 * And REQ-001's: the Goal is never asked here and the profile read has its own
 * loading and error states. V4 TASK-005 (REQ-005): the Goal shown and sent is
 * the one Balanced program — the profile's stored Goal (strength, unless a test
 * says otherwise) is a hidden legacy value, and a missing or legacy one is no
 * longer a correction state.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { WorkoutClients } from '../data/workout'
import { GalleryRefinements } from '../dev/gallery-refinements'
import { DELOAD_DECISIONS_STORAGE_KEY } from '../state/deload-decisions'
import { createError, ErrorCode, err, ok, type Result } from '../state/errors'
import {
  GENERATE_PATH,
  generatePath,
  GENERATION_GOALS,
  INTENSITY_BY_GOAL,
  intentFrom,
  nextWorkoutPath,
  NOTES_MAX_LENGTH,
  POWER_REFUSAL,
  RECOVERY_NOTE,
  REFUSAL_SUMMARY,
} from '../state/generation-form'
import {
  GENERATION_FAILED_LABEL,
  GENERATION_LOADING_TITLE,
} from '../state/generation-loading'
import { QueryClient } from '../state/query'
import { toastQueue, type ToastMessage } from '../state/toasts'
import { SLOW_THRESHOLD_MS } from '../state/view-state'
import { SLOW_LOADING_LABEL } from '../ui/view-state'
import {
  makeGenerationError,
  makeGenerationOutput,
  makeSessionAcceptance,
  makeSessionRow,
} from '../test/factories'
import { createWorkoutDouble } from '../test/workout-double'
import type { HistoryPage } from '../data/history'
import { historyQueryKey } from '../state/history-queries'
import type {
  AnchorEvidenceRow,
  Location,
  Profile,
  WorkoutSessionRow,
} from '../state/schemas'
import { suggestionDay } from '../state/session-suggestion'
import { locationsQueryKey, profileQueryKey } from '../state/user-queries'
import { createFakeGenerationClient } from '../test/generation-double'
import { AppProviders, renderApp, renderWithProviders, signedIn } from '../test/render'
import { createTestRouter } from './router'
import {
  DURATION_LABEL,
  DURATION_UNIT,
  FIRST_WORKOUT_MESSAGE,
  Generate,
  HISTORY_ERROR_MESSAGE,
  HISTORY_LOADING_LABEL,
  HISTORY_RETRY_LABEL,
  NOTES_HELPER,
  NOTES_PLACEHOLDER,
  FOCUS_CLOSE_LABEL,
  FOCUS_TITLE,
  OVERRIDE_CANCEL_LABEL,
  OVERRIDE_SCOPE,
  PLACE_HELPER,
  RECOVERY_FOCUS_TITLE,
  RECOVERY_LABEL,
} from './Generate'
import {
  createFakeUserDataClient,
  FIXTURE_USER_ID,
  fixtureLocation,
  onboardedProfile,
} from '../test/user-data-double'

/**
 * A3 TASK-119 (decisions 4 and 6 of 2026-11-13): the old build's TASK-024
 * constants, re-pointed to Round 7. Round 7's Generate exports none of them:
 * every Screen it draws is titled with the literal `Generate`, the generation
 * action keeps the words `Generate workout`, the shared icon-only Back is the
 * `IconButton` labelled `Home`, and the summary labels the Focus value `Focus`
 * above the control, which shows the value as its text. Owner decision of
 * 2026-11-30 (WCAG 2.5.3, label in name): the control's name starts with that
 * value, then says what it does, as in `Lower body, change focus`; any button
 * named for changing focus is that one control.
 */
const GENERATE_TITLE = 'Generate'
const GENERATE_ACTION_LABEL = 'Generate workout'
const HOME_BACK_LABEL = 'Home'
const FOCUS_TERM = 'Focus'
const CHANGE_FOCUS_NAME = /^\S.*, change focus$/
const ANY_CHANGE_FOCUS = /change focus/i

/** Route- or dialog-heavy cases (TASK-109's CI lesson): CI runs about 2x slower. */
const HEAVY = 30_000

const GYM = fixtureLocation({
  id: '00000000-0000-4000-8000-000000000011',
  name: 'The gym',
  tier: 'full',
  is_default: false,
})

/** The Goals a profile may stand on: onboarding's four. */
const STANDING_GOALS = ['strength', 'hypertrophy', 'conditioning', 'balanced'] as const

/** What every stored Goal resolves to on this screen (V4 REQ-005). */
const PROGRAM = 'Balanced'
const PROGRAM_START = INTENSITY_BY_GOAL.balanced.start

/**
 * `history` is the page the shared history query already holds: nothing
 * completed unless a test says otherwise, so the form opens on the manual
 * first-workout choice. `null` leaves it unread, for the tests that are about
 * the read itself.
 */
function warmCache(
  locations: readonly Location[],
  goal: Profile['goal_preset'] = 'strength',
  history: readonly WorkoutSessionRow[] | null = [],
) {
  const cache = new QueryClient()
  cache.setData(profileQueryKey(FIXTURE_USER_ID), onboardedProfile({ goal_preset: goal }))
  cache.setData(locationsQueryKey(FIXTURE_USER_ID), [...locations])
  if (history !== null) {
    cache.setData(historyQueryKey(FIXTURE_USER_ID, 1), {
      sessions: [...history],
      hasMore: false,
    })
  }
  return cache
}

/** A returning athlete on `/generate`, standing on Strength unless a test says otherwise. */
function renderGenerate({
  locations = [fixtureLocation(), GYM],
  workout,
  goal = 'strength',
  history = [],
}: {
  locations?: readonly Location[]
  workout?: WorkoutClients
  goal?: Profile['goal_preset']
  history?: readonly WorkoutSessionRow[] | null
} = {}) {
  const generation = createFakeGenerationClient()
  const rendered = renderApp(
    ['/generate'],
    signedIn({ queryClient: warmCache(locations, goal, history), generation, workout }),
  )

  return { ...rendered, generation, user: userEvent.setup() }
}

const group = (name: string) => screen.getByRole('group', { name })
const chipIn = (name: string, label: string) =>
  within(group(name)).getByRole('button', { name: new RegExp(label, 'i') })
const cta = () => screen.getByRole('button', { name: /generate workout/i })

/** Every card in the screen's content. 0.14.3 never leaves a region outside one. */
const cards = () => [
  ...screen.getByRole('main').querySelectorAll<HTMLElement>('.clr-card'),
]

/** The screen's one card: a second one would be a group that escaped it. */
function formCard() {
  expect(cards()).toHaveLength(1)
  return cards()[0]!
}
const slider = () => screen.getByRole('slider')

describe('the screen’s composition (Form Screen template)', () => {
  it('states the goal, then asks the anchor, the intensity, the place, the time and the notes', () => {
    renderGenerate()

    expect(screen.getByRole('heading', { level: 1, name: 'Generate' })).toBeInTheDocument()
    expect(screen.getByText(PROGRAM)).toBeInTheDocument()

    const anchors = within(group('Anchor')).getAllByRole('button')
    expect(anchors.map((chip) => chip.textContent)).toEqual([
      'Upper body',
      'Lower body',
      'Full body',
      'Power',
    ])

    expect(slider()).toBeInTheDocument()
    expect(screen.getByLabelText(/place/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/time available/i)).toHaveValue(45)
    expect(screen.getByLabelText(/notes/i)).toHaveValue('')
    expect(cta()).toBeInTheDocument()
    expect(screen.getByRole('main').querySelector('.clr-footer')).toContainElement(cta())
  })

  it('holds every group, label and field in one card and keeps the action in the footer', () => {
    renderGenerate()

    const card = formCard()
    expect(card).toContainElement(screen.getByText(PROGRAM))
    expect(screen.queryByRole('link', { name: 'Change in Settings' })).not.toBeInTheDocument()
    expect(card).toContainElement(screen.getByRole('button', { name: RECOVERY_LABEL }))
    expect(card).toContainElement(group('Anchor'))
    expect(card).toContainElement(screen.getByText(FIRST_WORKOUT_MESSAGE))
    expect(card).toContainElement(slider())
    expect(card).toContainElement(screen.getByLabelText(/place/i))
    expect(card).toContainElement(screen.getByLabelText(/time available/i))
    expect(card).toContainElement(screen.getByLabelText(/notes/i))

    // Only the screen title sits on the atmosphere, and the action is not a
    // field: it is pinned in the measured footer, outside the card.
    expect(card).not.toContainElement(screen.getByRole('heading', { level: 1 }))
    expect(card).not.toContainElement(cta())
    expect(card.querySelector('.clr-chamfer--urgency')).toBeNull()
  })

  it('puts Goal and Focus first, said alike, with the Focus value as Change focus (B05-02.6/02.7)', async () => {
    const { user } = renderGenerate({ history: lowerBodyDue(7) })

    const goal = summaryItem('Goal')
    const focus = summaryItem('Focus')
    expect(focus).toHaveTextContent(/^Focus\s*Lower body$/)
    // Said alike, in one block, at the top of the card.
    expect(focus.parentElement).toBe(goal.parentElement)
    expect(focus.tagName).toBe(goal.tagName)
    expect(summaryLabel('Focus').className).toBe(summaryLabel('Goal').className)
    expect(formCard()).toContainElement(goal.parentElement)
    expect(goal.parentElement!.previousElementSibling).toBeNull()

    // Round 7 (decision 4): the Focus value is the Change focus action, and
    // Recovery is one of the choices it opens rather than a paired action.
    // V4 TASK-006 (UI-D03): it opens them in the shared Focus dialog.
    expect(focus).toContainElement(changeFocus())
    expect(screen.queryByRole('button', { name: RECOVERY_LABEL })).not.toBeInTheDocument()
    await user.click(changeFocus())
    expect(focusDialog()).toContainElement(recovery())
    expect(formCard()).not.toContainElement(recovery())
  })

  it('keeps Recovery a lone action when there is no Focus to change', () => {
    renderGenerate()

    expect(screen.queryByRole('button', { name: ANY_CHANGE_FOCUS })).not.toBeInTheDocument()
    expect(recovery().closest('.clr-action-group')).toBeNull()
  })

  // A3 TASK-119: the old build's TASK-024 body (C51), on Round 7's Goal/Focus
  // summary (decision 4 of 2026-11-13): the Focus value is the Change focus
  // control, so "no detached Change focus" reads as that one control only.
  it('puts Goal and Focus first on one row, the Focus value its change control, with no paired Recovery action (C51, superseding B05-02.6/02.7)', () => {
    renderGenerate({ history: lowerBodyDue(7) })

    const goal = summaryItem('Goal')
    const focus = focusLine()
    expect(focus).toHaveTextContent(/^Focus\s*Lower body$/)
    expect(focusControl().textContent).toBe('Lower body')
    // Said alike, on one row, at the top of the card.
    expect(focus.parentElement).toBe(goal.parentElement)
    expect(focus.tagName).toBe(goal.tagName)
    expect(goal.parentElement).toHaveClass('clr-v4-program-summary')
    expect(focus).toContainElement(focusControl())
    expect(formCard().querySelector('.clr-stack')!.firstElementChild).toBe(goal.parentElement)

    // R10.1 / R25: no detached or paired change action, and Recovery waits inside the choices.
    expect(formCard().querySelector('.clr-action-group--paired-labels')).toBeNull()
    expect(screen.getAllByRole('button', { name: ANY_CHANGE_FOCUS })).toEqual([focusControl()])
    expect(screen.queryByRole('button', { name: RECOVERY_LABEL })).not.toBeInTheDocument()
  })

  it('keeps Recovery beside the Anchor choices when there is no Focus to change', () => {
    renderGenerate()

    expect(screen.queryByRole('button', { name: ANY_CHANGE_FOCUS })).not.toBeInTheDocument()
    expect(recovery().closest('.clr-action-group')).toBeNull()
    // Round 7: the Anchor field holds its four choices and, apart from them, Recovery.
    expect(group('Anchor').parentElement).toContainElement(recovery())
    expect(group('Anchor')).not.toContainElement(recovery())
  })

  it('prefills the default place rather than the first one listed', () => {
    renderGenerate({ locations: [GYM, fixtureLocation()] })

    expect(screen.getByLabelText(/place/i)).toHaveValue(fixtureLocation().id)
  })
})

describe('the CTA', () => {
  it('waits for an anchor and for nothing else — the Goal is already the profile’s', async () => {
    const { user } = renderGenerate()

    expect(cta()).toBeDisabled()

    await user.click(chipIn('Anchor', 'Upper body'))
    expect(cta()).toBeEnabled()
  })
})

describe('goal → intensity (v3 delta §2.2, REQ-009 U27)', () => {
  it('offers 1–10 and lands on the program’s start, whatever Goal is stored', () => {
    renderGenerate({ goal: 'conditioning' })

    expect(slider()).toBeEnabled()
    expect(slider()).toHaveAttribute('min', '1')
    expect(slider()).toHaveAttribute('max', '10')
    expect(slider()).toHaveValue(String(PROGRAM_START))
    // B05-02.5: the in-range explanation is gone; the control describes nothing.
    expect(screen.queryByText('Conditioning works at 4 to 10.')).not.toBeInTheDocument()
    expect(slider()).not.toHaveAttribute('aria-describedby')
  })

  it.each(GENERATION_GOALS.map((goal) => goal.value))(
    'offers the same 1–10 choice for %s',
    async (goal) => {
      const recovering = goal === 'active_recovery'
      const { user } = renderGenerate({ goal: recovering ? 'strength' : goal })
      if (recovering) {
        // A first workout: no Focus control to open; Recovery sits in the Anchor field.
        expect(screen.queryByRole('button', { name: ANY_CHANGE_FOCUS })).not.toBeInTheDocument()
        await chooseRecovery(user)
      }

      expect(slider()).toHaveAttribute('min', '1')
      expect(slider()).toHaveAttribute('max', '10')
    },
  )

  // Was "sends %s’s chosen %i unchanged and says how the goal reads it": a
  // stored Goal no longer narrows the range or adds a note (V4 REQ-005).
  it.each([
    ['strength', 1],
    ['hypertrophy', 10],
    ['conditioning', 2],
  ] as const)(
    'sends a stored %s profile’s chosen %i unchanged, as the Balanced program, with no note',
    async (goal, chosen) => {
      const { user, generation } = renderGenerate({ goal })

      fireEvent.change(slider(), { target: { value: String(chosen) } })
      expect(slider()).toHaveValue(String(chosen))
      expect(screen.queryByText(/works at/)).not.toBeInTheDocument()

      await user.click(chipIn('Anchor', 'Upper body'))
      await user.click(cta())

      expect(generation.calls[0]).toMatchObject({ goal: 'balanced', requested_intensity: chosen })
    },
  )

  it('sends an in-range choice unchanged with no range explanation (B05-02.5)', async () => {
    const { user, generation } = renderGenerate({ goal: 'balanced' })

    fireEvent.change(slider(), { target: { value: '1' } })
    expect(slider()).toHaveValue('1')
    expect(screen.queryByText(/works at/)).not.toBeInTheDocument()

    await user.click(chipIn('Anchor', 'Upper body'))
    await user.click(cta())

    expect(generation.calls[0]).toMatchObject({ goal: 'balanced', requested_intensity: 1 })
  })
})

describe('goal → anchor (v3 delta §2.3)', () => {
  it.each(STANDING_GOALS)('offers Power to a standing %s goal', (goal) => {
    renderGenerate({ goal })

    expect(chipIn('Anchor', 'Power')).toBeEnabled()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// REQ-001 — the standing Goal, read from the profile
// ─────────────────────────────────────────────────────────────────────────────

describe('REQ-001 — the Goal is context, not a question (V4 REQ-005: the Balanced program)', () => {
  it('shows the Balanced program over a stored Goal, no Goal choice and no Settings link (B05-02.3)', () => {
    renderGenerate({ goal: 'strength' })

    expect(screen.getByText(PROGRAM)).toBeInTheDocument()
    expect(screen.queryByText('Strength')).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Goal' })).not.toBeInTheDocument()
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
    for (const label of ['Hypertrophy', 'Conditioning', 'Balanced', 'Recovery']) {
      expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument()
    }

    expect(screen.queryByRole('link', { name: 'Change in Settings' })).not.toBeInTheDocument()
  })

  it('sends the Balanced program whatever Goal the profile stored, with no Goal interaction', async () => {
    const { user, generation } = renderGenerate({ goal: 'hypertrophy' })

    expect(screen.getByText(PROGRAM)).toBeInTheDocument()
    expect(screen.queryByText('Hypertrophy')).not.toBeInTheDocument()

    await user.click(chipIn('Anchor', 'Lower body'))
    await user.click(cta())

    expect(generation.calls).toHaveLength(1)
    expect(generation.calls[0]).toMatchObject({
      goal: 'balanced',
      focus: 'lower_body',
      requested_intensity: PROGRAM_START,
    })
  })
})

/**
 * The screen's own profile states. Mounted without the route's guard, which
 * reads the same profile and would answer for it first: what is proved here is
 * that Generate itself never draws a form on a profile it does not have.
 */
describe('REQ-001 — the profile read', () => {
  function renderScreen(profile: (userId: string) => Promise<Result<Profile | null>>) {
    const generation = createFakeGenerationClient()
    const cache = new QueryClient()
    cache.setData(locationsQueryKey(FIXTURE_USER_ID), [fixtureLocation(), GYM])
    const userData = createFakeUserDataClient({ profile })
    renderWithProviders(<Generate />, {
      route: '/generate',
      ...signedIn({ queryClient: cache, generation, userData }),
    })
    return { generation, userData, user: userEvent.setup() }
  }

  it('shows the profile loading, with no Generate CTA', async () => {
    const { generation, userData } = renderScreen(() => new Promise(() => {}))

    await waitFor(() => expect(userData.profileCalls.length).toBeGreaterThan(0))

    expect(screen.getByText(/reading your profile/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /generate workout/i })).not.toBeInTheDocument()
    expect(generation.calls).toEqual([])
  })

  it('shows the failure with a Retry that reads again, and sends nothing', async () => {
    let failing = true
    const { generation, userData, user } = renderScreen(() =>
      Promise.resolve(
        failing
          ? err(createError(ErrorCode.PERSISTENCE_READ_FAILED))
          : ok<Profile | null>(onboardedProfile({ goal_preset: 'strength' })),
      ),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(/your profile didn’t load/i)
    expect(screen.queryByRole('button', { name: /generate workout/i })).not.toBeInTheDocument()
    expect(generation.calls).toEqual([])

    const reads = userData.profileCalls.length
    failing = false
    await user.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText(PROGRAM)).toBeInTheDocument()
    expect(userData.profileCalls.length).toBe(reads + 1)
    expect(cta()).toBeInTheDocument()
    expect(generation.calls).toEqual([])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// REQ-002, superseded by V4 REQ-005: a missing or legacy stored Goal is no
// longer a correction state. Settings offers no Goal chooser (V4 TASK-004), so
// sending the athlete there was a dead end; the program is Balanced instead.
// ─────────────────────────────────────────────────────────────────────────────

describe('V4 REQ-005 — a missing or legacy stored Goal stops nothing', () => {
  it.each([
    ['no goal', null],
    ['the legacy active_recovery goal', 'active_recovery'],
  ] as const)('opens the form on the Balanced program and sends it for a profile with %s', async (_, goal) => {
    const { user, generation } = renderGenerate({ goal })

    expect(screen.queryByText(/set your goal in settings/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open Settings' })).not.toBeInTheDocument()
    expect(screen.getByText(PROGRAM)).toBeInTheDocument()

    await user.click(chipIn('Anchor', 'Full body'))
    await user.click(cta())

    expect(generation.calls).toHaveLength(1)
    expect(generation.calls[0]).toMatchObject({ goal: 'balanced', focus: 'full_body' })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// REQ-004 / REQ-005 / REQ-006 — the Focus, as history can or cannot recommend it
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Days are counted back from today rather than pinned to a date: the
 * recommendation is only made from recent history, so a fixture with a
 * written-down date would go stale while the suite kept passing.
 */
function daysAgo(days: number): string {
  const [year, month, date] = suggestionDay().split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, date - days)).toISOString().slice(0, 10)
}

function session(
  index: number,
  daysBack: number,
  overrides: Partial<WorkoutSessionRow> = {},
): WorkoutSessionRow {
  const day = daysAgo(daysBack)

  return makeSessionRow({
    id: `c000000${index}-0000-4000-8000-000000000000`,
    date: day,
    created_at: `${day}T08:00:00.000Z`,
    started_at: `${day}T09:00:00.000Z`,
    completed_at: `${day}T10:00:00.000Z`,
    session_focus: 'upper_body',
    effective_intensity: 7,
    requested_intensity: 7,
    ...overrides,
  })
}

/** Upper body twice this week and lower body 16 days back: Lower body is stalest. */
function lowerBodyDue(intensity = 7): WorkoutSessionRow[] {
  const at = { effective_intensity: intensity, requested_intensity: intensity }

  return [
    session(1, 1, at),
    session(2, 3, at),
    session(3, 16, { ...at, session_focus: 'lower_body' }),
  ]
}

/** Generated and never started, and started and given up: neither is completed. */
function nothingCompleted(): WorkoutSessionRow[] {
  return [
    session(1, 1, { started_at: null, completed_at: null }),
    session(2, 2, { completed_at: null, abandoned_at: `${daysAgo(2)}T09:30:00.000Z` }),
  ]
}

const LOWER_BODY_REASON = /^No \w+ in 16 days\.$/
const HISTORY_CLAIM =
  /suggested|recommended|your last \d+ sessions|no \w+ in \d+ days|sessions you’ve logged/i

function expectFourUnselected() {
  const chips = within(group('Anchor')).getAllByRole('button')
  expect(chips.map((chip) => chip.textContent)).toEqual([
    'Upper body',
    'Lower body',
    'Full body',
    'Power',
  ])
  for (const chip of chips) expect(chip).toHaveAttribute('aria-pressed', 'false')
}

// V4 TASK-007 (REQ-007): the recommendation is a Focus only. Was "… and its
// intensity": the slider no longer opens at recent sessions' averaged
// prescribed intensity, which is no generation input; it opens at the
// program's start.
describe('REQ-004 — the recommended Focus, and the program’s starting intensity', () => {
  it('opens on the recommended Focus and the program’s start intensity, ready to generate', async () => {
    const { user, generation } = renderGenerate({ history: lowerBodyDue(7) })

    expect(focusLine()).toHaveTextContent(/^Focus\s*Lower body$/)
    // B05-02.4: the recommendation's explanation is not shown; the Focus is.
    expect(screen.queryByText(LOWER_BODY_REASON)).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Anchor' })).not.toBeInTheDocument()
    expect(slider()).toHaveValue(String(PROGRAM_START))
    expect(cta()).toBeEnabled()

    // Nothing is asked of the generation client until the athlete presses.
    expect(generation.calls).toEqual([])

    await user.click(cta())

    expect(generation.calls).toHaveLength(1)
    expect(generation.calls[0]).toMatchObject({
      goal: 'balanced',
      focus: 'lower_body',
      requested_intensity: PROGRAM_START,
    })
  })

  // Was "requests a history averaging %i unchanged for a stored hypertrophy
  // profile, with no note" (the slider opened at, and sent, the average). V4
  // TASK-007: no average of past prescribed intensity is a generation input.
  it.each([10, 2])('takes no intensity from a history averaging %i: a stored hypertrophy profile opens on the program’s start, with no note', async (average) => {
    const { user, generation } = renderGenerate({
      goal: 'hypertrophy',
      history: lowerBodyDue(average),
    })

    expect(slider()).toHaveValue(String(PROGRAM_START))
    expect(screen.queryByText(/works at/)).not.toBeInTheDocument()

    await user.click(cta())

    expect(generation.calls[0]).toMatchObject({
      goal: 'balanced',
      focus: 'lower_body',
      requested_intensity: PROGRAM_START,
    })
  })

  it.each(STANDING_GOALS)('starts a stored %s profile with no recommendation on the program’s start', (goal) => {
    renderGenerate({ goal })

    expect(slider()).toHaveValue(String(PROGRAM_START))
  })

  it('takes no Focus from the URL: the recommendation is today’s history', () => {
    const generation = createFakeGenerationClient()
    renderApp(
      ['/generate?focus=power&intensity=3'],
      signedIn({
        queryClient: warmCache([fixtureLocation(), GYM], 'strength', lowerBodyDue(7)),
        generation,
      }),
    )

    expect(focusLine()).toHaveTextContent(/^Focus\s*Lower body$/)
    // Nor its intensity: the program's start (V4 TASK-007).
    expect(slider()).toHaveValue(String(PROGRAM_START))
    expect(screen.queryByText(/prefilled/i)).not.toBeInTheDocument()
  })
})

describe('REQ-005 — a manual Focus before the first completed workout, or on stale history', () => {
  it('asks for one of four with nothing selected, and says it is the first workout', async () => {
    const { user } = renderGenerate({ history: [] })

    expectFourUnselected()
    expect(screen.getByText(FIRST_WORKOUT_MESSAGE)).toHaveTextContent(/first workout/i)
    expect(screen.getByRole('main')).not.toHaveTextContent(HISTORY_CLAIM)
    expect(cta()).toBeDisabled()

    await user.click(chipIn('Anchor', 'Full body'))
    expect(cta()).toBeEnabled()
  })

  it('asks for a manual Focus on history 30 days old, with no history-backed reason', () => {
    renderGenerate({ history: [session(1, 30)] })

    expectFourUnselected()
    expect(screen.queryByText(FIRST_WORKOUT_MESSAGE)).not.toBeInTheDocument()
    expect(screen.getByRole('main')).not.toHaveTextContent(HISTORY_CLAIM)
    expect(cta()).toBeDisabled()
  })

  it('stays in the first-workout state on unstarted and abandoned sessions alone', () => {
    renderGenerate({ history: nothingCompleted() })

    expectFourUnselected()
    expect(screen.getByText(FIRST_WORKOUT_MESSAGE)).toBeInTheDocument()
    expect(cta()).toBeDisabled()
  })

  it('recommends on the next visit once one of them is completed', () => {
    const [unstarted, abandoned] = nothingCompleted()
    renderGenerate({ history: [session(1, 1), abandoned] })

    expect(unstarted.completed_at).toBeNull()
    expect(screen.queryByRole('group', { name: 'Anchor' })).not.toBeInTheDocument()
    expect(screen.queryByText(FIRST_WORKOUT_MESSAGE)).not.toBeInTheDocument()
    expect(focusLine()).toBeInTheDocument()
    expect(screen.getByRole('button', { name: CHANGE_FOCUS_NAME })).toBeInTheDocument()
    expect(focusControl()).toHaveAttribute('aria-haspopup', 'dialog')
    expect(dialogOpen()).toBe(false)
    expect(screen.queryByText(/^No .+ in the sessions you’ve logged\.$/)).not.toBeInTheDocument()
    expect(cta()).toBeEnabled()
  })
})

describe('REQ-006 — a history read that fails or is still in flight', () => {
  /** A history read the test answers, on a cache that has not read it. */
  function renderReading(page: () => Promise<Result<HistoryPage>>) {
    const calls = { count: 0 }
    const workout = createWorkoutDouble({
      history: {
        page: () => {
          calls.count += 1
          return page()
        },
      },
    }).clients

    return { ...renderGenerate({ workout, history: null }), calls }
  }

  const readFailure = () => err(createError(ErrorCode.PERSISTENCE_READ_FAILED))
  const retry = () => screen.getByRole('button', { name: HISTORY_RETRY_LABEL })

  it('shows the Focus area loading, and no CTA to press on an unresolved Focus', async () => {
    const { generation, calls } = renderReading(() => new Promise(() => {}))

    await waitFor(() => expect(calls.count).toBeGreaterThan(0))

    // By its text: `role="status"` is not unique on a screen.
    expect(screen.getByText(HISTORY_LOADING_LABEL).closest('[role="status"]')).toHaveAttribute(
      'aria-busy',
      'true',
    )
    expect(screen.queryByRole('group', { name: 'Anchor' })).not.toBeInTheDocument()
    expect(screen.queryByText(FIRST_WORKOUT_MESSAGE)).not.toBeInTheDocument()
    expect(cta()).toBeDisabled()
    expect(generation.calls).toEqual([])

    // The read is content of the form's card, not a loader card inside it.
    expect(formCard()).toContainElement(screen.getByText(HISTORY_LOADING_LABEL))
  })

  it('says history could not be read, offers Retry, and is not the first-workout state', async () => {
    renderReading(() => Promise.resolve(readFailure()))

    expect(await screen.findByRole('alert')).toHaveTextContent(HISTORY_ERROR_MESSAGE)
    expect(HISTORY_ERROR_MESSAGE).toMatch(/history could not be read/i)
    expect(retry()).toBeInTheDocument()
    expect(screen.getByRole('main')).not.toHaveTextContent(/first workout/i)
    expect(screen.getByRole('main')).not.toHaveTextContent(HISTORY_CLAIM)
    expectFourUnselected()
    expect(cta()).toBeDisabled()
  })

  it('lets a Focus be chosen by hand and sends it', async () => {
    const { user, generation } = renderReading(() => Promise.resolve(readFailure()))

    await screen.findByRole('alert')
    await user.click(chipIn('Anchor', 'Power'))
    expect(cta()).toBeEnabled()

    await user.click(cta())

    expect(generation.calls).toHaveLength(1)
    expect(generation.calls[0]).toMatchObject({
      goal: 'balanced',
      focus: 'power',
      requested_intensity: PROGRAM_START,
    })
  })

  it('reads again on Retry, and shows the recommendation when the read succeeds', async () => {
    let failing = true
    const { user, calls } = renderReading(() =>
      Promise.resolve(
        failing ? readFailure() : ok<HistoryPage>({ sessions: lowerBodyDue(7), hasMore: false }),
      ),
    )

    await screen.findByRole('alert')
    const reads = calls.count
    failing = false
    await user.click(retry())

    expect(await screen.findByText('Focus', { selector: SUMMARY_LABEL })).toBeInTheDocument()
    expect(focusLine()).toHaveTextContent(/^Focus\s*Lower body$/)
    expect(screen.queryByText(LOWER_BODY_REASON)).not.toBeInTheDocument()
    expect(calls.count).toBe(reads + 1)
    expect(focusControl().textContent).toBe('Lower body')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    // V4 TASK-007: the program's start, not the history average.
    expect(slider()).toHaveValue(String(PROGRAM_START))
    expect(cta()).toBeEnabled()
  })

  it('keeps a Focus already chosen by hand when Retry succeeds', async () => {
    let failing = true
    const { user, generation, calls } = renderReading(() =>
      Promise.resolve(
        failing ? readFailure() : ok<HistoryPage>({ sessions: lowerBodyDue(7), hasMore: false }),
      ),
    )

    await screen.findByRole('alert')
    await user.click(chipIn('Anchor', 'Power'))
    const reads = calls.count
    failing = false
    await user.click(retry())

    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(calls.count).toBe(reads + 1)
    // History now recommends Lower body, so the kept choice is an override of it.
    expect(focusControl().textContent).toBe('Power')
    expect(focusLine()).toHaveTextContent(new RegExp(`^Focus\\s*Power\\s*${OVERRIDE_SCOPE}$`))
    expect(screen.queryByText(LOWER_BODY_REASON)).not.toBeInTheDocument()

    await user.click(cta())

    expect(generation.calls[0]).toMatchObject({ focus: 'power' })
  })
})

describe('what is sent', () => {
  it('sends the request the user composed, once', async () => {
    const { user, generation } = renderGenerate()

    await user.click(chipIn('Anchor', 'Upper body'))
    await user.selectOptions(screen.getByLabelText(/place/i), GYM.id)
    await user.clear(screen.getByLabelText(/time available/i))
    await user.type(screen.getByLabelText(/time available/i), '30')
    await user.type(screen.getByLabelText(/notes/i), 'Left shoulder is tight.')
    await user.click(cta())

    expect(generation.calls).toEqual([
      {
        goal: 'balanced',
        focus: 'upper_body',
        requested_intensity: PROGRAM_START,
        requested_duration_mins: 30,
        location_id: GYM.id,
        notes: 'Left shoulder is tight.',
        // OVR-04: no banner fired for this user, and nothing applied one.
        deload: false,
      },
    ])
  })

  it('sends no note rather than an empty one', async () => {
    const { user, generation } = renderGenerate()

    await user.click(chipIn('Anchor', 'Full body'))
    await user.click(cta())

    expect(generation.calls[0]?.notes).toBeNull()
  })

  it('blocks a payload the request schema refuses, and says which field', async () => {
    const { user, generation } = renderGenerate()

await user.click(chipIn('Anchor', 'Upper body'))
    await user.clear(screen.getByLabelText(/time available/i))
    await user.click(cta())

    expect(generation.calls).toEqual([])
    expect(screen.getByRole('alert')).toHaveTextContent(REFUSAL_SUMMARY)
    expect(screen.getByText(/whole number of minutes/i)).toBeInTheDocument()

    // The refusal is the card's state, said inside it — not a line above it.
    const card = formCard()
    expect(card).toContainElement(screen.getByRole('alert'))
    expect(card).toContainElement(screen.getByText(/whole number of minutes/i))
    expect(card.querySelector('.clr-chamfer--urgency')).not.toBeNull()
  })

  it('sends once the refused field is fixed', async () => {
    const { user, generation } = renderGenerate()

await user.click(chipIn('Anchor', 'Upper body'))
    await user.clear(screen.getByLabelText(/time available/i))
    await user.click(cta())
    expect(generation.calls).toEqual([])

    await user.type(screen.getByLabelText(/time available/i), '60')
    await user.click(cta())

    expect(generation.calls).toHaveLength(1)
    expect(generation.calls[0]?.requested_duration_mins).toBe(60)
  })

})

// ─────────────────────────────────────────────────────────────────────────────
// REQ-004 — Generate → Loading → Review through the shared host
// ─────────────────────────────────────────────────────────────────────────────

/**
 * JOURNEY-005, end to end on the real route tree: the Loading screen is the
 * whole screen for the run, success lands on Review with the validated
 * workout, a failure is pattern 3, and cancelling hands the form back as the
 * user left it.
 */
describe('REQ-004 — the Loading screen for a Generate run', () => {
  beforeEach(() => {
    toastQueue.clear()
    delete document.documentElement.dataset.atmosphere
  })

  /** Every run here is composed the same way, with edits away from the defaults. */
  async function composeAndSubmit(user: ReturnType<typeof userEvent.setup>) {
await user.click(chipIn('Anchor', 'Upper body'))
    await user.selectOptions(screen.getByLabelText(/place/i), GYM.id)
    await user.clear(screen.getByLabelText(/time available/i))
    await user.type(screen.getByLabelText(/time available/i), '30')
    await user.type(screen.getByLabelText(/notes/i), 'Left shoulder is tight.')
    await user.click(cta())
  }

  /** Toasts still showing or waiting to show — a `leaving` one is on its way out. */
  function liveToasts(): ToastMessage[] {
    const { current, phase, queue } = toastQueue.getState()
    return [...(current !== null && phase === 'visible' ? [current] : []), ...queue]
  }

  it('replaces the whole form with the Loading screen for the run, with no invented progress', async () => {
    const { user, generation } = renderGenerate()

    await composeAndSubmit(user)

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(GENERATION_LOADING_TITLE)
    expect(screen.queryByRole('group', { name: 'Goal' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /generate workout/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Generate' })).not.toBeInTheDocument()

    await act(async () => {
      generation.reachStage('composing')
    })

    // Still the screen while the call works: it says the stage the call
    // reported, and still no progress it cannot know.
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(GENERATION_LOADING_TITLE)
    const region = within(screen.getByRole('main')).getByRole('status')
    expect(region).toHaveTextContent('Composing session')
    expect(region).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(region.querySelector('[aria-valuenow], [aria-valuemax], progress')).toBeNull()
    expect(screen.queryByRole('group', { name: 'Goal' })).not.toBeInTheDocument()
  })

  it('starts one run however often the submit is pressed', async () => {
    const { user, generation } = renderGenerate()

await user.click(chipIn('Anchor', 'Upper body'))
    // Two presses in one tick: the second lands before the form has gone.
    const button = cta()
    fireEvent.click(button)
    fireEvent.click(button)

    expect(generation.calls).toHaveLength(1)
    expect(generation.outstanding).toBe(1)
    expect(screen.queryByRole('button', { name: /generate workout/i })).not.toBeInTheDocument()
  })

  it('lands on Review with the validated workout when the run succeeds', async () => {
    const { user, generation } = renderGenerate()

    await composeAndSubmit(user)
    await act(async () => {
      generation.succeed({
        acceptance: makeSessionAcceptance({
          workout: { ...makeGenerationOutput(), title: 'Upper-body strength, 30 minutes' },
        }),
      })
    })

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Upper-body strength, 30 minutes' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(GENERATION_LOADING_TITLE)).not.toBeInTheDocument()
  })

  it('says the run is slow at the documented threshold, stating the fact only', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const generation = createFakeGenerationClient()
      renderApp(
        ['/generate'],
        signedIn({ queryClient: warmCache([fixtureLocation(), GYM]), generation }),
      )
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

      await user.click(chipIn('Anchor', 'Upper body'))
      await user.click(cta())

      // A margin below the budget, because `shouldAdvanceTime` also lets the
      // test's own wall-clock time through.
      await act(async () => {
        vi.advanceTimersByTime(SLOW_THRESHOLD_MS - 500)
      })
      expect(within(screen.getByRole('main')).getByRole('status')).not.toHaveTextContent(
        SLOW_LOADING_LABEL,
      )

      await act(async () => {
        vi.advanceTimersByTime(500)
      })
      const region = within(screen.getByRole('main')).getByRole('status')
      expect(region).toHaveTextContent(SLOW_LOADING_LABEL)
      expect(region.textContent).not.toMatch(/sorry|apolog|hang tight|oops|!/i)
    } finally {
      vi.useRealTimers()
    }
  })

  it('fails into pattern 3: the loader says so and one negative toast offers one retry', async () => {
    const { user, generation } = renderGenerate()

    await composeAndSubmit(user)
    await act(async () => {
      generation.fail(makeGenerationError({ requestId: 'req_generate_1' }))
    })

    expect(within(screen.getByRole('main')).getByRole('status')).toHaveTextContent(GENERATION_FAILED_LABEL)
    const toasts = liveToasts()
    expect(toasts).toHaveLength(1)
    expect(toasts[0]?.variant).toBe('negative')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('req_generate_1')
    const actions = within(alert)
      .getAllByRole('button')
      .map((button) => button.textContent)
      .filter((label) => label !== '')
    expect(actions).toEqual(['Retry'])
    // Never a dead end: the cancel exit stays beside the failure.
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()

    await user.click(within(alert).getByRole('button', { name: 'Retry' }))
    expect(generation.calls).toHaveLength(2)
    expect(generation.calls[1]).toEqual(generation.calls[0])
    expect(within(screen.getByRole('main')).getByRole('status')).toHaveTextContent(GENERATION_LOADING_TITLE)
  })

  it('cancels back to the form with the draft exactly as the user left it', async () => {
    const { user, generation } = renderGenerate()

    await composeAndSubmit(user)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.getByRole('heading', { level: 1, name: 'Generate' })).toBeInTheDocument()
    expect(screen.getByText(PROGRAM)).toBeInTheDocument()
    expect(chipIn('Anchor', 'Upper body')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText(/place/i)).toHaveValue(GYM.id)
    expect(screen.getByLabelText(/time available/i)).toHaveValue(30)
    expect(screen.getByLabelText(/notes/i)).toHaveValue('Left shoulder is tight.')
    expect(cta()).toBeEnabled()

    // And the same request goes out again, not the defaults.
    await user.click(cta())
    expect(generation.calls).toHaveLength(2)
    expect(generation.calls[1]).toEqual(generation.calls[0])
  })

  it('discards the abandoned run’s answer after cancel', async () => {
    const { user, generation } = renderGenerate()

    await composeAndSubmit(user)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await act(async () => {
      generation.succeed({
        acceptance: makeSessionAcceptance({
          workout: { ...makeGenerationOutput(), title: 'Too late' },
        }),
      })
    })

    expect(screen.queryByText('Too late')).not.toBeInTheDocument()
    expect(screen.queryByText(GENERATION_LOADING_TITLE)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Generate' })).toBeInTheDocument()
    expect(screen.getByLabelText(/notes/i)).toHaveValue('Left shoulder is tight.')
  })

  it('discards a failure that arrives after cancel', async () => {
    const { user, generation } = renderGenerate()

    await composeAndSubmit(user)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await act(async () => {
      generation.fail(makeGenerationError())
    })

    expect(liveToasts()).toEqual([])
    expect(screen.getByRole('heading', { level: 1, name: 'Generate' })).toBeInTheDocument()
  })

  it('discards the answer when the screen unmounts mid-run', async () => {
    const { user, generation, unmount } = renderGenerate()

    await composeAndSubmit(user)
    unmount()
    await act(async () => {
      generation.succeed({
        acceptance: makeSessionAcceptance({
          workout: { ...makeGenerationOutput(), title: 'Too late' },
        }),
      })
    })

    expect(screen.queryByText('Too late')).not.toBeInTheDocument()
    expect(liveToasts()).toEqual([])
  })

  it('keeps the Full atmosphere through generation and cancel', async () => {
    const { user } = renderGenerate()

    expect(document.documentElement.dataset.atmosphere).toBe('full')

    await composeAndSubmit(user)
    expect(document.documentElement.dataset.atmosphere).toBe('full')
    expect(within(screen.getByRole('main')).getByRole('status').closest('[data-atmosphere]')).toHaveAttribute(
      'data-atmosphere',
      'full',
    )

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(document.documentElement.dataset.atmosphere).toBe('full')
  })
})

describe('the four states', () => {
  it('shows its places loading before it shows a form', () => {
    const cache = new QueryClient()
    cache.setData(profileQueryKey(FIXTURE_USER_ID), onboardedProfile())

    renderApp(
      ['/generate'],
      signedIn({
        queryClient: cache,
        userData: createFakeUserDataClient({
          locations: () => new Promise<Result<Location[]>>(() => {}),
        }),
      }),
    )

    expect(screen.getByText(/reading your places/i)).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Goal' })).not.toBeInTheDocument()
    expect(formCard()).toContainElement(screen.getByText(/reading your places/i))
  })

  it('shows the failure and a retry when the places do not load', async () => {
    renderApp(
      ['/generate'],
      signedIn({
        queryClient: new QueryClient(),
        userData: createFakeUserDataClient({
          locations: () =>
            Promise.resolve(err(createError(ErrorCode.NETWORK_OFFLINE))),
        }),
      }),
    )

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/didn’t load/i)
    })
    const retry = screen.getByRole('button', { name: /retry/i })
    // The shared error region is the alert, and its card is the screen's one.
    expect(screen.getByRole('alert')).toContainElement(formCard())
    expect(formCard()).toHaveTextContent(/didn’t load/i)
    expect(screen.getByRole('main').querySelector('.clr-footer')).toContainElement(retry)
  })

  it('offers the way to add a place when there is none to generate from', async () => {
    renderApp(
      ['/generate'],
      signedIn({
        queryClient: new QueryClient(),
        userData: createFakeUserDataClient({
          locations: () => Promise.resolve(ok<Location[]>([])),
        }),
      }),
    )

    await waitFor(() => {
      expect(screen.getByText(/no places yet/i)).toBeInTheDocument()
    })
    const add = screen.getByRole('button', { name: /add a place/i })
    expect(screen.queryByRole('button', { name: /generate workout/i })).not.toBeInTheDocument()
    expect(formCard()).toContainElement(screen.getByText(/no places yet/i))
    expect(screen.getByRole('main').querySelector('.clr-footer')).toContainElement(add)
    // U08: one statement — the empty card explains nothing the action does not.
    expect(formCard().textContent?.trim()).toMatch(/^no places yet$/i)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// OVR-04 — the deload suggestion, on the screen that raises it
// ─────────────────────────────────────────────────────────────────────────────

/**
 * §4's acceptance, end to end: *deload suggested on trend; override respected.*
 *
 * The triggers themselves are proved in `src/state/deload.test.ts` against a
 * history built by hand. What is only true here is the part the requirement
 * spends most of its words on — that the suggestion is a suggestion. So the
 * history is wired to fire exactly one trigger (D1, the single-lift stall) and
 * the tests are about what the screen then does and, more importantly, does not
 * do on the user's behalf.
 *
 * Dates are taken from the real clock because the screen reads the real clock:
 * `today` is the user's own day, and a fixture pinned to a written-down date
 * would stop firing the morning after it was written.
 */
describe('OVR-04 — the deload suggestion', () => {
  const STALLED_LIFT = 'back-squat'

  /** `days` before today, as the evidence rows date themselves. */
  function daysAgo(days: number): string {
    return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)
  }

  /**
   * D1: three sessions of one lift, flat at RPE 9+. Two working sets each, so
   * the median RPE is the RPE rather than an artefact of a single set.
   */
  function stalledEvidence(): AnchorEvidenceRow[] {
    return [12, 8, 4].flatMap((days, session) =>
      [1, 2].map((setNumber) => ({
        session_id: `s${session}`,
        session_date: daysAgo(days),
        logged_at: `${daysAgo(days)}T10:0${setNumber}:00.000Z`,
        exercise_id: STALLED_LIFT,
        equipment_used: 'barbell',
        set_number: setNumber,
        actual_reps: 5,
        prescribed_reps: 5,
        weight: 100,
        weight_unit: 'lb' as const,
        rpe: 9,
      })),
    )
  }

  function stalling(): WorkoutClients {
    return createWorkoutDouble({ anchorEvidence: stalledEvidence() }).clients
  }

  // Scoped to the banner's own region: `role="status"` is not unique on a
  // screen, and the confirmation dialog quotes the same sentence.
  const banner = () => screen.queryByRole('status', { name: 'Deload suggestion' })
  const reason = () => {
    const region = banner()
    return region === null ? null : within(region).queryByText(/stalled at RPE 9\+/i)
  }
  const applyButton = () => screen.getByRole('button', { name: /apply deload/i })
  const dismissButton = () => screen.getByRole('button', { name: /not today/i })
  // Named too: the screen composes more than one dialog.
  const CONFIRM_TITLE = 'Train hard today?'
  const confirmDialog = () => screen.queryByRole('dialog', { name: CONFIRM_TITLE })

  /** The banner is a query, so every test waits for the read before asserting. */
  async function renderStalled() {
    const rendered = renderGenerate({ workout: stalling() })
    await waitFor(() => expect(reason()).toBeInTheDocument())
    return rendered
  }

  beforeEach(() => {
    // The snooze lives in `localStorage`, and a decision left behind by the
    // previous test would silence the next one.
    localStorage.removeItem(DELOAD_DECISIONS_STORAGE_KEY)
  })

  it('says nothing at all when the history shows no trend', async () => {
    renderGenerate()

    // The form is the thing that loads; the banner is not a state of it.
    await waitFor(() => expect(cta()).toBeInTheDocument())
    expect(screen.queryByText(/deload/i)).not.toBeInTheDocument()
  })

  it('states the specific trend it noticed, not that one may exist', async () => {
    await renderStalled()

    expect(reason()).toHaveTextContent('Your last 3 back squat sessions stalled at RPE 9+.')
    expect(within(banner()!).getByText(/deload suggested/i)).toBeInTheDocument()
    expect(applyButton()).toBeInTheDocument()
    expect(dismissButton()).toBeInTheDocument()

    // A sub-group of the form's card, above the intensity it is about.
    expect(formCard()).toContainElement(banner())
    expect(
      banner()!.compareDocumentPosition(slider()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('changes nothing until Apply is pressed, and never sends a deload nobody asked for', async () => {
    const { user, generation } = await renderStalled()

await user.click(chipIn('Anchor', 'Upper body'))

    // The suggestion is on the screen and the slider is still where the Goal
    // put it: the app has advised, and done nothing.
    expect(slider()).toHaveValue(String(PROGRAM_START))

    await user.click(cta())

    await waitFor(() => expect(generation.calls).toHaveLength(1))
    expect(generation.calls[0].deload).toBe(false)
  })

  it('clamps the intensity and carries the directive once the user applies it', async () => {
    const { user, generation } = await renderStalled()

await user.click(chipIn('Anchor', 'Upper body'))
    await user.click(applyButton())

    expect(slider()).toHaveValue('5')
    await waitFor(() => expect(screen.getByText(/deload applied/i)).toBeInTheDocument())

    await user.click(cta())

    await waitFor(() => expect(generation.calls).toHaveLength(1))
    expect(generation.calls[0].deload).toBe(true)
    expect(generation.calls[0].requested_intensity).toBe(5)
  })

  it('takes Not today for an answer, and remembers it', async () => {
    const { user } = await renderStalled()

    await user.click(dismissButton())

    await waitFor(() => expect(reason()).not.toBeInTheDocument())

    // Recorded rather than merely obeyed: §4 asks for the override to be logged,
    // and the log is what makes the three-session snooze survive a reload.
    const stored = localStorage.getItem(DELOAD_DECISIONS_STORAGE_KEY)
    expect(stored).toContain('dismissed')
    expect(stored).toContain(STALLED_LIFT)
  })

  it('stays dismissed when the screen is opened again', async () => {
    const { user, unmount } = await renderStalled()

    await user.click(dismissButton())
    await waitFor(() => expect(reason()).not.toBeInTheDocument())
    unmount()

    renderGenerate({ workout: stalling() })

    await waitFor(() => expect(cta()).toBeInTheDocument())
    expect(reason()).not.toBeInTheDocument()
  })

  it('confirms a hard intensity once on a flagged day, then honours it', async () => {
    const { user, generation } = await renderStalled()

await user.click(chipIn('Anchor', 'Upper body'))

    // Choosing 9 on a flagged day is a contradiction of the advice, so it costs
    // one question — and the slider does not move until it is answered.
    fireEvent.change(slider(), { target: { value: '9' } })
    expect(await screen.findByRole('dialog', { name: CONFIRM_TITLE })).toBeInTheDocument()
    expect(slider()).toHaveValue(String(PROGRAM_START))

    await user.click(screen.getByRole('button', { name: /go hard anyway/i }))

    await waitFor(() => expect(confirmDialog()).not.toBeInTheDocument())
    expect(slider()).toHaveValue('9')

    // Once. A second hard choice is not a second argument.
    fireEvent.change(slider(), { target: { value: '10' } })
    expect(confirmDialog()).not.toBeInTheDocument()
    expect(slider()).toHaveValue('10')

    await user.click(cta())

    await waitFor(() => expect(generation.calls).toHaveLength(1))
    expect(generation.calls[0]).toMatchObject({ requested_intensity: 10, deload: false })
  })

  it('lets the user back out of a hard intensity without changing anything', async () => {
    const { user } = await renderStalled()

await user.click(chipIn('Anchor', 'Upper body'))

    fireEvent.change(slider(), { target: { value: '9' } })
    await user.click(await screen.findByRole('button', { name: /keep it easier/i }))

    await waitFor(() => expect(confirmDialog()).not.toBeInTheDocument())
    expect(slider()).toHaveValue(String(PROGRAM_START))
    expect(reason()).toBeInTheDocument()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// REQ-007 / REQ-008 — what is decided for this workout only
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `/generate` on a router the test holds, so the address the draft wrote is
 * read back and a second render from it is the reload the requirement names.
 */
function renderDraft({
  entry = '/generate',
  history = lowerBodyDue(7),
}: {
  entry?: string
  history?: readonly WorkoutSessionRow[]
} = {}) {
  const generation = createFakeGenerationClient()
  const userData = createFakeUserDataClient()
  const router = createTestRouter([entry])
  const rendered = render(
    <AppProviders
      {...signedIn({
        queryClient: warmCache([fixtureLocation(), GYM], 'strength', history),
        generation,
        userData,
      })}
    >
      <RouterProvider router={router} />
    </AppProviders>,
  )
  const url = () => `${router.state.location.pathname}${router.state.location.search}`

  return { ...rendered, generation, userData, url, user: userEvent.setup() }
}

/**
 * Round 7 states the Goal and the Focus as one summary (decision 4): each item
 * is a small label and then its value. The Focus value is the Change focus
 * action itself, and an override's this-workout-only marker follows it.
 */
const SUMMARY_LABEL = '.clr-v4-program-summary span'
const summaryLabel = (label: 'Goal' | 'Focus') =>
  screen.getByText(label, { selector: SUMMARY_LABEL })
const summaryItem = (label: 'Goal' | 'Focus') => summaryLabel(label).parentElement!

const changeFocus = () => screen.getByRole('button', { name: CHANGE_FOCUS_NAME })
/**
 * A3 TASK-119: the old build's TASK-024 readers on Round 7. C51 / R25: the
 * Focus value is the change control; it shows the value as its text and its
 * name starts with it (owner decision of 2026-11-30; the build named it
 * `Focus: <value>`, Round 7 `Change focus`).
 */
const focusControl = changeFocus
/** The Recovery chip: the open Focus dialog's, else the Anchor field's. */
const recovery = () => screen.getByRole('button', { name: RECOVERY_LABEL })
const focusLine = () => summaryItem('Focus')

/**
 * V4 TASK-006 (UI-D03): the Focus value opens the shared focused dialog,
 * `Focus` in Normal and `Recovery focus` while Recovery is switched on in it.
 * Its focuses are radios; a choice commits focus and mode, and closes it.
 */
const focusDialog = () => screen.getByRole('dialog', { name: new RegExp(`^(${FOCUS_TITLE}|${RECOVERY_FOCUS_TITLE})$`) })
const dialogOpen = () => screen.queryByRole('dialog') !== null
const dialogChoices = () => within(focusDialog()).getAllByRole('radio')
const dialogChoice = (label: string) =>
  within(focusDialog()).getByRole('radio', { name: new RegExp(`^${label}`) })

/** Opens the Focus dialog when it is closed. */
async function openFocus(user: ReturnType<typeof userEvent.setup>) {
  if (!dialogOpen()) await user.click(focusControl())
}
/** A choice in the open (or opened) dialog, and the close it commits. */
async function chooseFocus(user: ReturnType<typeof userEvent.setup>, label: string) {
  await openFocus(user)
  await user.click(dialogChoice(label))
  await waitFor(() => expect(dialogOpen()).toBe(false))
}
/**
 * Recovery on: inside the Focus dialog, committed with the focus shown (or
 * `focus`), for a returning athlete; the Anchor field's chip on a first one.
 */
async function chooseRecovery(user: ReturnType<typeof userEvent.setup>, focus?: string) {
  if (screen.queryByRole('button', { name: CHANGE_FOCUS_NAME }) === null) {
    await user.click(recovery())
    return
  }
  const shown = focusControl().textContent!.split(' · ')[0]
  await openFocus(user)
  await user.click(recovery())
  await chooseFocus(user, focus ?? shown)
}

/** The other three this week and Power 16 days back: Power is stalest. */
function powerDue(): WorkoutSessionRow[] {
  return [
    session(1, 1),
    session(2, 2, { session_focus: 'lower_body' }),
    session(3, 3, { session_focus: 'full_body' }),
    session(4, 16, { session_focus: 'power' }),
  ]
}

describe('REQ-007 — a Focus for this workout only', () => {
  // V4 TASK-006 (UI-D03): the four choices are the Focus dialog's, opened by
  // the Focus value; it was an inline disclosure with its expanded state.
  it('opens the four choices in the Focus dialog from the Focus value', async () => {
    const { user } = renderDraft()

    expect(changeFocus()).toHaveAttribute('aria-haspopup', 'dialog')
    expect(dialogOpen()).toBe(false)

    await user.click(changeFocus())

    expect(focusDialog()).toHaveAccessibleName(FOCUS_TITLE)
    expect(dialogChoices().map((chip) => chip.textContent)).toEqual([
      'Upper body',
      'Lower body',
      'Full body',
      'Power',
    ])
  })

  it('marks the chosen Focus as this workout only, writes it to the URL, and sends it', async () => {
    const { user, generation, url } = renderDraft()

    await chooseFocus(user, 'Upper body')

    expect(focusLine()).toHaveTextContent('Upper body')
    expect(focusLine()).toHaveTextContent(OVERRIDE_SCOPE)
    expect(url()).toBe('/generate?override=upper_body')

    await user.click(cta())

    expect(generation.calls).toHaveLength(1)
    expect(generation.calls[0]).toMatchObject({ goal: 'balanced', focus: 'upper_body' })
  })

  // V4 TASK-006: closing the dialog no longer takes an override back (closing
  // cancels only what was not committed); choosing the recommended Focus again does.
  it.each([
    ['cancelling', async (user: ReturnType<typeof userEvent.setup>) => {
      await openFocus(user)
      await user.click(within(focusDialog()).getByRole('button', { name: OVERRIDE_CANCEL_LABEL }))
      await waitFor(() => expect(dialogOpen()).toBe(false))
    }],
    ['choosing the recommended Focus again', (user: ReturnType<typeof userEvent.setup>) => chooseFocus(user, 'Lower body')],
  ])('restores the recommendation on %s', async (_, restore) => {
    const { user, generation, url } = renderDraft()

    await chooseFocus(user, 'Upper body')
    await restore(user)

    expect(focusLine()).toHaveTextContent('Lower body')
    expect(screen.queryByText(new RegExp(OVERRIDE_SCOPE))).not.toBeInTheDocument()
    expect(screen.queryByText(LOWER_BODY_REASON)).not.toBeInTheDocument()
    expect(url()).toBe('/generate')

    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ focus: 'lower_body' })
  })

  it('keeps the override when the Focus dialog is closed without a choice', async () => {
    const { user, url } = renderDraft()

    await chooseFocus(user, 'Upper body')
    await openFocus(user)
    await user.click(within(focusDialog()).getByRole('button', { name: FOCUS_CLOSE_LABEL }))
    await waitFor(() => expect(dialogOpen()).toBe(false))

    expect(focusLine()).toHaveTextContent(OVERRIDE_SCOPE)
    expect(url()).toBe('/generate?override=upper_body')
  })

  it('restores the override and its marker when the page is reloaded', async () => {
    const first = renderDraft()

    await chooseFocus(first.user, 'Upper body')
    const reloaded = first.url()
    first.unmount()

    const { user, generation } = renderDraft({ entry: reloaded })

    expect(focusLine()).toHaveTextContent('Upper body')
    expect(focusLine()).toHaveTextContent(OVERRIDE_SCOPE)
    // Collapsed on reload; the dialog opens on the chosen Focus.
    expect(dialogOpen()).toBe(false)
    await openFocus(user)
    expect(dialogChoice('Upper body')).toHaveAttribute('aria-checked', 'true')
    await user.click(within(focusDialog()).getByRole('button', { name: FOCUS_CLOSE_LABEL }))
    await waitFor(() => expect(dialogOpen()).toBe(false))

    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ focus: 'upper_body' })
  })

  it('does not read a bare Focus prefill as an override', () => {
    renderDraft({ entry: '/generate?focus=power&intensity=8' })

    expect(focusLine()).toHaveTextContent('Lower body')
    expect(screen.queryByText(new RegExp(OVERRIDE_SCOPE))).not.toBeInTheDocument()
    expect(dialogOpen()).toBe(false)
  })

  it('writes nothing to the profile when generating with an override', async () => {
    const { user, generation, userData } = renderDraft()

    await chooseFocus(user, 'Upper body')
    await user.click(cta())

    expect(generation.calls).toHaveLength(1)
    expect(userData.preferenceWrites).toEqual([])
    expect(userData.onboardingCalls).toEqual([])
  })
})

describe('REQ-008 — a Recovery session for this workout only', () => {
  // V4 TASK-006 (REQ-006, AC-V4-006-03): the Intensity no longer says how
  // Recovery composes it ("Recovery works at 1 to 3, so 7 is composed as 3.").
  it('sends active_recovery with the requested intensity unchanged, and no intensity explanation', async () => {
    const { user, generation, url } = renderDraft()

    // Recovery is reached inside the Focus dialog, which opens closed.
    expect(dialogOpen()).toBe(false)
    await chooseRecovery(user)

    expect(focusControl().textContent).toBe('Lower body · Recovery')
    expect(screen.getByText(PROGRAM)).toBeInTheDocument()
    expect(slider()).toHaveAttribute('min', '1')
    expect(slider()).toHaveAttribute('max', '10')
    // V4 TASK-007: Recovery's own start, not the history average.
    expect(slider()).toHaveValue(String(INTENSITY_BY_GOAL.active_recovery.start))
    expect(screen.queryByText(/works at|composed as/)).not.toBeInTheDocument()
    expect(url()).toBe('/generate?recovery=1')

    await user.click(cta())

    expect(generation.calls[0]).toMatchObject({
      goal: 'active_recovery',
      focus: 'lower_body',
      requested_intensity: INTENSITY_BY_GOAL.active_recovery.start,
    })
  })

  // V4 TASK-006 (AC-V4-006-01): Recovery offers only the three body focuses;
  // Power was shown disabled under it.
  it('offers no Power under Recovery, with the refusal in text once it is on', async () => {
    const { user } = renderDraft()

    await openFocus(user)
    await user.click(recovery())
    expect(focusDialog()).toHaveAccessibleName(RECOVERY_FOCUS_TITLE)
    expect(dialogChoices().map((chip) => chip.textContent)).toEqual(['Upper body', 'Lower body', 'Full body'])
    await chooseFocus(user, 'Lower body')

    expect(screen.getByText(new RegExp(POWER_REFUSAL))).toBeVisible()
  })

  it('never substitutes for a recommended Power: Recovery waits for another Focus', async () => {
    const { user, generation } = renderDraft({ history: powerDue() })

    expect(focusLine()).toHaveTextContent('Power')

    await openFocus(user)
    await user.click(recovery())
    // Nothing is chosen for the athlete, and closing keeps the Power session.
    expect(within(focusDialog()).queryByRole('radio', { checked: true })).toBeNull()
    expect(within(focusDialog()).queryByRole('radio', { name: /Power/ })).toBeNull()
    await user.click(dialogChoice('Full body'))
    await waitFor(() => expect(dialogOpen()).toBe(false))
    expect(cta()).toBeEnabled()

    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ goal: 'active_recovery', focus: 'full_body' })
  })

  it('asks for another Anchor when a Recovery address meets a recommended Power', async () => {
    const { user, generation } = renderDraft({ entry: '/generate?recovery=1', history: powerDue() })

    expect(cta()).toBeDisabled()
    expect(within(group('Anchor')).getAllByRole('button').map((chip) => chip.textContent)).toEqual([
      'Upper body',
      'Lower body',
      'Full body',
    ])
    for (const chip of within(group('Anchor')).getAllByRole('button')) {
      expect(chip).toHaveAttribute('aria-pressed', 'false')
    }
    expect(screen.getByText(new RegExp(POWER_REFUSAL))).toBeVisible()

    await user.click(chipIn('Anchor', 'Full body'))
    expect(cta()).toBeEnabled()

    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ goal: 'active_recovery', focus: 'full_body' })
  })

  it('keeps Recovery when Loading is cancelled, and restores it from that URL', async () => {
    const first = renderDraft()

    await chooseRecovery(first.user)
    await first.user.click(cta())
    await first.user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(first.url()).toBe('/generate?recovery=1')
    expect(focusControl().textContent).toBe('Lower body · Recovery')
    const reloaded = first.url()
    first.unmount()

    const { user, generation } = renderDraft({ entry: reloaded })

    expect(focusControl().textContent).toBe('Lower body · Recovery')
    expect(screen.queryByText(/works at|composed as/)).not.toBeInTheDocument()
    await openFocus(user)
    expect(recovery()).toHaveAttribute('aria-pressed', 'true')
    expect(within(focusDialog()).queryByRole('radio', { name: /Power/ })).toBeNull()
    await user.click(within(focusDialog()).getByRole('button', { name: FOCUS_CLOSE_LABEL }))
    await waitFor(() => expect(dialogOpen()).toBe(false))

    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ goal: 'active_recovery' })
  })

  it('returns to the Balanced program when Recovery is switched off with a choice', async () => {
    const { user, generation, url } = renderDraft()

    await chooseRecovery(user)
    expect(url()).toBe('/generate?recovery=1')
    await openFocus(user)
    expect(recovery()).toHaveAttribute('aria-pressed', 'true')
    await user.click(recovery())
    await chooseFocus(user, 'Lower body')

    expect(focusControl().textContent).toBe('Lower body')
    expect(screen.queryByText(new RegExp(POWER_REFUSAL))).not.toBeInTheDocument()
    expect(screen.queryByText(/works at/)).not.toBeInTheDocument()
    expect(url()).toBe('/generate')

    await user.click(cta())
    // V4 TASK-007: the program's start, not the history average.
    expect(generation.calls[0]).toMatchObject({ goal: 'balanced', requested_intensity: PROGRAM_START })
  })

  it('opens a fresh visit on the Balanced program, and never wrote the profile', async () => {
    const first = renderDraft()

    await chooseRecovery(first.user)
    await first.user.click(cta())
    expect(first.generation.calls[0]).toMatchObject({ goal: 'active_recovery' })
    expect(first.userData.preferenceWrites).toEqual([])
    expect(first.userData.onboardingCalls).toEqual([])
    first.unmount()

    const { user, generation } = renderDraft()

    expect(screen.getByText(PROGRAM)).toBeInTheDocument()
    // Closed on a fresh visit; inside the dialog, Recovery is off.
    expect(dialogOpen()).toBe(false)
    expect(focusControl().textContent).toBe('Lower body')
    await openFocus(user)
    expect(recovery()).toHaveAttribute('aria-pressed', 'false')
    await user.click(within(focusDialog()).getByRole('button', { name: FOCUS_CLOSE_LABEL }))
    await waitFor(() => expect(dialogOpen()).toBe(false))

    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ goal: 'balanced' })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// REQ-009 — one resolved intent across handoff, refresh, cancel and retry
// ─────────────────────────────────────────────────────────────────────────────

describe('REQ-009 — the same Goal and Focus however the draft is reached', () => {
  beforeEach(() => {
    toastQueue.clear()
  })

  /** A Recovery session on an overridden Focus, at an intensity of the athlete's own. */
  async function composeRecoveryOverride(user: ReturnType<typeof userEvent.setup>) {
    // Every caller starts on a fresh draft: the Focus dialog is closed.
    expect(dialogOpen()).toBe(false)
    await chooseRecovery(user, 'Upper body')
    fireEvent.change(slider(), { target: { value: '2' } })
  }

  const RECOVERY_OVERRIDE = {
    goal: 'active_recovery',
    focus: 'upper_body',
    requested_intensity: 2,
  }

  it.each([
    ['the Focus history recommends', generatePath({ focus: 'lower_body', intensity: 7 })],
    ['a Focus history no longer recommends', generatePath({ focus: 'power', intensity: 9 })],
  ])('sends from a Home handoff carrying %s what a direct visit sends', async (_, handoff) => {
    const direct = renderDraft()
    await direct.user.click(cta())
    direct.unmount()

    const handedOff = renderDraft({ entry: handoff })
    await handedOff.user.click(cta())

    expect(direct.generation.calls).toHaveLength(1)
    expect(handedOff.generation.calls).toEqual(direct.generation.calls)
    expect(handedOff.generation.calls[0]).toMatchObject({
      goal: 'balanced',
      focus: 'lower_body',
      // V4 TASK-007: neither the handoff's intensity nor history's average.
      requested_intensity: PROGRAM_START,
    })
  })

  it('cancels from Loading back to the draft with Recovery, the override and the intensity kept', async () => {
    const { user, generation, url } = renderDraft()

    await composeRecoveryOverride(user)
    const drafted = url()
    await user.click(cta())
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.getByRole('heading', { level: 1, name: 'Generate' })).toBeInTheDocument()
    expect(url()).toBe(drafted)
    expect(intentFrom(url().slice(GENERATE_PATH.length))).toEqual({
      override: 'upper_body',
      recovery: true,
    })
    expect(focusControl().textContent).toBe('Upper body · Recovery')
    expect(focusLine()).toHaveTextContent('Upper body')
    expect(focusLine()).toHaveTextContent(OVERRIDE_SCOPE)
    expect(slider()).toHaveValue('2')

    // And the same request goes out again.
    await user.click(cta())
    expect(generation.calls).toHaveLength(2)
    expect(generation.calls[0]).toMatchObject(RECOVERY_OVERRIDE)
    expect(generation.calls[1]).toEqual(generation.calls[0])
  })

  it('U20: opens from Home’s next-workout entry with its minutes and place, sending nothing', async () => {
    const handoff = nextWorkoutPath({ durationMins: 35, locationId: GYM.id })
    const { user, generation, url } = renderDraft({ entry: handoff })

    expect(screen.getByLabelText(new RegExp(DURATION_LABEL, 'i'))).toHaveValue(35)
    expect(screen.getByRole('combobox', { name: /Place/ })).toHaveValue(GYM.id)
    expect(focusLine()).toHaveTextContent('Lower body')
    expect(generation.calls).toEqual([])
    expect(url()).toBe(handoff)

    // The Goal, Focus and intensity a direct visit resolves; the carried rest.
    await user.click(cta())
    expect(generation.calls).toEqual([
      expect.objectContaining({
        goal: 'balanced',
        focus: 'lower_body',
        // V4 TASK-007: the program's start, never a history average.
        requested_intensity: PROGRAM_START,
        requested_duration_mins: 35,
        location_id: GYM.id,
      }),
    ])
  })

  it.each([
    ['a place that is no longer the athlete’s', `${GENERATE_PATH}?minutes=30&place=00000000-0000-4000-8000-0000000000ff`],
    ['no place at all', `${GENERATE_PATH}?minutes=30`],
  ])('U20: a carried request with %s opens on the default place', (_, entry) => {
    renderDraft({ entry })

    expect(screen.getByLabelText(new RegExp(DURATION_LABEL, 'i'))).toHaveValue(30)
    expect(screen.getByRole('combobox', { name: /Place/ })).toHaveValue(fixtureLocation().id)
  })

  it('U20: an unusable carried time is no time, so the standard one opens', () => {
    renderDraft({ entry: `${GENERATE_PATH}?minutes=0` })

    expect(screen.getByLabelText(new RegExp(DURATION_LABEL, 'i'))).toHaveValue(45)
  })

  it('keeps the handoff’s own parameters in the address through cancel', async () => {
    const handoff = generatePath({ focus: 'lower_body', intensity: 7 })
    const { user, url } = renderDraft({ entry: handoff })

    await user.click(cta())
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(url()).toBe(handoff)
    expect(focusLine()).toHaveTextContent('Lower body')
    expect(focusLine()).not.toHaveTextContent(OVERRIDE_SCOPE)
  })

  it('resolves the same request from a refresh of the cancelled draft’s address', async () => {
    const first = renderDraft()

    await composeRecoveryOverride(first.user)
    await first.user.click(cta())
    await first.user.click(screen.getByRole('button', { name: 'Cancel' }))
    const address = first.url()
    first.unmount()

    const reloaded = renderDraft({ entry: address })
    expect(focusControl().textContent).toBe('Upper body · Recovery')
    expect(focusLine()).toHaveTextContent('Upper body')
    await reloaded.user.click(cta())

    // The intensity is the draft's and not the address's, so a reload resolves
    // it again from the Goal; Goal and Focus are the ones that were sent.
    const { goal, focus } = first.generation.calls[0] ?? {}
    expect(reloaded.generation.calls).toHaveLength(1)
    expect(reloaded.generation.calls[0]).toMatchObject({ goal, focus })
    expect(goal).toBe('active_recovery')
    expect(focus).toBe('upper_body')
  })

  it('resends the same Goal and Focus on Retry after a typed failure, once', async () => {
    const { user, generation } = renderDraft()

    await composeRecoveryOverride(user)
    await user.click(cta())
    await act(async () => {
      generation.fail(makeGenerationError({ requestId: 'req_generate_9' }))
    })
    const alert = await screen.findByRole('alert')
    const retry = within(alert).getByRole('button', { name: 'Retry' })
    // Two presses in one tick: the second lands while the retry is in flight.
    fireEvent.click(retry)
    fireEvent.click(retry)

    expect(generation.calls).toHaveLength(2)
    expect(generation.outstanding).toBe(1)
    expect(generation.calls[0]).toMatchObject(RECOVERY_OVERRIDE)
    expect(generation.calls[1]).toEqual(generation.calls[0])
  })

  it('starts one run for a Recovery draft however often the submit is pressed', async () => {
    const { user, generation } = renderDraft()

    await composeRecoveryOverride(user)
    const button = cta()
    fireEvent.click(button)
    fireEvent.click(button)

    expect(generation.calls).toHaveLength(1)
    expect(generation.outstanding).toBe(1)
    expect(generation.calls[0]).toMatchObject(RECOVERY_OVERRIDE)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// TASK-015 (REQ-009: U26, U28, U29) — the form's copy
// ─────────────────────────────────────────────────────────────────────────────

describe('U26 — the goal, plainly, and first-workout guidance only when needed', () => {
  const goalLine = () => summaryItem('Goal')

  it.each(STANDING_GOALS)('states the Balanced program as its label alone over a stored %s goal', (goal) => {
    renderGenerate({ goal })

    const option = GENERATION_GOALS.find((candidate) => candidate.value === 'balanced')!
    expect(goalLine()).toHaveTextContent(new RegExp(`^Goal\\s*${option.label}$`))
    expect(screen.getByRole('main')).not.toHaveTextContent(option.description!)
  })

  it('guides the first request until an anchor is chosen, and again if it is cleared', async () => {
    const { user } = renderGenerate({ history: [] })

    expect(screen.getByText(FIRST_WORKOUT_MESSAGE)).toBeInTheDocument()

    await user.click(chipIn('Anchor', 'Upper body'))
    expect(screen.queryByText(FIRST_WORKOUT_MESSAGE)).not.toBeInTheDocument()

    await user.click(chipIn('Anchor', 'Upper body'))
    expect(screen.getByText(FIRST_WORKOUT_MESSAGE)).toBeInTheDocument()
  })

  it('guides a first request under another stored goal the same way', () => {
    renderGenerate({ goal: 'conditioning', history: [] })

    expect(goalLine()).toHaveTextContent(/^Goal\s*Balanced$/)
    expect(screen.getByText(FIRST_WORKOUT_MESSAGE)).toBeInTheDocument()
  })

  it('guides again when Recovery clears a chosen Power on a first request', async () => {
    const { user } = renderGenerate({ history: [] })

    await user.click(chipIn('Anchor', 'Power'))
    expect(screen.queryByText(FIRST_WORKOUT_MESSAGE)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: RECOVERY_LABEL }))
    // V4 TASK-006: Recovery offers no Power, so the cleared choice is not drawn.
    expect(within(group('Anchor')).queryByRole('button', { name: /Power/ })).not.toBeInTheDocument()
    for (const chip of within(group('Anchor')).getAllByRole('button')) {
      expect(chip).toHaveAttribute('aria-pressed', 'false')
    }
    expect(screen.getByText(FIRST_WORKOUT_MESSAGE)).toBeInTheDocument()
  })

  it.each([
    ['recent history (a recommendation)', () => lowerBodyDue(7)],
    ['stale history', () => [session(1, 30)]],
  ])('gives no first-workout guidance on %s', (_, history) => {
    renderGenerate({ history: history() })

    expect(screen.queryByText(FIRST_WORKOUT_MESSAGE)).not.toBeInTheDocument()
    expect(screen.getByRole('main')).not.toHaveTextContent(/first workout/i)
  })
})

describe('U28 — minutes spelled out, short helper copy that keeps each field clear', () => {
  const minutes = () => screen.getByLabelText(new RegExp(DURATION_LABEL, 'i'))

  /** The unit stays beside the time; Round 7 drops the Place and Notes helpers (decision 4). */
  function expectUnit() {
    expect(screen.getByText(DURATION_UNIT)).toBeInTheDocument()
  }

  it('says minutes in full beside the time, never min', () => {
    renderGenerate()

    const unit = screen.getByText(DURATION_UNIT)
    expect(DURATION_UNIT).toBe('minutes')
    expect(minutes().getAttribute('aria-describedby')).toContain(unit.id)
    expect(screen.queryByText('min')).not.toBeInTheDocument()
  })

  it('keeps every helper short and still says what each field is for', () => {
    for (const helper of [PLACE_HELPER, NOTES_HELPER]) {
      expect(helper.split(/\s+/).length).toBeLessThanOrEqual(8)
    }
    expect(PLACE_HELPER).toMatch(/equipment/i)
    expect(NOTES_HELPER).toMatch(/optional/i)
    expect(NOTES_HELPER).toMatch(/today/i)
    expect(NOTES_HELPER).toMatch(/Settings/)
  })

  it('shows the unit on an empty time and empty notes, with no error before submit', async () => {
    const { user } = renderGenerate()

    await user.clear(minutes())
    expect(minutes()).toHaveValue(null)
    expect(screen.getByLabelText(/notes/i)).toHaveValue('')
    expectUnit()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says the time error on the field, with the unit still there', async () => {
    const { user, generation } = renderGenerate()

    await user.click(chipIn('Anchor', 'Upper body'))
    await user.clear(minutes())
    await user.click(cta())

    expect(generation.calls).toEqual([])
    expect(minutes()).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(/whole number of minutes/i)).toBeInTheDocument()
    expectUnit()
  })

  it('sends a valid time as the minutes typed', async () => {
    const { user, generation } = renderGenerate()

    await user.click(chipIn('Anchor', 'Upper body'))
    await user.clear(minutes())
    await user.type(minutes(), '30')
    expectUnit()
    await user.click(cta())

    expect(generation.calls[0]).toMatchObject({ requested_duration_mins: 30 })
  })

  it('takes a note at the length limit, and sends it whole', async () => {
    const { user, generation } = renderGenerate()
    const note = 'Tight hamstrings. '.repeat(200).slice(0, NOTES_MAX_LENGTH)

    await user.click(chipIn('Anchor', 'Upper body'))
    fireEvent.change(screen.getByLabelText(/notes/i), { target: { value: note } })

    expect(screen.getByLabelText(/notes/i)).toHaveValue(note)
    expectUnit()
    await user.click(cta())

    expect(generation.calls[0]?.notes).toHaveLength(NOTES_MAX_LENGTH)
  })
})

// A3 TASK-119: the old build's TASK-024 migration of U28 (AC-R024-07, R23),
// beside Round 7's own U28 block above. Round 7 draws neither helper line
// (decision 4 of 2026-11-13), so every read of the build's block holds.
describe('U28 — minutes spelled out; R23 — Place and Notes without helper lines', () => {
  const minutes = () => screen.getByLabelText(new RegExp(DURATION_LABEL, 'i'))
  const place = () => screen.getByLabelText(/place/i)
  const notes = () => screen.getByLabelText(/notes/i)

  /** R23 removed exactly these two lines; nothing replaces them. */
  const REMOVED_HELPERS = [
    'Uses this place’s equipment.',
    'Optional, today only. Ongoing limits go in Settings.',
  ]

  /**
   * TASK-024 (AC-R024-07) migrates U28's helper-retention checks to the
   * approved removals: no helper line under Place or Notes, while each keeps
   * its label, control, the Notes placeholder and the minutes unit.
   */
  function expectFieldsWithoutHelpers() {
    for (const helper of REMOVED_HELPERS) {
      expect(screen.queryByText(helper)).not.toBeInTheDocument()
    }
    expect(screen.getByRole('main')).not.toHaveTextContent(/this place’s equipment|Ongoing limits/)
    expect(place()).toBeInTheDocument()
    expect(notes()).toHaveAttribute('placeholder', NOTES_PLACEHOLDER)
    expect(screen.getByText(DURATION_UNIT)).toBeInTheDocument()
  }

  it('says minutes in full beside the time, never min', () => {
    renderGenerate()

    const unit = screen.getByText(DURATION_UNIT)
    expect(DURATION_UNIT).toBe('minutes')
    expect(minutes().getAttribute('aria-describedby')).toContain(unit.id)
    expect(screen.queryByText('min')).not.toBeInTheDocument()
  })

  it('AC-R024-07 removes the Place and Notes helper lines and leaves no description wired to either field', () => {
    renderGenerate()

    expectFieldsWithoutHelpers()
    // The removed helpers took their description wiring with them (R23).
    expect(place()).not.toHaveAttribute('aria-describedby')
    expect(notes()).not.toHaveAttribute('aria-describedby')
    expect(place()).toHaveAccessibleName(/^Place/)
    expect(notes()).toHaveAccessibleName(/^Notes/)
  })

  it('shows no helpers on an empty time and empty notes, with no error before submit', async () => {
    const { user } = renderGenerate()

    await user.clear(minutes())
    expect(minutes()).toHaveValue(null)
    expect(notes()).toHaveValue('')
    expectFieldsWithoutHelpers()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says the time error on the field, with the unit still there and no helper returning', async () => {
    const { user, generation } = renderGenerate()

    await user.click(chipIn('Anchor', 'Upper body'))
    await user.clear(minutes())
    await user.click(cta())

    expect(generation.calls).toEqual([])
    expect(minutes()).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(/whole number of minutes/i)).toBeInTheDocument()
    expectFieldsWithoutHelpers()
  })

  it('sends a valid time as the minutes typed, and the chosen place', async () => {
    const { user, generation } = renderGenerate()

    await user.click(chipIn('Anchor', 'Upper body'))
    await user.clear(minutes())
    await user.type(minutes(), '30')
    await user.selectOptions(place(), GYM.id)
    expectFieldsWithoutHelpers()
    await user.click(cta())

    expect(generation.calls[0]).toMatchObject({ requested_duration_mins: 30, location_id: GYM.id })
  })

  it('keeps the notes limit with a note at the length limit, and sends it whole', async () => {
    const { user, generation } = renderGenerate()
    const note = 'Tight hamstrings. '.repeat(200).slice(0, NOTES_MAX_LENGTH)

    await user.click(chipIn('Anchor', 'Upper body'))
    fireEvent.change(notes(), { target: { value: note } })

    expect(notes()).toHaveValue(note)
    expect(notes()).toHaveAttribute('maxlength', String(NOTES_MAX_LENGTH))
    expectFieldsWithoutHelpers()
    await user.click(cta())

    expect(generation.calls[0]?.notes).toHaveLength(NOTES_MAX_LENGTH)
  })
})

describe('U29 — a recovery workout says briefly that it is lighter, and stays recovery', () => {
  // V4 TASK-006 (AC-V4-006-03): the Intensity's "Recovery works at 1 to 3,
  // so 7 is composed as 3." is removed; the Recovery note stays (U29).
  it('says it is lighter, and sends the recovery goal, requested intensity and focus unchanged', async () => {
    const { user, generation } = renderDraft()

    expect(dialogOpen()).toBe(false)
    await chooseRecovery(user)

    expect(screen.getByText(new RegExp(RECOVERY_NOTE))).toBeVisible()
    expect(RECOVERY_NOTE).toMatch(/lighter/i)
    expect(summaryItem('Goal')).toHaveTextContent(/^Goal\s*Balanced$/)
    expect(screen.queryByText(/works at|composed as/)).not.toBeInTheDocument()
    expect(screen.getByText(new RegExp(POWER_REFUSAL))).toBeVisible()

    await user.click(cta())

    expect(generation.calls[0]).toMatchObject({
      goal: 'active_recovery',
      focus: 'lower_body',
      // V4 TASK-007: Recovery's own start, not the history average.
      requested_intensity: INTENSITY_BY_GOAL.active_recovery.start,
    })
  })

  it('says the same on a suggested Recovery opened from its address', async () => {
    const { user, generation } = renderDraft({ entry: '/generate?recovery=1' })

    expect(focusControl().textContent).toBe('Lower body · Recovery')
    expect(screen.getByText(new RegExp(RECOVERY_NOTE))).toBeVisible()

    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ goal: 'active_recovery' })
  })

  it('drops the note when Recovery is switched off', async () => {
    const { user } = renderDraft()

    await chooseRecovery(user)
    expect(screen.getByText(new RegExp(RECOVERY_NOTE))).toBeVisible()
    await openFocus(user)
    await user.click(recovery())
    await chooseFocus(user, 'Lower body')

    expect(screen.queryByText(new RegExp(RECOVERY_NOTE))).not.toBeInTheDocument()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// TASK-024 (REQ-024; C51, G16; R06, R10, R11, R21, R23, R25; UAT #286) —
// Generate hierarchy, focus interaction and exact copy, carried onto Round 7
// by A3 TASK-119 (decisions 4 and 6 of 2026-11-13). Round 7's owners: the
// route's own Goal/Focus summary (`.clr-v4-program-summary`), whose Focus
// value is the Change focus disclosure, the Recovery chip apart from the four
// focuses inside the choices it opens, and the public Input/IconButton.
// Accepted gallery reference bec4454, ?state=screens.
//
// V4 TASK-006 (REQ-006; gallery clear-workout-v4 @ dbaacf3, UI-D03): the
// choices the Focus value opens are the shared Focus dialog (LoggingOverlay,
// `Close focus`), and Recovery offers no Power. The cases below that read the
// inline disclosure (its expanded state and controlled region) now read the
// dialog; what they prove about the interaction is otherwise unchanged.
// ─────────────────────────────────────────────────────────────────────────────

describe('TASK-024 — Generate hierarchy, focus interaction and exact copy', () => {
  const ROOT = resolve(import.meta.dirname, '../..')
  const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8')
  const ANCHOR_LABELS = ['Upper body', 'Lower body', 'Full body', 'Power']
  const header = () => screen.getByRole('main').querySelector<HTMLElement>('header')!
  const home = () => within(header()).getByRole('button', { name: HOME_BACK_LABEL })
  const summary = () => summaryItem('Goal').closest<HTMLElement>('.clr-v4-program-summary')!
  /** The Focus dialog's group of focuses (its fieldset, named by the legend). */
  const focusGroup = () => within(focusDialog()).getByRole('group')
  /** What the Focus control opens: the focuses and, apart from them, Recovery. */
  const choices = () => focusDialog()

  it('AC-C51-01 keeps Goal and Focus first with an interactive Focus value, Recovery inside its choices, the minutes unit, the Generate title and the icon-only Home back, and no Place or Notes helper', async () => {
    const { user } = renderDraft()

    // Generate title, the framed icon-only Back to Home in the header.
    expect(screen.getByRole('heading', { level: 1, name: GENERATE_TITLE })).toBeInTheDocument()
    expect(home()).toHaveTextContent('')
    // Goal and Focus lead the one card; the Focus value is the control.
    const card = formCard()
    expect(summary()).toBe(card.querySelector('.clr-stack')!.firstElementChild)
    expect(summary()).toContainElement(focusControl())
    expect(focusControl()).toHaveAccessibleName('Lower body, change focus')
    expect(focusControl().textContent).toBe('Lower body')
    expect(summaryLabel(FOCUS_TERM).nextElementSibling).toBe(focusControl())
    // Recovery is reached inside the Focus choices.
    expect(screen.queryByRole('button', { name: RECOVERY_LABEL })).not.toBeInTheDocument()
    await user.click(focusControl())
    expect(choices()).toContainElement(recovery())
    await user.click(within(focusDialog()).getByRole('button', { name: FOCUS_CLOSE_LABEL }))
    await waitFor(() => expect(dialogOpen()).toBe(false))
    // MINUTES in the Time available unit slot; no Place or Notes helper line.
    expect(screen.getByText(DURATION_UNIT)).toHaveClass('clr-field__unit')
    expect(screen.queryByText('Uses this place’s equipment.')).not.toBeInTheDocument()
    expect(screen.queryByText('Optional, today only. Ongoing limits go in Settings.')).not.toBeInTheDocument()
    expect(screen.getByLabelText(/notes/i)).toHaveAttribute('placeholder', NOTES_PLACEHOLDER)
  })

  it('AC-R024-01 Recovery is its own session toggle inside the focus choices, never a fifth focus value, and no detached or paired change action remains', async () => {
    const { user, generation, url } = renderDraft()

    expect(screen.getAllByRole('button', { name: ANY_CHANGE_FOCUS })).toEqual([focusControl()])
    expect(summaryItem('Focus')).toContainElement(focusControl())
    expect(formCard().querySelector('.clr-action-group')).toBeNull()

    await user.click(focusControl())
    const focuses = within(focusGroup()).getAllByRole('radio')
    expect(focuses.map((chip) => chip.textContent)).toEqual(ANCHOR_LABELS)
    // Inside the same dialog, but apart from the four focuses.
    expect(choices()).toContainElement(recovery())
    expect(focusGroup()).not.toContainElement(recovery())

    await user.click(recovery())

    // Recovery switched on, and the movement focus is still the recommended
    // one: two separate answers, neither replacing the other. V4 TASK-006: the
    // switch is committed with the focus chosen (here the same one).
    expect(recovery()).toHaveAttribute('aria-pressed', 'true')
    expect(dialogChoice('Lower body')).toHaveAttribute('aria-checked', 'true')
    await chooseFocus(user, 'Lower body')
    expect(focusLine()).toHaveTextContent(/^Focus\s*Lower body · Recovery$/)
    expect(focusControl().textContent).toBe('Lower body · Recovery')
    expect(intentFrom(url().slice(GENERATE_PATH.length))).toEqual({ override: null, recovery: true })

    // The closed summary keeps Recovery, and says so.
    expect(dialogOpen()).toBe(false)
    expect(screen.getByText(new RegExp(RECOVERY_NOTE))).toBeVisible()

    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ goal: 'active_recovery', focus: 'lower_body' })
  })

  // V4 TASK-006: the Focus value now opens a dialog (aria-haspopup) rather
  // than an inline disclosure (aria-expanded / aria-controls).
  it('AC-R024-02 Goal and Focus share the summary’s larger type, and the Focus value is a keyboard control that opens the Focus dialog, with its name', async () => {
    const { user, url } = renderDraft()

    const goalValue = summaryItem('Goal').querySelector('strong')!
    expect(goalValue).toHaveClass('clr-v4-program-value')
    expect(focusControl()).toHaveClass('clr-v4-focus-value')
    const css = read('src/ui/workout-experience-presentation.css')
    expect(css).toMatch(/\.clr-v4-program-summary \{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\);/)
    expect(css).toMatch(/\.clr-v4-program-value, \.clr-v4-program-summary \.clr-v4-focus-value \{[^}]*font-size:var\(--heading-h5-size\);/)
    expect(css).toMatch(/\.clr-v4-program-value, \.clr-v4-program-summary \.clr-v4-focus-value \{[^}]*font-weight:var\(--font-weight-bold\);/)
    // The change stays secondary: no frame, no button variant, a chevron cue.
    const control = focusControl()
    expect(control.tagName).toBe('BUTTON')
    expect(control).toHaveAttribute('type', 'button')
    expect(control).not.toHaveClass('clr-btn')
    expect(control).toHaveClass('clr-text-action')
    expect(read('src/design-system/css/foundation.css')).toMatch(/\.clr-text-action::after \{ content: '›';/)

    // Keyboard: Tab reaches it, Enter opens the dialog on its Close focus X,
    // a focus is chosen from the keyboard, and Space reopens it.
    control.focus()
    expect(control).toHaveFocus()
    expect(control).toHaveAttribute('aria-haspopup', 'dialog')
    expect(control).not.toHaveAttribute('aria-controls')
    await user.keyboard('{Enter}')
    expect(focusDialog()).toContainElement(focusGroup())
    expect(within(focusDialog()).getByRole('button', { name: FOCUS_CLOSE_LABEL })).toHaveFocus()
    await user.tab()
    // The radio group is one Tab stop, on its checked focus.
    expect(dialogChoice('Lower body')).toHaveFocus()
    dialogChoice('Upper body').focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(dialogOpen()).toBe(false))
    expect(focusControl()).toHaveAccessibleName('Upper body, change focus')
    expect(focusControl().textContent).toBe('Upper body')
    expect(focusControl()).toHaveFocus()
    expect(focusLine()).toHaveTextContent(OVERRIDE_SCOPE)
    expect(url()).toBe('/generate?override=upper_body')
    await user.keyboard(' ')
    expect(focusDialog()).toBeInTheDocument()
    await user.click(within(focusDialog()).getByRole('button', { name: OVERRIDE_CANCEL_LABEL }))
    await waitFor(() => expect(dialogOpen()).toBe(false))
    expect(focusControl()).toHaveAccessibleName('Lower body, change focus')
    expect(focusControl().textContent).toBe('Lower body')
    expect(url()).toBe('/generate')
  })

  it('AC-R024-03 the minutes unit is the public Input unit end cap fitted by the shared contract, with nothing Generate-specific sizing it', () => {
    renderGenerate()

    const unit = screen.getByText(DURATION_UNIT)
    expect(unit).toHaveClass('clr-field__unit')
    expect(unit.parentElement).toHaveClass('clr-field')
    expect(unit).not.toHaveAttribute('style')
    expect(screen.getByLabelText(new RegExp(DURATION_LABEL, 'i')).getAttribute('aria-describedby')).toContain(unit.id)
    // The shared correction owns the fit; Generate and its recipe add none.
    expect(read('src/styles/fields.css')).toMatch(/\.clr-field > \.clr-field__unit \{\s*flex: 0 0 auto;\s*white-space: nowrap;\s*\}/)
    expect(read('src/app/Generate.tsx')).not.toMatch(/clr-field__unit|minWidth|min-width/)
    expect(read('src/ui/workout-experience-presentation.css')).not.toMatch(/clr-field/)
  })

  it('AC-R024-04 the page title is Generate, and the generation action keeps its name', () => {
    renderGenerate()

    // Every Screen the route draws carries the one title. Four since V4 REQ-005
    // removed the Goal correction state: loading, error, no places and the form.
    expect([...read('src/app/Generate.tsx').matchAll(/<Screen\s+title="([^"]*)"/g)].map((match) => match[1])).toEqual(
      Array(4).fill(GENERATE_TITLE),
    )
    expect(screen.getByRole('heading', { level: 1 })).toHaveAccessibleName('Generate')
    expect(screen.queryByRole('heading', { name: /Generate Workout/i })).not.toBeInTheDocument()
    expect(document.title).toMatch(/^Generate · /)
    expect(cta()).toHaveAccessibleName(GENERATE_ACTION_LABEL)
    expect(cta()).toHaveTextContent('Generate workout')
  })

  it('AC-R024-05 Back is the shared framed icon-only control named Home, and it goes Home', async () => {
    const { user, url } = renderDraft()

    const back = home()
    // Framed (#286): the chamfered button frame, not the unframed quiet treatment.
    expect(back).toHaveClass('clr-chamfer', 'clr-btn')
    expect(back).not.toHaveClass('clr-btn--quiet')
    expect(back).toHaveTextContent('')
    expect(back.querySelector('svg')).not.toBeNull()
    // No arrow-plus-HOME label, quiet or otherwise, anywhere in the header.
    expect(within(header()).queryByText(/^home$/i)).not.toBeInTheDocument()

    await user.click(back)
    await waitFor(() => expect(url()).toBe('/'))
  })

  it('AC-R024-06 a first workout opens as a normal session: Recovery is offered unselected and recommended nowhere, and can still be chosen', async () => {
    const first = renderGenerate({ history: [] })

    expect(recovery()).toHaveAttribute('aria-pressed', 'false')
    expect(recovery()).toBeEnabled()
    expect(screen.queryByText(new RegExp(RECOVERY_NOTE))).not.toBeInTheDocument()
    expect(screen.getByRole('main')).not.toHaveTextContent(/recommended|suggested/i)
    await first.user.click(chipIn('Anchor', 'Full body'))
    await first.user.click(cta())
    expect(first.generation.calls[0]).toMatchObject({ goal: 'balanced', focus: 'full_body' })
    first.unmount()

    // Nothing bans it: the athlete may still choose a Recovery first workout.
    const chosen = renderGenerate({ history: [] })
    await chosen.user.click(recovery())
    await chosen.user.click(chipIn('Anchor', 'Full body'))
    expect(recovery()).toHaveAttribute('aria-pressed', 'true')
    await chosen.user.click(cta())
    expect(chosen.generation.calls[0]).toMatchObject({ goal: 'active_recovery', focus: 'full_body' })
  })

  it('AC-R024-08 #286 is kept: a first workout requires one of four Anchors; history shows its Focus collapsed with the choices behind it, a different one for this workout only; the stored Goal; Intensity 1–10', async () => {
    const first = renderGenerate({ goal: 'balanced', history: [] })
    expect(within(group('Anchor')).getAllByRole('button').map((chip) => chip.textContent)).toEqual(ANCHOR_LABELS)
    expect(cta()).toBeDisabled()
    expect(summaryItem('Goal')).toHaveTextContent(/^Goal\s*Balanced$/)
    expect(screen.queryByRole('link', { name: 'Change in Settings' })).not.toBeInTheDocument()
    expect(slider()).toHaveAttribute('min', '1')
    expect(slider()).toHaveAttribute('max', '10')
    await first.user.click(chipIn('Anchor', 'Power'))
    expect(cta()).toBeEnabled()
    first.unmount()

    const returning = renderDraft()
    // Collapsed: the Focus and its control, no choices until asked (V4: in the Focus dialog).
    expect(dialogOpen()).toBe(false)
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Anchor' })).not.toBeInTheDocument()
    expect(screen.queryByText(LOWER_BODY_REASON)).not.toBeInTheDocument()
    expect(summaryItem('Goal')).toHaveTextContent(/^Goal\s*Balanced$/)
    await chooseFocus(returning.user, 'Full body')
    expect(focusLine()).toHaveTextContent(new RegExp(`^Focus\\s*Full body\\s*${OVERRIDE_SCOPE}$`))
    expect(focusControl().textContent).toBe('Full body')
    expect(slider()).toHaveAttribute('max', '10')
    await returning.user.click(cta())
    // V4 TASK-007: the program's start, not the history average.
    expect(returning.generation.calls[0]).toMatchObject({ goal: 'balanced', focus: 'full_body', requested_intensity: PROGRAM_START })
    expect(returning.userData.preferenceWrites).toEqual([])
  })

  it('AC-C51-01 the accepted gallery state ?state=screens draws Generate’s own Back, Goal/Focus summary, focus choices with Recovery and fields, and sends nothing', { timeout: HEAVY }, async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/gallery/refinements?state=screens']}>
        <GalleryRefinements />
      </MemoryRouter>,
    )
    const state = document.querySelector<HTMLElement>('[data-refinement-state="screens"]')!
    expect(state).not.toBeNull()
    const scene = within(state)
    // Round 7's screens state is composed from the same parts (bec4454): its
    // Generate card is titled by a label, its Back is the framed icon-only
    // IconButton (named “Back to Home” there), the goal is said above the
    // Focus value, which is the control that opens the choices.
    const card = scene.getByText(GENERATE_TITLE, { selector: '.label' }).closest<HTMLElement>('.clr-card')!
    expect(within(card).getByRole('button', { name: `Back to ${HOME_BACK_LABEL}` })).toHaveClass('clr-chamfer', 'clr-btn')
    expect(within(card).getByRole('button', { name: `Back to ${HOME_BACK_LABEL}` })).toHaveTextContent('')
    const control = within(card).getByRole('button', { name: 'Upper body' })
    const goal = within(card).getByText('Build strength')
    expect(goal.parentElement).toContainElement(control)
    expect(goal.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(scene.queryByRole('button', { name: RECOVERY_LABEL })).not.toBeInTheDocument()

    await user.click(control)
    const dialog = await screen.findByRole('dialog', { name: FOCUS_TERM })
    const focuses = within(dialog).getByRole('group', { name: FOCUS_TERM })
    // The state lists Recovery as a fourth Focus choice and no Power: the route
    // keeps Recovery a session toggle apart from the four (R10.1, AC-R024-01).
    expect(within(focuses).getAllByRole('radio')).toEqual(
      ['Upper body', 'Lower body', 'Full body', 'Recovery'].map((label) => within(focuses).getByRole('radio', { name: label })),
    )
    expect(within(focuses).getByRole('radio', { name: 'Upper body' })).toBeChecked()

    // Fields without helpers, the minutes unit through the public Input.
    expect(scene.getByText('MINUTES')).toHaveClass('clr-field__unit')
    expect(state).not.toHaveTextContent(/this place’s equipment|Ongoing limits/)
    expect(scene.getByRole('button', { name: GENERATE_ACTION_LABEL })).toBeEnabled()

    // Owner decision 4 (2026-11-18): once chosen and closed, Recovery stays in view.
    await user.click(within(focuses).getByRole('radio', { name: 'Recovery' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: FOCUS_TERM })).not.toBeInTheDocument())
    expect(within(card).getByRole('button', { name: 'Recovery' })).toBeVisible()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// A3 TASK-119 — owner decision 4 of 2026-11-18 ("P1. Recommendations fine.",
// answering Q-005): with a recommended Focus, closing Change focus keeps the
// Recovery chip, with its note, in view while Recovery is on.
//
// V4 TASK-006 (UI-D03): Recovery is chosen in the Focus dialog, so the closed
// card carries no Recovery chip; a committed Recovery stays in view in the
// Focus value itself (`Lower body · Recovery`, as the accepted gallery draws
// it) and in its note, and is turned off in the dialog.
// ─────────────────────────────────────────────────────────────────────────────

describe('TASK-119 — a committed Recovery stays in view (owner decision 4, 2026-11-18; V4 UI-D03)', () => {
  const note = () => screen.getByText(`${RECOVERY_NOTE} ${POWER_REFUSAL}`)
  const follows = (first: Node, second: Node) =>
    (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

  it('TASK-AC-8C58C464BAD0 with a recommended Focus, Recovery committed and the Focus dialog closed, Recovery and its note stay visible', async () => {
    const { user, generation, url } = renderDraft()

    // A recommended Focus, closed: Recovery is off and waits inside the dialog.
    expect(focusLine()).toHaveTextContent(/^Focus\s*Lower body$/)
    expect(dialogOpen()).toBe(false)
    expect(screen.queryByRole('button', { name: RECOVERY_LABEL })).not.toBeInTheDocument()

    await chooseRecovery(user)

    // Closed again: Recovery is said in the Focus value, its note beneath.
    expect(dialogOpen()).toBe(false)
    expect(screen.queryByRole('button', { name: RECOVERY_LABEL })).not.toBeInTheDocument()
    expect(focusControl().textContent).toBe('Lower body · Recovery')
    expect(focusControl()).toHaveAccessibleName('Lower body · Recovery, change focus')
    expect(formCard()).toContainElement(note())
    expect(note()).toBeVisible()
    expect(follows(summaryItem('Focus'), note())).toBe(true)
    // Still the recommended Focus, for this workout a Recovery session.
    expect(screen.queryByText(OVERRIDE_SCOPE)).not.toBeInTheDocument()
    expect(url()).toBe('/generate?recovery=1')

    await user.click(cta())
    expect(generation.calls).toHaveLength(1)
    // V4 TASK-007: Recovery's own start, not the history average.
    expect(generation.calls[0]).toMatchObject({ goal: 'active_recovery', focus: 'lower_body', requested_intensity: INTENSITY_BY_GOAL.active_recovery.start })
  })

  it('TASK-AC-8C58C464BAD0 a Recovery restored from its address stays in view, and turning it off in the dialog leaves the plain summary', async () => {
    const { user, generation, url } = renderDraft({ entry: '/generate?recovery=1' })

    // Opened from its address: collapsed, Recovery said in the summary.
    expect(dialogOpen()).toBe(false)
    expect(focusControl().textContent).toBe('Lower body · Recovery')
    expect(note()).toBeVisible()

    // Off from the dialog: the mark and its note go together.
    await openFocus(user)
    expect(recovery()).toHaveAttribute('aria-pressed', 'true')
    await user.click(recovery())
    await chooseFocus(user, 'Lower body')
    expect(focusControl().textContent).toBe('Lower body')
    expect(screen.queryByText(new RegExp(RECOVERY_NOTE))).not.toBeInTheDocument()
    expect(url()).toBe('/generate')

    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ goal: 'balanced', focus: 'lower_body' })
  })
})
