/**
 * V4 TASK-006 (#770; REQ-006, AC-V4-006-01 … 05; JOURNEY-003, ENTRY-004 and
 * ENTRY-005) — Generate's Focus, Recovery, Anchor and Intensity on the real
 * `/generate` route, through to the `/review` it hands the workout to.
 *
 * Presentation authority: gallery clear-workout-v4 @ dbaacf3 state UI-D03
 * (`/gallery/workout-v4?state=generate&view=proposed`, returning and first
 * variants), reconciled against the delivered TASK-024 interaction
 * (REQ-024 / AC-R024-08):
 *
 *   * a returning athlete's existing interactive Focus value opens the shared
 *     focused dialog (`LoggingOverlay`, X named `Close focus`); Normal offers
 *     the four focuses and Recovery only the three body focuses; a choice
 *     commits focus and mode together, and closing cancels a mode switch that
 *     was not committed;
 *   * a first or no-history athlete chooses the Anchor before Generate workout
 *     is enabled, and a returning athlete keeps the collapsed recommendation
 *     with a one-workout override;
 *   * Intensity is the 1–10 slider titled Intensity with its value text and no
 *     helper of any kind; Place, Time available and Notes stay;
 *   * what is displayed is what is sent (TASK-005's request contract: Recovery
 *     is the `active_recovery` wire goal, Power never carries it), and Review
 *     shows the same focus and recovery; older records stay readable;
 *   * focus moves to Close focus on open and back to the Focus value on close,
 *     and a failed run keeps the athlete on `/generate` with their inputs.
 *
 * The generation client is the existing test double: nothing is metered.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import type { GenerationInput } from '../data/generation'
import { Constants } from '../data/database.types'
import * as generationForm from '../state/generation-form'
import {
  ANCHORS,
  draftFromRequest,
  initialDraft,
  intentFrom,
  requestFrom,
  withAnchor,
  withOverride,
  withRecovery,
  type FocusHistory,
} from '../state/generation-form'
import { historyQueryKey } from '../state/history-queries'
import { QueryClient } from '../state/query'
import { reviewBriefing } from '../state/review'
import { isOk } from '../state/errors'
import type { SessionAcceptance, WorkoutSessionRow } from '../state/schemas'
import { sessionAcceptanceSchema } from '../state/schemas'
import { suggestionDay } from '../state/session-suggestion'
import { locationsQueryKey, profileQueryKey } from '../state/user-queries'
import { makeGenerationError, makeSessionAcceptance, makeSessionRow } from '../test/factories'
import { createFakeGenerationClient, type FakeGenerationClient } from '../test/generation-double'
import { AppProviders, signedIn } from '../test/render'
import {
  createFakeUserDataClient,
  FIXTURE_USER_ID,
  fixtureLocation,
  onboardedProfile,
} from '../test/user-data-double'
import {
  FOCUS_CLOSE_LABEL,
  FOCUS_TITLE,
  OVERRIDE_SCOPE,
  RECOVERY_FOCUS_TITLE,
  RECOVERY_LABEL,
} from './Generate'
import { createTestRouter } from './router'

const ROOT = resolve(import.meta.dirname, '../..')
const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8')

/** Route- and dialog-heavy cases: CI runs about 2x slower. */
const HEAVY = 30_000

const NORMAL_FOCUSES = ['Upper body', 'Lower body', 'Full body', 'Power']
const RECOVERY_FOCUSES = ['Upper body', 'Lower body', 'Full body']

const GYM = fixtureLocation({
  id: '00000000-0000-4000-8000-000000000611',
  name: 'Building gym',
  tier: 'full',
  is_default: false,
})

function daysAgo(days: number): string {
  const [year, month, date] = suggestionDay().split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, date - days)).toISOString().slice(0, 10)
}

