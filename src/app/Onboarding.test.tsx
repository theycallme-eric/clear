/**
 * ONB-01 acceptance — the wizard, rendered through the real route tree.
 *
 * The reducer and `toAnswers` have their own tests (`onboarding.test.ts`); what
 * is asserted here is what only a render can show: that the five steps are
 * reachable in order, that stepping back restores what was entered, that the
 * payload committed is `toAnswers(draft)` and nothing assembled beside it, and
 * that committing, commit-failed and the step view are each a real screen.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { notViableError, type ViabilityFailure } from '../data/viability'
import { createError, ErrorCode, err, ok } from '../state/errors'
import {
  EMPTY_DRAFT,
  LIMITATIONS_INTRO,
  LIMITATIONS_NOTE_HELP,
  LIMITATIONS_NOTE_NEEDS_PATTERN,
  LIMITATIONS_NOTE_PLACEHOLDER,
  ONBOARDING_STEPS,
  onboardingReducer,
  SECTIONS_BY_GOAL,
  sectionTypeLabel,
  STEP_TITLES,
  toAnswers,
  type OnboardingAction,
} from '../state/onboarding'
import { constraintsQueryKey } from '../state/constraint-queries'
import { QueryClient } from '../state/query'
import type { Location, Profile } from '../state/schemas'
import { locationsQueryKey, profileQueryKey } from '../state/user-queries'
import { createFakeConstraintsClient } from '../test/constraints-double'
import { renderApp, signedIn } from '../test/render'
import { PRODUCT_PRESENTATION } from '../ui/product-presentation'
import {
  committedFor,
  createFakeUserDataClient,
  fixtureLocation,
  FIXTURE_USER_ID,
  notOnboardedProfile,
  onboardedProfile,
  type FakeUserDataOptions,
} from '../test/user-data-double'
import {
  COMMIT_FAILED_TITLE,
  COMMITTING_LABEL,
  ONBOARDING_TITLE,
  SECTION_PREVIEW_CAPTION,
  SECTION_PREVIEW_NOTE,
} from './Onboarding'

function setup(options: FakeUserDataOptions = {}) {
  const userData = createFakeUserDataClient({
    profile: async () => ok(notOnboardedProfile()),
    locations: async () => ok([]),
    ...options,
  })
  const queryClient = new QueryClient()
  const user = userEvent.setup()
  renderApp(['/onboarding'], signedIn({ userData, queryClient }))
  return { user, userData, queryClient }
}

/** The one card a step is: its heading, its controls and its validation line. */
function stepCard() {
  const cards = screen.getByRole('main').querySelectorAll<HTMLElement>('.clr-card')
  expect(cards).toHaveLength(1)
  return cards[0]!
}

function pinnedFooter() {
  const footer = screen.getByRole('main').querySelector<HTMLElement>('.clr-footer')
  expect(footer).not.toBeNull()
  return footer!
}

/**
 * Arriving on a step is also where its containment is checked, so every real
 * step is: the heading is inside the step's single card, and the action that
 * leaves the step is in the pinned footer rather than inside that card.
 */
async function onStep(step: (typeof ONBOARDING_STEPS)[number]) {
  const heading = await screen.findByRole('heading', { level: 2, name: STEP_TITLES[step] })
  const card = stepCard()
  expect(card).toContainElement(heading)
  expect(
    within(card).queryByRole('button', { name: /^(Next|Skip|Back|Finish setup|Try again)$/ }),
  ).toBeNull()
  expect(
    within(pinnedFooter()).getByRole('button', { name: /^(Next|Skip|Finish setup|Try again)$/ }),
  ).toBeInTheDocument()
  return heading
}

function next() {
  return screen.getByRole('button', { name: /^(Next|Skip)$/ })
}

/** The goal-derived preview: a list named by its caption. */
function sectionPreview() {
  return screen.getByRole('list', { name: SECTION_PREVIEW_CAPTION })
}

/** The section names the preview shows, in order — the label line of each row. */
function previewedSections() {
  return within(sectionPreview())
    .getAllByRole('listitem')
    .map((item) => item.firstElementChild?.textContent ?? '')
}

/** The same answers, as the reducer receives them — so the expected payload is `toAnswers`'s. */
const ACTIONS: readonly OnboardingAction[] = [
  { type: 'tier', value: 'home' },
  { type: 'equipment', value: 'kettlebells' },
  { type: 'experience', value: 'some' },
  { type: 'goal', value: 'strength' },
  { type: 'pattern', value: 'pull' },
  { type: 'note', value: 'Left shoulder' },
]

const REFUSAL_MESSAGE = 'Pulling leaves Accessory with nothing to generate. Change one of them.'
const NO_ACCESSORY: ViabilityFailure = {
  section: 'accessory',
  failureClass: 'athlete_exclusion',
  incompatibleChoice: {
    kind: 'exclusion',
    exclusions: [{ scope: 'movement_pattern', target: 'pull' }],
  },
  goals: ['strength'],
  focuses: [],
  blocksProposedGoal: true,
}

