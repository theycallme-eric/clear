/**
 * ONB-01 acceptance — the wizard, rendered through the real route tree.
 *
 * The reducer and `toSetupCommit` have their own tests (`onboarding.test.ts`,
 * `v4-onboarding.test.ts`); what is asserted here is what only a render can
 * show: that the steps are reachable in order, that stepping back restores
 * what was entered, that the payload committed is `toSetupCommit(draft)` and
 * nothing assembled beside it, and that committing, commit-failed and the step
 * view are each a real screen.
 *
 * V4 (TASK-003, REQ-003): the wizard is two steps — Equipment and Review your
 * setup — and commits through `complete_setup`. The Goal preview, Experience
 * and Limitations steps this file used to walk are gone with their steps.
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
  ONBOARDING_STEPS,
  onboardingReducer,
  STEP_TITLES,
  toSetupCommit,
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
  committedForSetup,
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
    within(card).queryByRole('button', { name: /^(Continue|Back|Save setup|Try again)$/ }),
  ).toBeNull()
  expect(
    within(pinnedFooter()).getByRole('button', { name: /^(Continue|Save setup|Try again)$/ }),
  ).toBeInTheDocument()
  return heading
}

function next() {
  return screen.getByRole('button', { name: 'Continue' })
}

/** The same answers, as the reducer receives them — so the expected payload is `toSetupCommit`'s. */
const ACTIONS: readonly OnboardingAction[] = [
  { type: 'tier', value: 'home' },
  { type: 'equipment', value: 'kettlebells' },
]

const REFUSAL_MESSAGE = 'Nothing in Primary lift can be done with the equipment you chose. Add equipment to your setup.'
const NO_PRIMARY: ViabilityFailure = {
  section: 'primary_lift',
  failureClass: 'missing_equipment',
  incompatibleChoice: { kind: 'equipment', equipment: ['bodyweight'] },
  goals: ['balanced'],
  focuses: [],
  blocksProposedGoal: true,
}