function completed(index: number, daysBack: number, overrides: Partial<WorkoutSessionRow> = {}) {
  const day = daysAgo(daysBack)
  return makeSessionRow({
    id: `c600000${index}-0000-4000-8000-000000000000`,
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

/** Upper body twice this week, lower body 16 days back: Lower body is recommended. */
const LOWER_DUE = () => [completed(1, 1), completed(2, 3), completed(3, 16, { session_focus: 'lower_body' })]
/** The other three this week and Power 16 days back: Power is recommended. */
const POWER_DUE = () => [
  completed(1, 1),
  completed(2, 2, { session_focus: 'lower_body' }),
  completed(3, 3, { session_focus: 'full_body' }),
  completed(4, 16, { session_focus: 'power' }),
]

/** `/generate` on a router the test holds, with the existing generation double. */
function renderRoute({
  entry = '/generate',
  history = LOWER_DUE(),
}: { entry?: string; history?: readonly WorkoutSessionRow[] } = {}) {
  const cache = new QueryClient()
  cache.setData(profileQueryKey(FIXTURE_USER_ID), onboardedProfile({ goal_preset: 'hypertrophy' }))
  cache.setData(locationsQueryKey(FIXTURE_USER_ID), [fixtureLocation(), GYM])
  cache.setData(historyQueryKey(FIXTURE_USER_ID, 1), { sessions: [...history], hasMore: false })
  const generation = createFakeGenerationClient()
  const userData = createFakeUserDataClient()
  const router = createTestRouter([entry])
  const rendered = render(
    <AppProviders {...signedIn({ queryClient: cache, generation, userData })}>
      <RouterProvider router={router} />
    </AppProviders>,
  )
  const url = () => `${router.state.location.pathname}${router.state.location.search}`
  return { ...rendered, generation, userData, router, url, user: userEvent.setup() }
}

// ── Readers ──────────────────────────────────────────────────────────────────

const main = () => screen.getByRole('main')
const card = () => main().querySelector<HTMLElement>('.clr-card')!
const cta = () => screen.getByRole('button', { name: 'Generate workout' })
const slider = () => screen.getByRole('slider')
/** The existing interactive Focus value: named for what it shows, then what it does. */
const focusValue = () => screen.getByRole('button', { name: /, change focus$/ })
const focusItem = () =>
  screen.getByText('Focus', { selector: '.clr-v4-program-summary span' }).parentElement!
const goalItem = () =>
  screen.getByText('Goal', { selector: '.clr-v4-program-summary span' }).parentElement!
const dialog = (name: string = FOCUS_TITLE) => screen.getByRole('dialog', { name })
const openDialog = () => screen.queryByRole('dialog')
const radios = (name: string = FOCUS_TITLE) =>
  within(dialog(name)).getAllByRole('radio').map((radio) => radio.textContent)
const choice = (label: string, name: string = FOCUS_TITLE) =>
  within(dialog(name)).getByRole('radio', { name: new RegExp(`^${label}`) })
const recoveryToggle = (name?: string) =>
  within(dialog(name ?? (openDialog()?.getAttribute('aria-label') ?? FOCUS_TITLE))).getByRole(
    'button',
    { name: RECOVERY_LABEL },
  )
const anchorGroup = () => screen.getByRole('group', { name: 'Anchor' })
const anchorChip = (label: string) =>
  within(anchorGroup()).getByRole('button', { name: new RegExp(`^${label}`) })

/** Review's Overview reading for a term (`Anchor`, `Goal`, `Intensity`). */
function reviewFact(term: string): string {
  const facts = screen.getByRole('main').querySelector('dl[aria-label="Workout facts"]')!
  const row = [...facts.querySelectorAll('.clr-summary-fact')].find(
    (fact) => fact.querySelector('dt')?.textContent?.trim() === term,
  )
  return row?.querySelector('dd')?.textContent?.trim() ?? ''
}

/** The acceptance the double answers with: the request's own intent. */
function acceptanceFor(input: GenerationInput, title: string): SessionAcceptance {
  return makeSessionAcceptance({
    goal_preset: input.goal,
    session_focus: input.focus,
    requested_intensity: input.requested_intensity,
    effective_intensity: input.requested_intensity,
    requested_duration_mins: input.requested_duration_mins,
    effective_duration_target_mins: input.requested_duration_mins,
    location_id: input.location_id,
    is_deload: input.deload,
    workout: { ...makeSessionAcceptance().workout, title },
  })
}

async function answer(generation: FakeGenerationClient, title: string) {
  const input = generation.calls[generation.calls.length - generation.outstanding]
  await act(async () => {
    generation.succeed({ acceptance: acceptanceFor(input, title) })
  })
}

// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-006-01 — the Focus value opens the shared focused dialog', () => {
  it('is the one interactive Focus value, with no detached Change focus and no Recovery control on the card', () => {
    renderRoute()

    expect(focusItem()).toContainElement(focusValue())
    expect(focusValue()).toHaveAccessibleName('Lower body, change focus')
    expect(focusValue().textContent).toBe('Lower body')
    expect(focusValue()).toHaveClass('clr-text-action', 'clr-v4-focus-value')
    expect(focusValue()).toHaveAttribute('aria-haspopup', 'dialog')
    // One control changes the focus, and it is the value itself.
    expect(screen.getAllByRole('button', { name: /change focus/i })).toEqual([focusValue()])
    expect(main().querySelector('.clr-action-group--paired-labels')).toBeNull()
    // Recovery is chosen inside the dialog, never on the closed card.
    expect(screen.queryByRole('button', { name: RECOVERY_LABEL })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Anchor' })).not.toBeInTheDocument()
    expect(openDialog()).toBeNull()
  })

  it('opens the shared LoggingOverlay named Focus, its X named Close focus, offering the four focuses in Normal', { timeout: HEAVY }, async () => {
    const { user } = renderRoute()

    await user.click(focusValue())

    const focus = dialog()
    expect(focus).toHaveClass('clr-dialog', 'clr-logging-overlay')
    expect(within(focus).getByRole('button', { name: FOCUS_CLOSE_LABEL })).toBeInTheDocument()
    expect(within(focus).queryByRole('button', { name: 'Close log' })).not.toBeInTheDocument()
    expect(radios()).toEqual(NORMAL_FOCUSES)
    expect(choice('Lower body')).toHaveAttribute('aria-checked', 'true')
    expect(recoveryToggle()).toHaveAttribute('aria-pressed', 'false')
  })

  it('offers Recovery only Upper, Lower and Full body, and commits focus and mode together on a choice', { timeout: HEAVY }, async () => {
    const { user, url, generation } = renderRoute()

    await user.click(focusValue())
    await user.click(recoveryToggle())

    // Switched, not yet committed: the dialog says Recovery, the card does not.
    expect(dialog(RECOVERY_FOCUS_TITLE)).toBeInTheDocument()
    expect(radios(RECOVERY_FOCUS_TITLE)).toEqual(RECOVERY_FOCUSES)
    expect(within(dialog(RECOVERY_FOCUS_TITLE)).queryByRole('radio', { name: /Power/ })).toBeNull()
    expect(recoveryToggle(RECOVERY_FOCUS_TITLE)).toHaveAttribute('aria-pressed', 'true')
    expect(focusValue().textContent).toBe('Lower body')
    expect(url()).toBe('/generate')

    await user.click(choice('Lower body', RECOVERY_FOCUS_TITLE))

    await waitFor(() => expect(openDialog()).toBeNull())
    expect(focusValue().textContent).toBe('Lower body · Recovery')
    expect(focusValue()).toHaveAccessibleName('Lower body · Recovery, change focus')
    expect(focusItem()).not.toHaveTextContent(OVERRIDE_SCOPE)
    expect(url()).toBe('/generate?recovery=1')

    await user.click(cta())
    expect(generation.calls).toHaveLength(1)
    expect(generation.calls[0]).toMatchObject({ goal: 'active_recovery', focus: 'lower_body' })
  })

  it.each([
    ['its Close focus X', () => within(dialog(RECOVERY_FOCUS_TITLE)).getByRole('button', { name: FOCUS_CLOSE_LABEL })],
  ])('cancels an uncommitted switch when closed by %s, and reopens on the committed mode', { timeout: HEAVY }, async (_, close) => {
    const { user, url, generation } = renderRoute()

    await user.click(focusValue())
    await user.click(recoveryToggle())
    await user.click(close())

    await waitFor(() => expect(openDialog()).toBeNull())
    expect(focusValue().textContent).toBe('Lower body')
    expect(url()).toBe('/generate')

    await user.click(focusValue())
    expect(dialog(FOCUS_TITLE)).toBeInTheDocument()
    expect(recoveryToggle(FOCUS_TITLE)).toHaveAttribute('aria-pressed', 'false')
    expect(radios()).toEqual(NORMAL_FOCUSES)
    await user.click(within(dialog()).getByRole('button', { name: FOCUS_CLOSE_LABEL }))
    await waitFor(() => expect(openDialog()).toBeNull())

    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ goal: 'balanced', focus: 'lower_body' })
  })

  // jsdom has no Escape-to-cancel; the native `cancel` Escape raises is sent
  // directly here, and the real key is pressed in e2e/v4/task-006-generate.spec.ts.
  it('cancels an uncommitted switch on Escape (the native cancel) too', { timeout: HEAVY }, async () => {
    const { user, url } = renderRoute()

    await user.click(focusValue())
    await user.click(recoveryToggle())
    fireEvent(dialog(RECOVERY_FOCUS_TITLE), new Event('cancel', { cancelable: true }))

    await waitFor(() => expect(openDialog()).toBeNull())
    expect(focusValue().textContent).toBe('Lower body')
    expect(url()).toBe('/generate')
  })

  it('switches a committed Recovery back to Normal only through a choice', { timeout: HEAVY }, async () => {
    const { user, url, generation } = renderRoute({ entry: '/generate?recovery=1' })

    expect(focusValue().textContent).toBe('Lower body · Recovery')
    await user.click(focusValue())
    expect(dialog(RECOVERY_FOCUS_TITLE)).toBeInTheDocument()
    expect(recoveryToggle(RECOVERY_FOCUS_TITLE)).toHaveAttribute('aria-pressed', 'true')
    await user.click(recoveryToggle(RECOVERY_FOCUS_TITLE))
    expect(radios(FOCUS_TITLE)).toEqual(NORMAL_FOCUSES)
    await user.click(choice('Power'))

    await waitFor(() => expect(openDialog()).toBeNull())
    expect(focusValue().textContent).toBe('Power')
    expect(focusItem()).toHaveTextContent(OVERRIDE_SCOPE)
    expect(url()).toBe('/generate?override=power')
    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ goal: 'balanced', focus: 'power' })
  })

  it('never makes a Power-Recovery workout: a recommended Power is not offered under Recovery', { timeout: HEAVY }, async () => {
    const { user, generation } = renderRoute({ history: POWER_DUE() })

    expect(focusValue().textContent).toBe('Power')
    await user.click(focusValue())
    await user.click(recoveryToggle())
    expect(radios(RECOVERY_FOCUS_TITLE)).toEqual(RECOVERY_FOCUSES)
    expect(within(dialog(RECOVERY_FOCUS_TITLE)).queryByRole('radio', { checked: true })).toBeNull()

    await user.click(choice('Full body', RECOVERY_FOCUS_TITLE))
    await waitFor(() => expect(openDialog()).toBeNull())
    expect(focusValue().textContent).toBe('Full body · Recovery')
    expect(focusItem()).toHaveTextContent(OVERRIDE_SCOPE)

    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ goal: 'active_recovery', focus: 'full_body' })
  })

  it('reuses the shared owners and tokens, and names no detached control or chooser of its own', () => {
    const source = read('src/app/Generate.tsx')
    expect(source).toMatch(/from '\.\.\/ui\/logging-overlay'/)
    expect(source).toMatch(/closeLabel=\{FOCUS_CLOSE_LABEL\}/)
    expect(source).toMatch(/from '\.\/Screen'/)
    expect(source).toMatch(/from '\.\.\/ui\/card'/)
    expect(source).toMatch(/ChoiceGroup/)
    expect(source).toMatch(/IntensitySlider/)
    expect(source).not.toMatch(/CHANGE_FOCUS_LABEL\}<\/Button>/)
  })
})