async function answerEverything(user: UserEvent) {
  await onStep('location')
  await user.click(screen.getByRole('radio', { name: 'Home gym' }))
  await user.click(screen.getByRole('checkbox', { name: 'Kettlebells' }))
  await user.click(next())

  await onStep('experience')
  await user.click(screen.getByRole('radio', { name: 'Some experience' }))
  await user.click(next())

  await onStep('goals')
  await user.click(screen.getByRole('radio', { name: 'Strength' }))
  await user.click(next())

  await onStep('limitations')
  await user.click(screen.getByRole('checkbox', { name: 'Pulling' }))
  await user.type(screen.getByLabelText(/Note/), 'Left shoulder')
  await user.click(next())

  await onStep('confirm')
}

describe('ONB-01 onboarding wizard', () => {
  it('renders inside Screen: one h1, the screen title, and the first step', async () => {
    setup()

    const step = await onStep('location')
    expect(screen.getByRole('heading', { level: 1, name: ONBOARDING_TITLE })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getAllByRole('main')).toHaveLength(1)
    expect(screen.getByRole('main')).toContainElement(step)
    await waitFor(() => {
      expect(document.title).toBe(`${ONBOARDING_TITLE} · CLEAR`)
    })
  })

  it('walks the five declared steps in order, and says why Next is held', async () => {
    const { user } = setup()

    await onStep('location')
    expect(next()).toBeDisabled()
    const blocked = screen.getByText('Choose the setup closest to yours.')
    expect(stepCard()).toContainElement(blocked)
    // The held action stays reachable in the footer, and a hint is not an alarm.
    expect(pinnedFooter()).toContainElement(next())
    expect(stepCard().querySelector('.clr-chamfer--urgency')).toBeNull()

    await answerEverything(user)

    // Every step was a heading exactly once, in ONBOARDING_STEPS order — the
    // helper awaited each; the last one is the confirm summary.
    expect(ONBOARDING_STEPS).toEqual(['location', 'experience', 'goals', 'limitations', 'confirm'])
    expect(screen.getByText('Step 5 of 5')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Finish setup' })).toBeEnabled()
    // The confirmation is the card's content: one list, no frame of its own.
    const lists = stepCard().querySelectorAll('.clr-list')
    expect(lists).toHaveLength(1)
    expect(lists[0]).not.toHaveClass('clr-chamfer')
  })

  it('keeps a selected group and its dependent group in the same card', async () => {
    const { user } = setup()

    await onStep('location')
    expect(screen.queryByRole('group', { name: 'Equipment' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Home gym' }))

    const card = stepCard()
    expect(card).toContainElement(screen.getByRole('radio', { name: 'Home gym' }))
    expect(screen.getByRole('radio', { name: 'Home gym' })).toHaveAttribute('aria-checked', 'true')
    expect(card).toContainElement(screen.getByRole('group', { name: 'Equipment' }))
    expect(screen.queryByText('Choose the setup closest to yours.')).not.toBeInTheDocument()
    expect(within(pinnedFooter()).getByRole('button', { name: 'Next' })).toBeEnabled()
  })

  it('keeps every entered value when stepping back', async () => {
    const { user } = setup()

    await answerEverything(user)

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await onStep('limitations')
    expect(screen.getByRole('checkbox', { name: 'Pulling' })).toBeChecked()
    expect(screen.getByLabelText(/Note/)).toHaveValue('Left shoulder')
    expect(
      screen.queryByText('Kept with the movements ticked above. Editable later in Settings.'),
    ).not.toBeInTheDocument()
    const limitations = screen.getByRole('group', { name: 'Work around' })
    expect(limitations.style.border).toBe('0px')
    expect(limitations.style.margin).toBe('0px')
    expect(limitations.style.padding).toBe('0px')

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await onStep('goals')
    expect(screen.getByRole('radio', { name: 'Strength' })).toHaveAttribute('aria-checked', 'true')
    // The preview is still the goal's: stepping back changes nothing in it.
    expect(previewedSections()).toEqual(SECTIONS_BY_GOAL.strength.map(sectionTypeLabel))

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await onStep('experience')
    expect(screen.getByRole('radio', { name: 'Some experience' })).toHaveAttribute(
      'aria-checked',
      'true',
    )

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await onStep('location')
    expect(screen.getByRole('radio', { name: 'Home gym' })).toHaveAttribute('aria-checked', 'true')
    // The equipment edit survived returning to the preset that made it.
    expect(screen.getByRole('checkbox', { name: 'Kettlebells' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Dumbbells' })).toBeChecked()
  })

  it('commits toAnswers(draft) once through completeOnboarding and lands on Home', async () => {
    const { user, userData, queryClient } = setup()

    await answerEverything(user)
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))

    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument()

    const draft = ACTIONS.reduce(onboardingReducer, EMPTY_DRAFT)
    const expected = toAnswers(draft)
    expect(expected).not.toBeNull()
    expect(userData.onboardingCalls).toEqual([expected])

    // What lands in `profiles` + `locations` is what the next screens read:
    // Generate's defaults come from these two cache entries.
    const committed = committedFor(expected!)
    const profile = queryClient.getState<Profile | null>(profileQueryKey(FIXTURE_USER_ID))
    const locations = queryClient.getState<Location[]>(locationsQueryKey(FIXTURE_USER_ID))
    expect(profile).toEqual({ status: 'ready', data: committed.profile })
    expect(locations).toEqual({ status: 'ready', data: [committed.location] })
    expect(expected).toMatchObject({
      location_name: 'Home gym',
      location_tier: 'home',
      equipment: ['bodyweight', 'resistance_bands', 'foam_roller', 'dumbbells', 'pullup_bar'],
      experience_level: 'some',
      goal_preset: 'strength',
      enabled_sections: ['warmup', 'primary_lift', 'accessory', 'core', 'cooldown'],
      avoid_patterns: ['pull'],
      note: 'Left shoulder',
    })
  })

  it('renders a committing state while the transaction runs', async () => {
    const { user } = setup({ completeOnboarding: () => new Promise(() => {}) })

    await answerEverything(user)
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))

    const waiting = await within(screen.getByRole('main')).findByRole('status')
    expect(waiting).toHaveTextContent(COMMITTING_LABEL)
    expect(screen.getByRole('heading', { level: 1, name: ONBOARDING_TITLE })).toBeInTheDocument()
  })

  it('keeps the draft on a failed commit, stores nothing, and retries the same payload', async () => {
    let attempt = 0
    const { user, userData, queryClient } = setup({
      completeOnboarding: async (answers) => {
        attempt += 1
        return attempt === 1
          ? err(createError(ErrorCode.NETWORK_SERVER_ERROR, { details: { status: 500 } }))
          : ok(committedFor(answers))
      },
    })

    await answerEverything(user)
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText(COMMIT_FAILED_TITLE)).toBeInTheDocument()
    // The failure is the confirm card's content, not a second frame beside it.
    await onStep('confirm')
    expect(stepCard()).toContainElement(alert)
    expect(stepCard().querySelector('.clr-chamfer--urgency')).not.toBeNull()
    // Still on confirm, with the answers on screen.
    expect(screen.getByRole('heading', { level: 2, name: STEP_TITLES.confirm })).toBeInTheDocument()
    expect(screen.getByText('Home gym')).toBeInTheDocument()
    expect(screen.getByText('Strength')).toBeInTheDocument()
    // No partial profile: the cache still says not onboarded.
    expect(
      queryClient.getState<Profile | null>(profileQueryKey(FIXTURE_USER_ID)),
    ).toEqual({ status: 'ready', data: notOnboardedProfile() })
    expect(queryClient.getState<Location[]>(locationsQueryKey(FIXTURE_USER_ID))).toEqual({
      status: 'ready',
      data: [],
    })

    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument()
    expect(userData.onboardingCalls).toHaveLength(2)
    expect(userData.onboardingCalls[1]).toEqual(userData.onboardingCalls[0])
  })

  it('shows a refused setup in the confirm card, stores nothing, and clears it on an edit', async () => {
    const { user, userData, queryClient } = setup({
      completeOnboarding: async (answers) =>
        answers.avoid_patterns.includes('pull')
          ? err(notViableError([NO_ACCESSORY], REFUSAL_MESSAGE))
          : ok(committedFor(answers)),
    })

    await answerEverything(user)
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(REFUSAL_MESSAGE)
    await onStep('confirm')
    expect(stepCard()).toContainElement(alert)
    // A refusal is not the generic failure, and is not retried as one.
    expect(screen.queryByText(COMMIT_FAILED_TITLE)).not.toBeInTheDocument()
    expect(within(pinnedFooter()).getByRole('button', { name: 'Finish setup' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(
      queryClient.getState<Profile | null>(profileQueryKey(FIXTURE_USER_ID)),
    ).toEqual({ status: 'ready', data: notOnboardedProfile() })
    expect(queryClient.getState<Location[]>(locationsQueryKey(FIXTURE_USER_ID))).toEqual({
      status: 'ready',
      data: [],
    })

    // Back keeps the other answers; changing the refused one drops the line.
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await onStep('limitations')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByLabelText(/Note/)).toHaveValue('Left shoulder')
    await user.click(screen.getByRole('checkbox', { name: 'Pulling' }))
    await user.click(next())

    await onStep('confirm')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(stepCard().querySelector('.clr-chamfer--urgency')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))

    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument()
    expect(userData.onboardingCalls).toHaveLength(2)
    expect(userData.onboardingCalls[0]?.avoid_patterns).toEqual(['pull'])
    expect(userData.onboardingCalls[1]?.avoid_patterns).toEqual([])
  })
})

describe('REQ-004 goal-derived sections, previewed', () => {
  async function toGoals(user: UserEvent) {
    await onStep('location')
    await user.click(screen.getByRole('radio', { name: 'Home gym' }))
    await user.click(next())
    await onStep('experience')
    await user.click(screen.getByRole('radio', { name: 'Some experience' }))
    await user.click(next())
    await onStep('goals')
  }

  it('is information, not a control: nothing in it can be focused or toggled', async () => {
    const { user } = setup()
    await toGoals(user)

    // Before a goal there is nothing to preview.
    expect(screen.queryByRole('list', { name: SECTION_PREVIEW_CAPTION })).not.toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Strength' }))

    const preview = sectionPreview()
    expect(stepCard()).toContainElement(preview)
    expect(preview.tagName).toBe('UL')
    // Not a group of controls, and no control anywhere inside it.
    expect(screen.queryByRole('group', { name: 'Sections' })).not.toBeInTheDocument()
    expect(within(stepCard()).queryAllByRole('checkbox')).toHaveLength(0)
    expect(
      preview.querySelectorAll('input, button, select, textarea, a[href], [tabindex], [role]'),
    ).toHaveLength(0)
    // And its rows carry no selection state to read as one.
    for (const item of within(preview).getAllByRole('listitem')) {
      expect(item).not.toHaveAttribute('aria-checked')
      expect(item).not.toHaveAttribute('aria-pressed')
      expect(item).not.toHaveAttribute('aria-selected')
    }

    // Tabbing from the goal goes nowhere inside the preview.
    const focused: Element[] = []
    for (let i = 0; i < 8; i += 1) {
      await user.tab()
      if (document.activeElement) focused.push(document.activeElement)
    }
    expect(focused.some((element) => preview.contains(element))).toBe(false)

    // Clicking a row changes nothing about what will be stored.
    await user.click(within(preview).getByText('Core'))
    expect(previewedSections()).toEqual(SECTIONS_BY_GOAL.strength.map(sectionTypeLabel))
  })

  it('lists the goal’s actual sections, follows a goal change, and says one may be left out', async () => {
    const { user, userData } = setup()
    await toGoals(user)

    await user.click(screen.getByRole('radio', { name: 'Strength' }))
    expect(previewedSections()).toEqual(SECTIONS_BY_GOAL.strength.map(sectionTypeLabel))
    expect(within(stepCard()).getByText(SECTION_PREVIEW_NOTE)).toBeInTheDocument()
    expect(SECTION_PREVIEW_NOTE).toMatch(/may leave one out/)

    await user.click(screen.getByRole('radio', { name: 'Conditioning' }))
    expect(previewedSections()).toEqual(SECTIONS_BY_GOAL.conditioning.map(sectionTypeLabel))
    expect(previewedSections()).not.toContain('Primary lift')

    await user.click(screen.getByRole('radio', { name: 'Balanced' }))
    expect(previewedSections()).toEqual(SECTIONS_BY_GOAL.balanced.map(sectionTypeLabel))

    // What the preview showed is exactly the pool committed.
    await user.click(next())
    await onStep('limitations')
    await user.click(next())
    await onStep('confirm')
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))
    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument()
    expect(userData.onboardingCalls[0]?.enabled_sections).toEqual([...SECTIONS_BY_GOAL.balanced])
  })

  it('keeps equipment editable beside it', async () => {
    const { user } = setup()

    await onStep('location')
    await user.click(screen.getByRole('radio', { name: 'Home gym' }))
    const kettlebells = screen.getByRole('checkbox', { name: 'Kettlebells' })
    const barbell = screen.getByRole('checkbox', { name: 'Barbell' })
    expect(kettlebells).toBeChecked()
    expect(barbell).not.toBeChecked()
    await user.click(kettlebells)
    await user.click(barbell)
    expect(kettlebells).not.toBeChecked()
    expect(barbell).toBeChecked()
  })

  // V4 REQ-004 (TASK-004) removed Settings' section toggles; the sections
  // onboarding stored stay as they were and Settings writes none of them.
  it('leaves the stored sections alone in Settings, which no longer shows section toggles', async () => {
    const user = userEvent.setup()
    const userData = createFakeUserDataClient()
    const cache = new QueryClient()
    cache.setData(profileQueryKey(FIXTURE_USER_ID), onboardedProfile())
    cache.setData(locationsQueryKey(FIXTURE_USER_ID), [fixtureLocation()])
    cache.setData(constraintsQueryKey(FIXTURE_USER_ID), [])
    renderApp(
      ['/settings'],
      signedIn({
        queryClient: cache,
        userData,
        constraints: createFakeConstraintsClient({ stored: [] }),
      }),
    )

    const squatting = await screen.findByRole('checkbox', { name: 'Squatting' })
    expect(screen.queryByRole('group', { name: 'Sections' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Core' })).not.toBeInTheDocument()
    await user.click(squatting)

    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect(userData.preferenceWrites).toEqual([])
    const state = cache.getState<Profile>(profileQueryKey(FIXTURE_USER_ID))
    expect(state.status === 'ready' && state.data.enabled_sections).toEqual(
      onboardedProfile().enabled_sections,
    )
  })
})

describe('U17 ongoing limitations', () => {
  async function toLimitations(user: UserEvent) {
    await onStep('location')
    await user.click(screen.getByRole('radio', { name: 'Home gym' }))
    await user.click(next())
    await onStep('experience')
    await user.click(screen.getByRole('radio', { name: 'Some experience' }))
    await user.click(next())
    await onStep('goals')
    await user.click(screen.getByRole('radio', { name: 'Strength' }))
    await user.click(next())
    return onStep('limitations')
  }

  it('asks about ongoing limitations, in wording that does not expire', async () => {
    const { user } = setup()

    const heading = await toLimitations(user)
    expect(heading).toHaveTextContent('Any ongoing limitations?')
    const card = within(stepCard())
    expect(card.getByText(LIMITATIONS_INTRO)).toBeVisible()
    expect(card.getByLabelText(/Note/)).toHaveAttribute('placeholder', LIMITATIONS_NOTE_PLACEHOLDER)
    expect(stepCard()).not.toHaveTextContent(/few weeks|for now|temporar/i)
  })

  it('says the note travels with a ticked movement, and is context once one is', async () => {
    const { user } = setup()

    await toLimitations(user)
    const note = screen.getByLabelText(/Note/)
    expect(note).toBeEnabled()
    expect(note).toHaveAccessibleDescription(LIMITATIONS_NOTE_NEEDS_PATTERN)

    await user.click(screen.getByRole('checkbox', { name: 'Squatting' }))
    expect(note).toHaveAccessibleDescription(LIMITATIONS_NOTE_HELP)

    await user.click(screen.getByRole('checkbox', { name: 'Squatting' }))
    expect(note).toHaveAccessibleDescription(LIMITATIONS_NOTE_NEEDS_PATTERN)
  })

  it('commits ticks as hard exclusions and infers none from the prose', async () => {
    const { user, userData } = setup()

    await toLimitations(user)
    // The prose names movements that are not ticked; it stays prose.
    await user.click(screen.getByRole('checkbox', { name: 'Squatting' }))
    await user.type(screen.getByLabelText(/Note/), 'No pulling or pressing, ever.')
    await user.click(next())
    await onStep('confirm')
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))

    await waitFor(() => {
      expect(userData.onboardingCalls).toHaveLength(1)
    })
    expect(userData.onboardingCalls[0]).toMatchObject({
      avoid_patterns: ['squat'],
      note: 'No pulling or pressing, ever.',
    })
  })
})

/**
 * U09 — the browser proof (e2e/settings-locations.spec.ts) owns the box tap,
 * which needs real hit testing. Here: both checklists sit in the group that
 * lays each input over its row, and label and Space each toggle exactly once,
 * in both directions, with additions and removals reaching the commit.
 */
describe('U09 checkbox activation', () => {
  it('label and Space each toggle an equipment and a limitation choice once', async () => {
    const { user, userData } = setup()

    await onStep('location')
    await user.click(screen.getByRole('radio', { name: 'Home gym' }))
    const equipment = screen.getByRole('group', { name: 'Equipment' })
    expect(equipment).toHaveClass('clr-checkbox-group')
    const barbell = within(equipment).getByRole('checkbox', { name: 'Barbell' })
    const dumbbells = within(equipment).getByRole('checkbox', { name: 'Dumbbells' })
    expect(barbell).not.toBeChecked()
    expect(dumbbells).toBeChecked()
    await user.click(within(equipment).getByText('Barbell'))
    expect(barbell).toBeChecked()
    await user.click(within(equipment).getByText('Barbell'))
    expect(barbell).not.toBeChecked()
    barbell.focus()
    await user.keyboard(' ')
    expect(barbell).toBeChecked()
    dumbbells.focus()
    await user.keyboard(' ')
    expect(dumbbells).not.toBeChecked()

    await user.click(next())
    await onStep('experience')
    await user.click(screen.getByRole('radio', { name: 'Some experience' }))
    await user.click(next())
    await onStep('goals')
    await user.click(screen.getByRole('radio', { name: 'Balanced' }))
    await user.click(next())
    await onStep('limitations')
    const limitations = screen.getByRole('group', { name: 'Work around' })
    expect(limitations).toHaveClass('clr-checkbox-group')
    const pulling = within(limitations).getByRole('checkbox', { name: 'Pulling' })
    await user.click(within(limitations).getByText('Pulling'))
    expect(pulling).toBeChecked()
    pulling.focus()
    await user.keyboard(' ')
    expect(pulling).not.toBeChecked()
    await user.keyboard(' ')
    expect(pulling).toBeChecked()

    await user.click(next())
    await onStep('confirm')
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))
    await waitFor(() => {
      expect(userData.onboardingCalls).toHaveLength(1)
    })
    const committed = userData.onboardingCalls[0]
    expect(committed?.equipment).toContain('barbell')
    expect(committed?.equipment).not.toContain('dumbbells')
    expect(committed?.avoid_patterns).toEqual(['pull'])
  })
})