async function answerEverything(user: UserEvent) {
  await onStep('location')
  await user.click(screen.getByRole('radio', { name: 'Home gym' }))
  await user.click(screen.getByRole('checkbox', { name: 'Kettlebells' }))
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

  it('walks the two declared steps in order, and says why Continue is held', async () => {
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
    // helper awaited each; the last one is the review.
    expect(ONBOARDING_STEPS).toEqual(['location', 'confirm'])
    expect(screen.getByText('Step 2 of 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save setup' })).toBeEnabled()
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
    expect(within(pinnedFooter()).getByRole('button', { name: 'Continue' })).toBeEnabled()
  })

  it('keeps every entered value when stepping back', async () => {
    const { user } = setup()

    await answerEverything(user)

    await user.click(screen.getByRole('button', { name: 'Back' }))
    await onStep('location')
    expect(screen.getByRole('radio', { name: 'Home gym' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('textbox', { name: 'Place name' })).toHaveValue('Home gym')
    // The equipment edit survived returning to the preset that made it.
    expect(screen.getByRole('checkbox', { name: 'Kettlebells' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Dumbbells' })).toBeChecked()
  })

  it('commits toSetupCommit(draft) once through completeSetup and lands on Home', async () => {
    const { user, userData, queryClient } = setup()

    await answerEverything(user)
    await user.click(screen.getByRole('button', { name: 'Save setup' }))

    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument()

    const draft = ACTIONS.reduce(onboardingReducer, EMPTY_DRAFT)
    const expected = toSetupCommit(draft)
    expect(expected).not.toBeNull()
    expect(userData.setupCalls).toEqual([expected])
    expect(userData.onboardingCalls).toEqual([])

    // What lands in `profiles` + `locations` is what the next screens read:
    // Generate's defaults come from these two cache entries.
    const committed = committedForSetup(expected!)
    const profile = queryClient.getState<Profile | null>(profileQueryKey(FIXTURE_USER_ID))
    const locations = queryClient.getState<Location[]>(locationsQueryKey(FIXTURE_USER_ID))
    expect(profile).toEqual({ status: 'ready', data: committed.profile })
    expect(locations).toEqual({ status: 'ready', data: [committed.location] })
    expect(expected).toEqual({
      location_name: 'Home gym',
      location_tier: 'home',
      equipment: ['bodyweight', 'resistance_bands', 'foam_roller', 'dumbbells', 'pullup_bar'],
      goal_preset: 'balanced',
      enabled_sections: ['warmup', 'primary_lift', 'accessory', 'core', 'conditioning', 'cooldown'],
      defaults_version: 'v4-setup-defaults.1',
    })
  })

  it('renders a committing state while the transaction runs', async () => {
    const { user } = setup({ completeSetup: () => new Promise(() => {}) })

    await answerEverything(user)
    await user.click(screen.getByRole('button', { name: 'Save setup' }))

    const waiting = await within(screen.getByRole('main')).findByRole('status')
    expect(waiting).toHaveTextContent(COMMITTING_LABEL)
    expect(screen.getByRole('heading', { level: 1, name: ONBOARDING_TITLE })).toBeInTheDocument()
  })

  it('keeps the draft on a failed commit, stores nothing, and retries the same payload', async () => {
    let attempt = 0
    const { user, userData, queryClient } = setup({
      completeSetup: async (commit) => {
        attempt += 1
        return attempt === 1
          ? err(createError(ErrorCode.NETWORK_SERVER_ERROR, { details: { status: 500 } }))
          : ok(committedForSetup(commit))
      },
    })

    await answerEverything(user)
    await user.click(screen.getByRole('button', { name: 'Save setup' }))

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText(COMMIT_FAILED_TITLE)).toBeInTheDocument()
    // The failure is the confirm card's content, not a second frame beside it.
    await onStep('confirm')
    expect(stepCard()).toContainElement(alert)
    expect(stepCard().querySelector('.clr-chamfer--urgency')).not.toBeNull()
    // Still on confirm, with the answers on screen.
    expect(screen.getByRole('heading', { level: 2, name: STEP_TITLES.confirm })).toBeInTheDocument()
    expect(within(stepCard()).getAllByText('Home gym')).toHaveLength(2)
    expect(within(stepCard()).getByText(/Pull-up bar/)).toBeInTheDocument()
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
    expect(userData.setupCalls).toHaveLength(2)
    expect(userData.setupCalls[1]).toEqual(userData.setupCalls[0])
  })

  it('shows a refused setup in the review card, stores nothing, and clears it on an edit', async () => {
    const { user, userData, queryClient } = setup({
      completeSetup: async (commit) =>
        commit.equipment.includes('barbell')
          ? ok(committedForSetup(commit))
          : err(notViableError([NO_PRIMARY], REFUSAL_MESSAGE)),
    })

    await answerEverything(user)
    await user.click(screen.getByRole('button', { name: 'Save setup' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(REFUSAL_MESSAGE)
    await onStep('confirm')
    expect(stepCard()).toContainElement(alert)
    // A refusal is not the generic failure, and is not retried as one.
    expect(screen.queryByText(COMMIT_FAILED_TITLE)).not.toBeInTheDocument()
    expect(within(pinnedFooter()).getByRole('button', { name: 'Save setup' })).toBeEnabled()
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
    await onStep('location')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Kettlebells' })).not.toBeChecked()
    await user.click(screen.getByRole('checkbox', { name: 'Barbell' }))
    await user.click(next())

    await onStep('confirm')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(stepCard().querySelector('.clr-chamfer--urgency')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Save setup' }))

    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument()
    expect(userData.setupCalls).toHaveLength(2)
    expect(userData.setupCalls[0]?.equipment).not.toContain('barbell')
    expect(userData.setupCalls[1]?.equipment).toContain('barbell')
  })
})

describe('Equipment stays editable, and Settings keeps what onboarding stored', () => {
  it('keeps equipment editable beside the gym setup', async () => {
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

/**
 * U09 — the browser proof (e2e/settings-locations.spec.ts) owns the box tap,
 * which needs real hit testing. Here: both checklists sit in the group that
 * lays each input over its row, and label and Space each toggle exactly once,
 * in both directions, with additions and removals reaching the commit.
 */
describe('U09 checkbox activation', () => {
  it('label and Space each toggle an equipment choice once, and the change reaches the commit', async () => {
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
    await onStep('confirm')
    await user.click(screen.getByRole('button', { name: 'Save setup' }))
    await waitFor(() => {
      expect(userData.setupCalls).toHaveLength(1)
    })
    const committed = userData.setupCalls[0]
    expect(committed?.equipment).toContain('barbell')
    expect(committed?.equipment).not.toContain('dumbbells')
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
    const progress = screen.getByRole('progressbar', { name: 'Step 1 of 2' })
    expect(head().querySelector(':scope > header')).toContainElement(title)
    // A3 task 2: Round 7's setup head (category a) pins the progress as
    // `.clr-setup-progress` in Screen's pinned slot, not in TASK-025's wrapper.
    expect(head().querySelector(':scope > .clr-setup-progress')).toContainElement(progress)
    expect(within(head()).getByText('Step 1 of 2')).toBeVisible()
    expect(progress).toHaveAttribute('aria-valuenow', '1')
    expect(progress).toHaveAttribute('aria-valuemax', '2')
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
    await onStep('confirm')
    expect(within(head()).getByRole('progressbar', { name: 'Step 2 of 2' })).toHaveAttribute('aria-valuenow', '2')
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await onStep('location')
    expect(within(head()).getByRole('progressbar', { name: 'Step 1 of 2' })).toBeInTheDocument()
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
    const progress = screen.getByRole('progressbar', { name: 'Step 1 of 2' })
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
      completeSetup: async () => {
        attempt += 1
        return err(createError(ErrorCode.NETWORK_SERVER_ERROR, { details: { status: 500 } }))
      },
    })
    await answerEverything(user)
    await user.click(screen.getByRole('button', { name: 'Save setup' }))
    await screen.findByRole('button', { name: 'Try again' })
    expect(attempt).toBe(1)
    expect(head().querySelector(':scope > header h1')).toHaveTextContent(ONBOARDING_TITLE)
    expect(within(head()).getByRole('progressbar', { name: 'Step 2 of 2' })).toBeInTheDocument()
    expect(within(scroller()).getByText(COMMIT_FAILED_TITLE)).toBeInTheDocument()
  })
})

/**
 * A3 TASK-113 (TASK-AC-A76ECE156C75, TASK-AC-7B8DC9E87617; JOURNEY-025): the
 * real route is wired to Round 7's setup head and keeps every onboarding step.
 * `equipmentSetupDraft` is the review app's preview — a seeded draft — and
 * never the product's: the product presentation carries none, so
 * `/onboarding` starts from the empty draft and walks both of its steps (V4
 * TASK-003: Equipment, then Review your setup) under the one pinned head, and
 * no production module supplies a draft.
 */
describe('A3 TASK-113 Setup on Round 7’s setup head with every onboarding step', () => {
  const head = () => {
    const found = screen.getByRole('main').querySelector<HTMLElement>(
      ':scope > .clr-scroll-region > .clr-scroll-region__head',
    )
    expect(found).not.toBeNull()
    return found!
  }

  it('TASK-AC-A76ECE156C75 /onboarding under the product presentation pins Round 7’s setup head on both of its steps, from the empty draft, never a seeded preview', async () => {
    expect(PRODUCT_PRESENTATION).not.toHaveProperty('equipmentSetupDraft')
    const { user } = setup()

    await onStep('location')
    // Real data only: nothing is chosen for the athlete before they answer.
    for (const radio of screen.getAllByRole('radio')) expect(radio).not.toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByRole('group', { name: 'Equipment' })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Place name' })).toHaveValue('')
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
    await onStep('confirm')
    expectHead(2)

    // The review reads back the place and its equipment.
    expect([...stepCard().querySelectorAll('dt')].map((term) => term.textContent))
      .toEqual(['Place name', 'Gym setup', 'Equipment'])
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
      screen.getByRole('progressbar', { name: 'Step 1 of 2' }),
    )
    // The source names the joined head in the one shared owner, not a bespoke overlay.
    const owner = readFileSync(resolve(import.meta.dirname, 'Screen.tsx'), 'utf8')
    expect(owner).toMatch(/style=\{pinnedHead \? JOINED_HEADER_STYLE : undefined\}/)
    expect(owner).not.toMatch(/sticky/)
  })

  it('AC-R025-01 keeps the title pinned in Round 7’s setup header while the setup is committing, closed by the header’s own rule, then rejoins the progress after a failed commit', async () => {
    let finish: (value: Awaited<ReturnType<NonNullable<FakeUserDataOptions['completeSetup']>>>) => void = () => undefined
    const { user } = setup({ completeSetup: () => new Promise((settle) => { finish = settle }) })
    await answerEverything(user)
    const before = head().querySelector(':scope > header h1')
    expect(before).toHaveTextContent(ONBOARDING_TITLE)
    await user.click(screen.getByRole('button', { name: 'Save setup' }))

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
    expect(within(head()).getByRole('progressbar', { name: 'Step 2 of 2' })).toBeInTheDocument()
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