describe('AC-V4-006-02 — first workout Anchor; returning recommendation and one-workout override', () => {
  it.each([
    ['nothing completed', () => [] as WorkoutSessionRow[]],
    ['history 30 days old', () => [completed(1, 30)]],
  ])('requires an explicit Anchor with %s before Generate workout is enabled', async (_, history) => {
    const { user, generation } = renderRoute({ history: history() })

    expect(within(anchorGroup()).getAllByRole('button').map((chip) => chip.textContent)).toEqual(NORMAL_FOCUSES)
    for (const chip of within(anchorGroup()).getAllByRole('button')) {
      expect(chip).toHaveAttribute('aria-pressed', 'false')
    }
    expect(screen.queryByRole('button', { name: /change focus/i })).not.toBeInTheDocument()
    expect(cta()).toBeDisabled()

    await user.click(anchorChip('Full body'))
    expect(cta()).toBeEnabled()
    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ goal: 'balanced', focus: 'full_body' })
  })

  it('offers a first Recovery workout only the three body Anchors', async () => {
    const { user, generation } = renderRoute({ history: [] })

    await user.click(anchorChip('Power'))
    await user.click(screen.getByRole('button', { name: RECOVERY_LABEL }))

    expect(screen.getByRole('button', { name: RECOVERY_LABEL })).toHaveAttribute('aria-pressed', 'true')
    expect(within(anchorGroup()).getAllByRole('button').map((chip) => chip.textContent)).toEqual(RECOVERY_FOCUSES)
    expect(cta()).toBeDisabled()

    await user.click(anchorChip('Upper body'))
    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ goal: 'active_recovery', focus: 'upper_body' })
  })

  it('shows a returning athlete the recommended Focus collapsed, and a different one for this workout only', { timeout: HEAVY }, async () => {
    const { user, url, generation, userData } = renderRoute()

    expect(goalItem()).toHaveTextContent(/^Goal\s*Balanced$/)
    expect(focusItem()).toHaveTextContent(/^Focus\s*Lower body$/)
    expect(openDialog()).toBeNull()

    await user.click(focusValue())
    await user.click(choice('Upper body'))
    await waitFor(() => expect(openDialog()).toBeNull())

    expect(focusItem()).toHaveTextContent(new RegExp(`^Focus\\s*Upper body\\s*${OVERRIDE_SCOPE}$`))
    expect(url()).toBe('/generate?override=upper_body')

    // Choosing the recommended Focus again is the recommendation, not an override.
    await user.click(focusValue())
    await user.click(choice('Lower body'))
    await waitFor(() => expect(openDialog()).toBeNull())
    expect(focusItem()).toHaveTextContent(/^Focus\s*Lower body$/)
    expect(url()).toBe('/generate')

    await user.click(focusValue())
    await user.click(choice('Full body'))
    await waitFor(() => expect(openDialog()).toBeNull())
    await user.click(cta())
    expect(generation.calls[0]).toMatchObject({ goal: 'balanced', focus: 'full_body' })
    expect(userData.preferenceWrites).toEqual([])
    expect(userData.onboardingCalls).toEqual([])
  })
})