/**
 * TASK-025 (C52, G17, R24; AC-C52-01, AC-R025-01): Set up CLEAR, the step
 * label and its progress are pinned together in Screen's one head — the
 * shared AppHeader and its pinned layer — over one divider, while the step's
 * card scrolls in the region below. jsdom has no layout; the browser proof of
 * the geometry, the scroll and focus is `e2e/refinement/task-025.spec.ts`.
 */
describe('TASK-025 pinned Setup title, step and progress', () => {
  function head() {
    const found = screen.getByRole('main').querySelector<HTMLElement>(
      ':scope > .clr-scroll-region > .clr-scroll-region__head',
    )
    expect(found).not.toBeNull()
    return found!
  }
  const scroller = () => screen.getByRole('region', { name: `${ONBOARDING_TITLE} content` })

  it('AC-C52-01 pins the title, step label and progress in one head above the scrolling equipment', async () => {
    const { user } = setup()
    await onStep('location')
    await user.click(screen.getByRole('radio', { name: 'Home gym' }))

    const title = screen.getByRole('heading', { level: 1, name: ONBOARDING_TITLE })
    const progress = screen.getByRole('progressbar', { name: 'Step 1 of 5' })
    expect(head().querySelector(':scope > header')).toContainElement(title)
    // A3 task 2: Round 7's setup head (category a) pins the progress as
    // `.clr-setup-progress` in Screen's pinned slot, not in TASK-025's wrapper.
    expect(head().querySelector(':scope > .clr-setup-progress')).toContainElement(progress)
    expect(within(head()).getByText('Step 1 of 5')).toBeVisible()
    expect(progress).toHaveAttribute('aria-valuenow', '1')
    expect(progress).toHaveAttribute('aria-valuemax', '5')
    // One divider: the head's own rule; the header hands its rule over.
    expect(head()).toHaveAttribute('data-rule')
    // The equipment scrolls in the region beneath; nothing pinned is inside it.
    const equipment = within(scroller()).getByRole('group', { name: 'Equipment' })
    expect(within(equipment).getAllByRole('checkbox').length).toBeGreaterThan(10)
    expect(scroller()).not.toContainElement(title)
    expect(scroller()).not.toContainElement(progress)
    expect(scroller()).toContainElement(stepCard())
  })

  it('AC-C52-01 keeps the pinned step label and progress current as the step controls move through the steps', async () => {
    const { user } = setup()
    await onStep('location')
    await user.click(screen.getByRole('radio', { name: 'Home gym' }))
    await user.click(next())
    await onStep('experience')
    expect(within(head()).getByRole('progressbar', { name: 'Step 2 of 5' })).toHaveAttribute('aria-valuenow', '2')
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await onStep('location')
    expect(within(head()).getByRole('progressbar', { name: 'Step 1 of 5' })).toBeInTheDocument()
    expect(screen.getAllByRole('progressbar')).toHaveLength(1)
    // The draft survives the step change.
    expect(screen.getByRole('radio', { name: 'Home gym' })).toBeChecked()
  })

  it('AC-R025-01 reuses Screen’s header and pinned slot: no bespoke sticky overlay, no second divider, no hidden progress', async () => {
    setup()
    await onStep('location')

    const main = screen.getByRole('main')
    // Exactly one region head, holding the header and the pinned layer only.
    expect(main.querySelectorAll('.clr-scroll-region__head')).toHaveLength(1)
    expect([...head().children].map((child) => child.tagName.toLowerCase() + (child.className ? `.${child.className}` : '')))
      .toEqual(['header.clr-setup-header', 'div.clr-setup-progress'])
    // No second divider: Round 7's setup header gives up its own closing rule,
    // so the head's one rule closes title and progress together.
    const presentationCss = readFileSync(resolve(import.meta.dirname, '../ui/workout-experience-presentation.css'), 'utf8')
    expect(presentationCss).toMatch(/\.clr-setup-header\s*\{\s*border-block-end:\s*0;?\s*\}/)
    expect(head()).toHaveAttribute('data-rule')
    // Nothing sticky or hidden in the route's own markup.
    expect(main.querySelector('[style*="sticky"]')).toBeNull()
    const progress = screen.getByRole('progressbar', { name: 'Step 1 of 5' })
    expect(progress.closest('[aria-hidden="true"], [hidden], [inert]')).toBeNull()
    const source = readFileSync(resolve(import.meta.dirname, 'Onboarding.tsx'), 'utf8')
    expect(source).not.toMatch(/sticky/)
    expect(source).toMatch(/pinnedHead=\{presentation \? <div className="clr-setup-progress"><Progress /)
    // The scroller stays a named, keyboard-reachable region.
    expect(scroller()).toHaveAttribute('tabindex', '0')
  })

  it('AC-R025-01 keeps the title pinned in the header while the setup is committing and after a failed commit', async () => {
    let attempt = 0
    const { user } = setup({
      completeOnboarding: async () => {
        attempt += 1
        return err(createError(ErrorCode.NETWORK_SERVER_ERROR, { details: { status: 500 } }))
      },
    })
    await answerEverything(user)
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))
    await screen.findByRole('button', { name: 'Try again' })
    expect(attempt).toBe(1)
    expect(head().querySelector(':scope > header h1')).toHaveTextContent(ONBOARDING_TITLE)
    expect(within(head()).getByRole('progressbar', { name: 'Step 5 of 5' })).toBeInTheDocument()
    expect(within(scroller()).getByText(COMMIT_FAILED_TITLE)).toBeInTheDocument()
  })
})

/**
 * A3 TASK-113 (TASK-AC-A76ECE156C75, TASK-AC-7B8DC9E87617; JOURNEY-025): the
 * real route is wired to Round 7's setup head and keeps every onboarding step.
 * `equipmentSetupDraft` is the review app's preview — a seeded draft and two
 * steps — and never the product's: the product presentation carries none, so
 * `/onboarding` starts from the empty draft and walks all five steps under the
 * one pinned head, and no production module supplies a draft.
 */
describe('A3 TASK-113 Setup on Round 7’s setup head with every onboarding step', () => {
  const head = () => {
    const found = screen.getByRole('main').querySelector<HTMLElement>(
      ':scope > .clr-scroll-region > .clr-scroll-region__head',
    )
    expect(found).not.toBeNull()
    return found!
  }

  it('TASK-AC-A76ECE156C75 /onboarding under the product presentation pins Round 7’s setup head on every one of the five steps, from the empty draft, never the review app’s two-step preview', async () => {
    expect(PRODUCT_PRESENTATION).not.toHaveProperty('equipmentSetupDraft')
    const { user } = setup()

    await onStep('location')
    // Real data only: nothing is chosen for the athlete before they answer.
    for (const radio of screen.getAllByRole('radio')) expect(radio).not.toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByRole('group', { name: 'Equipment' })).not.toBeInTheDocument()
    expect(next()).toBeDisabled()

    const expectHead = (n: number) => {
      // Round 7's head: its setup header with the title, then its progress, and the head's one rule.
      expect([...head().children].map((child) => `${child.tagName.toLowerCase()}.${child.className}`))
        .toEqual(['header.clr-setup-header', 'div.clr-setup-progress'])
      expect(head().querySelector(':scope > header h1')).toHaveTextContent(ONBOARDING_TITLE)
      const progress = within(head()).getByRole('progressbar', { name: `Step ${n} of ${ONBOARDING_STEPS.length}` })
      expect(progress).toHaveAttribute('aria-valuenow', String(n))
      expect(progress).toHaveAttribute('aria-valuemax', String(ONBOARDING_STEPS.length))
      expect(within(head()).getByText(`Step ${n} of ${ONBOARDING_STEPS.length}`)).toBeVisible()
      expect(head()).toHaveAttribute('data-rule')
      expect(screen.getAllByRole('progressbar')).toHaveLength(1)
    }

    expectHead(1)
    await user.click(screen.getByRole('radio', { name: 'Home gym' }))
    await user.click(next())
    await onStep('experience')
    expectHead(2)
    await user.click(screen.getByRole('radio', { name: 'Some experience' }))
    await user.click(next())
    await onStep('goals')
    expectHead(3)
    await user.click(screen.getByRole('radio', { name: 'Strength' }))
    await user.click(next())
    await onStep('limitations')
    expectHead(4)
    await user.click(next())
    await onStep('confirm')
    expectHead(5)

    // The confirmation reads back every answer, not the preview's two rows.
    expect([...stepCard().querySelectorAll('dt')].map((term) => term.textContent))
      .toEqual(['Setup', 'Equipment', 'Experience', 'Goal', 'Sections', 'Work around'])
  })

  it('AC-R025-01 one divider: Round 7’s setup header hands its closing rule to the head under the pinned progress, on the header itself, so no stylesheet order can draw a second rule', async () => {
    setup()
    await onStep('location')

    const header = head().querySelector<HTMLElement>(':scope > header.clr-setup-header')!
    expect(header).not.toBeNull()
    // shell.css closes every fixed header with its own rule at a specificity
    // Round 7's `.clr-setup-header { border-block-end: 0 }` does not outrank,
    // so in a browser that header drew a second rule over the progress. The
    // shared Screen gives it up on the header when a pinned layer joins it.
    expect(header.style.borderBottom).toMatch(/^0(px)?$/)
    expect(head()).toHaveAttribute('data-rule')
    expect(head().querySelector(':scope > .clr-setup-progress')).toContainElement(
      screen.getByRole('progressbar', { name: 'Step 1 of 5' }),
    )
    // The source names the joined head in the one shared owner, not a bespoke overlay.
    const owner = readFileSync(resolve(import.meta.dirname, 'Screen.tsx'), 'utf8')
    expect(owner).toMatch(/style=\{pinnedHead \? JOINED_HEADER_STYLE : undefined\}/)
    expect(owner).not.toMatch(/sticky/)
  })

  it('AC-R025-01 keeps the title pinned in Round 7’s setup header while the setup is committing, closed by the header’s own rule, then rejoins the progress after a failed commit', async () => {
    let finish: (value: Awaited<ReturnType<NonNullable<FakeUserDataOptions['completeOnboarding']>>>) => void = () => undefined
    const { user } = setup({ completeOnboarding: () => new Promise((settle) => { finish = settle }) })
    await answerEverything(user)
    const before = head().querySelector(':scope > header h1')
    expect(before).toHaveTextContent(ONBOARDING_TITLE)
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))

    // Committing: the same header pins the title; nothing joins it, so it keeps its own rule.
    const waiting = await within(screen.getByRole('main')).findByRole('status')
    expect(waiting).toHaveTextContent(COMMITTING_LABEL)
    const committingHeader = head().querySelector<HTMLElement>(':scope > header.clr-setup-header')
    expect(committingHeader?.querySelector('h1')).toHaveTextContent(ONBOARDING_TITLE)
    expect([...head().children].map((child) => child.tagName.toLowerCase())).toEqual(['header'])
    expect(committingHeader!.style.borderBottom).toBe('')
    expect(head()).not.toHaveAttribute('data-rule')
    expect(screen.getByRole('region', { name: `${ONBOARDING_TITLE} content` })).toContainElement(waiting)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)

    finish(err(createError(ErrorCode.NETWORK_SERVER_ERROR, { details: { status: 500 } })))
    await screen.findByRole('button', { name: 'Try again' })
    expect(head().querySelector(':scope > header h1')).toHaveTextContent(ONBOARDING_TITLE)
    expect(within(head()).getByRole('progressbar', { name: 'Step 5 of 5' })).toBeInTheDocument()
    expect(head()).toHaveAttribute('data-rule')
  })

  it('TASK-AC-7B8DC9E87617 no production module supplies a setup draft: only Onboarding reads equipmentSetupDraft, only the gallery’s dev runtime gives one, and the app root mounts the product presentation', () => {
    const root = process.cwd()
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) return walk(path)
      return /\.(?:ts|tsx)$/.test(entry.name) && !/\.test\.(?:ts|tsx)$/.test(entry.name) ? [path] : []
    })
    const production = walk(resolve(root, 'src'))
      .map((path) => relative(root, path).split('\\').join('/'))
      .filter((path) => !path.startsWith('src/dev/') && !path.startsWith('src/test/'))
    const mentions = production.filter((path) => readFileSync(resolve(root, path), 'utf8').includes('equipmentSetupDraft'))
    // The type, and the one reader.
    expect(mentions.sort()).toEqual(['src/app/Onboarding.tsx', 'src/ui/workout-experience-presentation.tsx'])
    // Neither gives it a value: the type declares it optional, Onboarding only reads it.
    for (const path of mentions) {
      expect(readFileSync(resolve(root, path), 'utf8'), path).not.toMatch(/equipmentSetupDraft\s*:/)
    }
    expect(readFileSync(resolve(root, 'src/ui/product-presentation.ts'), 'utf8')).not.toMatch(/equipmentSetupDraft|setupDraft|onboardingReducer/)
    expect(readFileSync(resolve(root, 'src/app/AppRuntime.tsx'), 'utf8'))
      .toMatch(/<WorkoutExperiencePresentationProvider value=\{PRODUCT_PRESENTATION\}>/)
    // The sample draft is the gallery runtime's own.
    expect(readFileSync(resolve(root, 'src/dev/gallery-refinement-runtime.tsx'), 'utf8')).toMatch(/equipmentSetupDraft: setupDraft/)
  })
})