describe('AC-V4-006-03 — Intensity, Place, Time available and Notes', () => {
  function expectBareIntensity() {
    const control = slider()
    expect(control).toHaveAccessibleName(/^Intensity/)
    expect(control).toHaveAttribute('min', '1')
    expect(control).toHaveAttribute('max', '10')
    expect(control).toHaveAttribute('aria-valuetext', `${(control as HTMLInputElement).value} of 10`)
    expect(control).not.toHaveAttribute('aria-describedby')
    // The slider's own block is the label, its value readout and the control,
    // and the next thing in the card is the Place field: nothing describes it.
    const block = control.parentElement!
    expect([...block.children].map((child) => child.tagName)).toEqual(['LABEL', 'INPUT'])
    expect(block.nextElementSibling).toContainElement(screen.getByRole('combobox', { name: /^Place/ }))
    expect(main()).not.toHaveTextContent(/works at|composed as|conditioning|what changed|before|after/i)
  }

  it('is the existing 1–10 slider titled Intensity, with its value text and no helper, Normal or Recovery', { timeout: HEAVY }, async () => {
    const { user } = renderRoute()

    expectBareIntensity()
    fireEvent.change(slider(), { target: { value: '9' } })
    expect(slider()).toHaveAttribute('aria-valuetext', '9 of 10')
    expectBareIntensity()

    await user.click(focusValue())
    await user.click(recoveryToggle())
    await user.click(choice('Lower body', RECOVERY_FOCUS_TITLE))
    await waitFor(() => expect(openDialog()).toBeNull())
    expectBareIntensity()
  })

  it('keeps Place, Time available and Notes', () => {
    renderRoute()

    expect(screen.getByRole('combobox', { name: /^Place/ })).toBeInTheDocument()
    expect(screen.getByLabelText(/time available/i)).toHaveValue(45)
    expect(screen.getByLabelText(/notes/i)).toHaveValue('')
    expect(card()).toContainElement(slider())
  })

  it('removes the obsolete intensity-description code with its text', () => {
    expect('intensityNote' in generationForm).toBe(false)
    expect(read('src/app/Generate.tsx')).not.toMatch(/intensityNote|intensityHint|intensityNoted/)
    expect(read('src/state/generation-form.ts')).not.toMatch(/works at|is composed as/)
  })
})

describe('AC-V4-006-04 — what is displayed is what is sent, and what Review shows', () => {
  it('sends the displayed focus, recovery, intensity, place, time and notes, and Review shows the same focus and recovery', { timeout: HEAVY }, async () => {
    const { user, generation, router } = renderRoute()

    await user.click(focusValue())
    await user.click(recoveryToggle())
    await user.click(choice('Lower body', RECOVERY_FOCUS_TITLE))
    await waitFor(() => expect(openDialog()).toBeNull())
    fireEvent.change(slider(), { target: { value: '6' } })
    await user.selectOptions(screen.getByRole('combobox', { name: /^Place/ }), GYM.id)
    await user.clear(screen.getByLabelText(/time available/i))
    await user.type(screen.getByLabelText(/time available/i), '35')
    await user.type(screen.getByLabelText(/notes/i), 'Tight hamstrings today.')

    const shownFocus = focusValue().textContent
    expect(shownFocus).toBe('Lower body · Recovery')
    await user.click(cta())

    expect(generation.calls).toEqual([
      {
        goal: 'active_recovery',
        focus: 'lower_body',
        requested_intensity: 6,
        requested_duration_mins: 35,
        location_id: GYM.id,
        notes: 'Tight hamstrings today.',
        deload: false,
      },
    ])

    await answer(generation, 'Recovery lower body')
    expect(await screen.findByRole('heading', { level: 1, name: 'Recovery lower body' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/review')
    expect(reviewFact('Anchor')).toBe('Lower body')
    expect(reviewFact('Goal')).toBe('Active recovery')
    expect(reviewFact('Intensity')).toBe('6')
  })

  it('shows a Normal workout on Review as the Balanced program with the displayed focus', { timeout: HEAVY }, async () => {
    const { user, generation } = renderRoute()

    await user.click(focusValue())
    await user.click(choice('Power'))
    await waitFor(() => expect(openDialog()).toBeNull())
    await user.click(cta())

    expect(generation.calls[0]).toMatchObject({ goal: 'balanced', focus: 'power' })
    await answer(generation, 'Power session')
    expect(await screen.findByRole('heading', { level: 1, name: 'Power session' })).toBeInTheDocument()
    expect(reviewFact('Anchor')).toBe('Power')
    expect(reviewFact('Goal')).toBe('Balanced')
  })

  it('never builds a Power request carrying recovery mode, however the draft is reached', () => {
    const histories: FocusHistory[] = [
      { status: 'no-completed-history' },
      { status: 'stale-history' },
      { status: 'history-error' },
      ...ANCHORS.map((anchor) => ({
        status: 'recommended' as const,
        focus: anchor.value,
        intensity: 7,
        reason: 'synthetic',
      })),
    ]
    const searches = ['', '?recovery=1', '?override=power', '?override=power&recovery=1', '?recovery=1&override=lower_body']
    for (const history of histories) {
      for (const search of searches) {
        const start = initialDraft(GYM.id, null, intentFrom(search))
        const drafts = [
          start,
          ...ANCHORS.flatMap((anchor) => [
            withAnchor(start, anchor.value),
            withOverride(start, anchor.value),
            withRecovery(withAnchor(start, anchor.value), true),
            withRecovery(withOverride(withRecovery(start, false), anchor.value), true),
            withOverride(withRecovery(start, true), anchor.value),
          ]),
        ]
        for (const draft of drafts) {
          const request = requestFrom(draft, { history }, 'req_task_006')
          if (isOk(request) && request.value.focus === 'power') {
            expect(request.value.goal).toBe('balanced')
          }
        }
      }
    }
    expect(intentFrom('?override=power&recovery=1')).toEqual({ override: null, recovery: true })
  })

  it('keeps previously accepted records with older focus and recovery values readable', () => {
    for (const goal of Constants.public.Enums.goal_preset) {
      for (const focus of Constants.public.Enums.session_focus) {
        const legacy = makeSessionAcceptance({ goal_preset: goal, session_focus: focus })
        expect(sessionAcceptanceSchema.safeParse(legacy).success).toBe(true)
        const facts = reviewBriefing(legacy).facts
        expect(facts.find((fact) => fact.kind === 'focus')?.value).toBe(
          ANCHORS.find((anchor) => anchor.value === focus)?.label,
        )
        expect(facts.find((fact) => fact.kind === 'goal')?.value).toMatch(/\S/)
      }
    }
    // An older Recovery record with a Power focus reopens as Recovery, Power not carried over.
    const reopened = draftFromRequest(
      {
        goal: 'active_recovery',
        focus: 'power',
        requested_intensity: 3,
        requested_duration_mins: 30,
        location_id: GYM.id,
        notes: null,
      },
      { history: { status: 'no-completed-history' } },
    )
    expect(reopened).toMatchObject({ recovery: true, anchor: null })
    // A record with no Goal at all still reads.
    expect(reviewBriefing(makeSessionAcceptance({ goal_preset: null })).facts.find((fact) => fact.kind === 'goal')?.value).toBe('Not set')
  })
})

describe('AC-V4-006-05 — focus, reduced motion and a failed generation', () => {
  it('moves focus to Close focus on open, and back to the Focus value on close and on a choice', { timeout: HEAVY }, async () => {
    const { user } = renderRoute()

    focusValue().focus()
    await user.keyboard('{Enter}')
    expect(within(dialog()).getByRole('button', { name: FOCUS_CLOSE_LABEL })).toHaveFocus()

    await user.click(within(dialog()).getByRole('button', { name: FOCUS_CLOSE_LABEL }))
    await waitFor(() => expect(openDialog()).toBeNull())
    expect(focusValue()).toHaveFocus()

    await user.keyboard('{Enter}')
    expect(within(dialog()).getByRole('button', { name: FOCUS_CLOSE_LABEL })).toHaveFocus()
    await user.click(choice('Full body'))
    await waitFor(() => expect(openDialog()).toBeNull())
    expect(focusValue()).toHaveFocus()
    expect(focusValue().textContent).toBe('Full body')
  })

  it('inherits the shared dialog motion, with no animation of its own', () => {
    const source = read('src/app/Generate.tsx')
    expect(source).not.toMatch(/animation|transition|@keyframes|clr-tumble/)
    expect(read('src/styles/logging-overlay.css')).toMatch(/@media \(prefers-reduced-motion:reduce\)/)
  })

  it('keeps the athlete on /generate with the existing actionable error and every input after a failed run', { timeout: HEAVY }, async () => {
    const { user, generation, url } = renderRoute()

    await user.click(focusValue())
    await user.click(recoveryToggle())
    await user.click(choice('Upper body', RECOVERY_FOCUS_TITLE))
    await waitFor(() => expect(openDialog()).toBeNull())
    fireEvent.change(slider(), { target: { value: '4' } })
    await user.clear(screen.getByLabelText(/time available/i))
    await user.type(screen.getByLabelText(/time available/i), '30')
    await user.type(screen.getByLabelText(/notes/i), 'Left shoulder is tight.')
    const drafted = url()
    expect(drafted).toBe('/generate?override=upper_body&recovery=1')

    await user.click(cta())
    await act(async () => {
      generation.fail(makeGenerationError({ requestId: 'req_task_006_fail' }))
    })

    expect(url()).toBe(drafted)
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(url()).toBe(drafted)
    expect(screen.getByRole('heading', { level: 1, name: 'Generate' })).toBeInTheDocument()
    expect(focusValue().textContent).toBe('Upper body · Recovery')
    expect(focusItem()).toHaveTextContent(OVERRIDE_SCOPE)
    expect(slider()).toHaveValue('4')
    expect(screen.getByLabelText(/time available/i)).toHaveValue(30)
    expect(screen.getByLabelText(/notes/i)).toHaveValue('Left shoulder is tight.')

    await user.click(cta())
    expect(generation.calls).toHaveLength(2)
    expect(generation.calls[1]).toEqual(generation.calls[0])
    expect(generation.calls[0]).toMatchObject({ goal: 'active_recovery', focus: 'upper_body', requested_intensity: 4 })
  })
})
