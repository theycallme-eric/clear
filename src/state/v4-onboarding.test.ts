/**
 * Workout V4 TASK-003 (#767) — REQ-003 / gallery clear-workout-v4 UI-D01:
 * equipment-centred onboarding on the actual Setup route, `/onboarding`.
 *
 * Offline proof of the five criteria, from the wizard as data, through the
 * client's commit, to the rendered route and its guard:
 *
 *   AC-V4-003-01  only Equipment (place name, gym setup, equipment) and Review
 *                 your setup, Step 1 of 2 then Step 2 of 2 under the pinned
 *                 title, Back keeps the edits, and no Goal, Experience or
 *                 Limitations question or hidden required answer;
 *   AC-V4-003-02  Save setup commits `complete_setup` with the place, its
 *                 equipment and the setup defaults with their version, sends
 *                 no Experience, and lands on Home with Generate available;
 *   AC-V4-003-03  a completed athlete is never routed through Setup, and a
 *                 commit for one rewrites none of their stored values;
 *   AC-V4-003-04  a failed commit stays on Review your setup with the existing
 *                 error, keeps the edits and marks nothing complete;
 *   AC-V4-003-05  the primary action is in the pinned footer, focus follows
 *                 the visible controls, and the step entrance honours reduced
 *                 motion.
 *
 * No SQL runs here: `onboarding-double.ts` transcribes `complete_setup` from
 * migration 31, and the backend proof is `e2e/v4/task-003-setup.spec.ts`.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import {
  COMMIT_FAILED_MESSAGE,
  COMMIT_FAILED_TITLE,
  CONTINUE_LABEL,
  GYM_SETUP_LEGEND,
  ONBOARDING_TITLE,
  PLACE_NAME_LABEL,
  RETRY_SETUP_LABEL,
  SAVE_SETUP_LABEL,
} from '../app/Onboarding'
import { createUserDataClient } from '../data/user-data'
import { notViableError, viabilityFailuresOf, type ViabilityFailure } from '../data/viability'
import { createError, ErrorCode, err, ok } from './errors'
import {
  blockedReason,
  CHOOSE_SETUP_REASON,
  EMPTY_DRAFT,
  EQUIPMENT,
  EQUIPMENT_BY_TIER,
  EXPERIENCE_LEVELS,
  GOALS,
  MOVEMENT_PATTERNS,
  NAME_PLACE_REASON,
  ONBOARDING_STEPS,
  onboardingReducer,
  SECTIONS,
  setupRefusalMessage,
  STEP_TITLES,
  TIERS,
  toSetupCommit,
  type OnboardingAction,
} from './onboarding'
import { QueryClient } from './query'
import {
  setupCommitSchema,
  V4_SETUP_DEFAULTS,
  type Location,
  type Profile,
  type SetupCommit,
} from './schemas'
import { locationsQueryKey, profileQueryKey } from './user-queries'
import {
  completeSetup,
  createOnboardingDouble,
  emptyStore,
  type OnboardingStore,
} from '../test/onboarding-double'
import { renderApp, signedIn } from '../test/render'
import {
  committedForSetup,
  createFakeUserDataClient,
  fixtureLocation,
  FIXTURE_USER_ID,
  notOnboardedProfile,
  onboardedProfile,
  type FakeUserDataOptions,
} from '../test/user-data-double'

const ROOT = resolve(import.meta.dirname, '../..')
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8')

const PLACE = 'Garage gym'

/** The athlete's own Equipment step: a home gym, renamed, its equipment edited. */
const ACTIONS: readonly OnboardingAction[] = [
  { type: 'tier', value: 'home' },
  { type: 'name', value: PLACE },
  { type: 'equipment', value: 'kettlebells' },
  { type: 'equipment', value: 'barbell' },
]

const draftOf = (actions: readonly OnboardingAction[]) => actions.reduce(onboardingReducer, EMPTY_DRAFT)

/** Every word a Goal, Experience or Limitations question could be asked in. */
const RETIRED_CHOICES = [...GOALS, ...EXPERIENCE_LEVELS, ...MOVEMENT_PATTERNS, ...SECTIONS].map(
  (option) => option.label,
)

// ─────────────────────────────────────────────────────────────────────────────
// Rendering helpers
// ─────────────────────────────────────────────────────────────────────────────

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

const main = () => screen.getByRole('main')

/** The one card the step is. */
function stepCard() {
  const cards = main().querySelectorAll<HTMLElement>('.clr-card')
  expect(cards).toHaveLength(1)
  return cards[0]!
}

function pinnedFooter() {
  const footer = main().querySelector<HTMLElement>('.clr-footer')
  expect(footer).not.toBeNull()
  return footer!
}

/** Screen's pinned head: the title's header, then the progress. */
function pinnedHead() {
  const head = main().querySelector<HTMLElement>(':scope > .clr-scroll-region > .clr-scroll-region__head')
  expect(head).not.toBeNull()
  return head!
}

/**
 * Arriving on a step checks what the step is: its heading in its one card,
 * the pinned title and Step n of 2 above it, and its actions in the footer.
 */
async function onStep(step: (typeof ONBOARDING_STEPS)[number]) {
  const heading = await screen.findByRole('heading', { level: 2, name: STEP_TITLES[step] })
  expect(stepCard()).toContainElement(heading)
  const n = ONBOARDING_STEPS.indexOf(step) + 1
  expect(pinnedHead().querySelector(':scope > header h1')).toHaveTextContent(ONBOARDING_TITLE)
  const progress = within(pinnedHead()).getByRole('progressbar', { name: `Step ${n} of 2` })
  expect(progress).toHaveAttribute('aria-valuenow', String(n))
  expect(progress).toHaveAttribute('aria-valuemax', '2')
  expect(screen.getAllByRole('progressbar')).toHaveLength(1)
  expect(within(stepCard()).queryByRole('button')).toBeNull()
  return heading
}

/** No question about Goal, Experience or Limitations, and no hidden one. */
function expectNoRetiredQuestion() {
  for (const name of ['Goal', 'Experience', 'Sections', 'Work around', 'Limitations']) {
    expect(screen.queryByRole('group', { name }), name).toBeNull()
    expect(screen.queryByRole('radiogroup', { name }), name).toBeNull()
    expect(screen.queryByRole('heading', { name }), name).toBeNull()
  }
  for (const label of RETIRED_CHOICES) {
    expect(screen.queryByRole('radio', { name: label }), label).toBeNull()
    expect(screen.queryByRole('checkbox', { name: label }), label).toBeNull()
  }
  expect(screen.queryByRole('textbox', { name: /^Note/ })).toBeNull()
  // Nothing hidden that a commit would wait on: every control in the document
  // is one the athlete can see and reach.
  for (const control of document.querySelectorAll('input, select, textarea')) {
    if ((control as HTMLInputElement).type === 'hidden') continue
    expect(control.closest('[hidden], [aria-hidden="true"], [inert]'), control.outerHTML).toBeNull()
  }
}

const placeName = () => screen.getByRole('textbox', { name: PLACE_NAME_LABEL })
const continueButton = () => within(pinnedFooter()).getByRole('button', { name: CONTINUE_LABEL })

async function answerEquipment(user: UserEvent) {
  await onStep('location')
  await user.click(screen.getByRole('radio', { name: 'Home gym' }))
  await user.clear(placeName())
  await user.type(placeName(), PLACE)
  await user.click(screen.getByRole('checkbox', { name: 'Kettlebells' }))
  await user.click(screen.getByRole('checkbox', { name: 'Barbell' }))
}

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-003-01
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-003-01 two steps: Equipment, then Review your setup', () => {
  it('declares exactly the two steps, under the approved names, and a draft that holds nothing else', () => {
    expect(ONBOARDING_STEPS).toEqual(['location', 'confirm'])
    expect(ONBOARDING_STEPS.map((step) => STEP_TITLES[step])).toEqual(['Equipment', 'Review your setup'])
    expect(Object.keys(STEP_TITLES).sort()).toEqual([...ONBOARDING_STEPS].sort())
    // The draft is the place, its setup and its equipment: no Goal,
    // Experience, section, limitation or note can be held, so none committed.
    expect(Object.keys(EMPTY_DRAFT).sort()).toEqual(['equipment', 'name', 'tier'])
    expect(Object.keys(draftOf(ACTIONS)).sort()).toEqual(['equipment', 'name', 'tier'])
  })

  it('names the place after its setup until the athlete names it, and keeps every edit on a repeated choice', () => {
    const home = onboardingReducer(EMPTY_DRAFT, { type: 'tier', value: 'home' })
    expect(home).toEqual({ tier: 'home', name: 'Home gym', equipment: EQUIPMENT_BY_TIER.home })
    // Another setup renames a place the athlete has not named.
    expect(onboardingReducer(home, { type: 'tier', value: 'full' }).name).toBe('Full gym')
    // A typed name is the athlete's, and no setup change overwrites it.
    const named = onboardingReducer(home, { type: 'name', value: PLACE })
    expect(onboardingReducer(named, { type: 'tier', value: 'full' }).name).toBe(PLACE)
    // A name typed before any setup is chosen is kept as well.
    const early = onboardingReducer(EMPTY_DRAFT, { type: 'name', value: PLACE })
    expect(onboardingReducer(early, { type: 'tier', value: 'minimal' }).name).toBe(PLACE)
    // Choosing the setup already chosen changes nothing: Back keeps the edits.
    const edited = draftOf(ACTIONS)
    expect(onboardingReducer(edited, { type: 'tier', value: 'home' })).toBe(edited)
    expect(onboardingReducer(edited, { type: 'name', value: PLACE })).toBe(edited)
  })

  it('requires only what Equipment shows: a gym setup and a place name', () => {
    expect(ONBOARDING_STEPS.map((step) => [step, blockedReason(step, EMPTY_DRAFT)])).toEqual([
      ['location', CHOOSE_SETUP_REASON],
      ['confirm', null],
    ])
    const home = onboardingReducer(EMPTY_DRAFT, { type: 'tier', value: 'home' })
    expect(blockedReason('location', home)).toBeNull()
    expect(blockedReason('location', onboardingReducer(home, { type: 'name', value: '   ' }))).toBe(
      NAME_PLACE_REASON,
    )
    // Equipment may be empty: the commit names that, not a hidden rule.
    const bare = EQUIPMENT_BY_TIER.home.reduce(
      (draft, value) => onboardingReducer(draft, { type: 'equipment', value }),
      home,
    )
    expect(bare.equipment).toEqual([])
    expect(blockedReason('location', bare)).toBeNull()
  })

  it('renders Equipment as place name, gym setup and equipment in one shared Card under the pinned Step 1 of 2', async () => {
    const { user } = setup()

    const heading = await onStep('location')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1, name: ONBOARDING_TITLE })).toBeInTheDocument()
    expect(heading.closest('.clr-card')).toBe(stepCard())
    expectNoRetiredQuestion()

    // Place name and gym setup are there from the start; the setup is a question.
    const card = within(stepCard())
    expect(card.getByRole('textbox', { name: PLACE_NAME_LABEL })).toHaveValue('')
    const gymSetup = card.getByRole('radiogroup')
    expect(gymSetup.closest('fieldset')?.querySelector('legend')).toHaveTextContent(GYM_SETUP_LEGEND)
    expect(within(gymSetup).getAllByRole('radio').map((radio) => radio.textContent)).toEqual(
      TIERS.map((tier) => tier.label),
    )
    for (const radio of within(gymSetup).getAllByRole('radio')) {
      expect(radio).toHaveAttribute('aria-checked', 'false')
    }
    expect(continueButton()).toBeDisabled()
    expect(card.getByText(CHOOSE_SETUP_REASON)).toBeInTheDocument()

    // Choosing a setup names the place and presets its equipment.
    await user.click(screen.getByRole('radio', { name: 'Home gym' }))
    expect(placeName()).toHaveValue('Home gym')
    const equipment = card.getByRole('group', { name: 'Equipment' })
    // Every catalog item, in the catalog's order.
    expect(within(equipment).getAllByRole('checkbox')).toEqual(
      EQUIPMENT.map((item) => within(equipment).getByRole('checkbox', { name: item.label })),
    )
    for (const item of EQUIPMENT) {
      const box = within(equipment).getByRole('checkbox', { name: item.label })
      if (EQUIPMENT_BY_TIER.home.includes(item.value)) expect(box).toBeChecked()
      else expect(box).not.toBeChecked()
    }
    expect(continueButton()).toBeEnabled()
    expectNoRetiredQuestion()

    // A blank name holds Continue and says so on the field itself.
    await user.clear(placeName())
    expect(continueButton()).toBeDisabled()
    expect(placeName()).toHaveAccessibleDescription(NAME_PLACE_REASON)
    expect(placeName()).toHaveAttribute('aria-invalid', 'true')
  })

  it('reviews the place and its equipment on Step 2 of 2, and Back returns to Equipment with every edit', async () => {
    const { user } = setup()
    await answerEquipment(user)
    await user.click(continueButton())

    await onStep('confirm')
    expectNoRetiredQuestion()
    const terms = [...stepCard().querySelectorAll('dt')].map((term) => term.textContent)
    const values = [...stepCard().querySelectorAll('dd')].map((value) => value.textContent)
    expect(terms).toEqual([PLACE_NAME_LABEL, GYM_SETUP_LEGEND, 'Equipment'])
    expect(values).toEqual([
      PLACE,
      'Home gym',
      'Bodyweight, Resistance bands, Foam roller, Dumbbells, Pull-up bar, Barbell',
    ])
    // Nothing about a program is presented as an answer the athlete gave.
    expect(stepCard()).not.toHaveTextContent(/balanced|experience|goal|limitation/i)
    expect(within(pinnedFooter()).getByRole('button', { name: SAVE_SETUP_LABEL })).toBeEnabled()

    await user.click(within(pinnedFooter()).getByRole('button', { name: 'Back' }))
    await onStep('location')
    expect(placeName()).toHaveValue(PLACE)
    expect(screen.getByRole('radio', { name: 'Home gym' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('checkbox', { name: 'Kettlebells' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Barbell' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Dumbbells' })).toBeChecked()
    expect(within(pinnedFooter()).queryByRole('button', { name: 'Back' })).toBeNull()
  })

  it('composes the shared owners only: Screen, Card and the design-system controls, never the gallery fixture', () => {
    const source = read('src/app/Onboarding.tsx')
    expect(source).toMatch(/import \{ Screen \} from '\.\/Screen'/)
    expect(source).toMatch(/import \{ Card \} from '\.\.\/ui\/card'/)
    expect(source).toMatch(/from '\.\.\/design-system\/index'/)
    for (const control of ['Button', 'Checkbox', 'ChoiceGroup', 'Input', 'Progress']) {
      expect(source, control).toMatch(new RegExp(`<${control}\\b`))
    }
    // No fixture controller, no gallery data, no internal design-system path.
    expect(source).not.toMatch(/from '\.\.\/dev\//)
    expect(source).not.toMatch(/design-system\/components\//)
    expect(source).not.toMatch(/gallery-workout-v4|WorkoutV4/)
    // And no retired question, by name.
    expect(source).not.toMatch(/EXPERIENCE_LEVELS|GOALS|MOVEMENT_PATTERNS|LIMITATIONS_|SECTION_PREVIEW/)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-003-02
// ─────────────────────────────────────────────────────────────────────────────

const TOKEN = 'token'
const URL_ = 'https://clear.test'
const ANON_KEY = 'anon'

function harness(initial: OnboardingStore = emptyStore()) {
  const double = createOnboardingDouble({ url: URL_, anonKey: ANON_KEY, users: { [TOKEN]: 'user' } }, initial)
  const bodies: unknown[] = []
  const client = createUserDataClient({
    auth: {
      getSession: async () =>
        ok({
          accessToken: TOKEN,
          refreshToken: 'refresh',
          expiresAt: Date.now() + 3_600_000,
          user: { id: 'user', email: 'lifter@example.test' },
        }),
    },
    supabase: {
      url: URL_,
      anonKey: ANON_KEY,
      fetch: async (input, init) => {
        bodies.push(JSON.parse(String(init?.body ?? 'null')))
        return double.fetch(input, init)
      },
    },
  })
  return { double, client, bodies }
}

describe('AC-V4-003-02 Save setup commits the place with default-provenance program values and no Experience', () => {
  it('turns the draft into a strict setup commit: the athlete’s place and equipment, the named defaults, no Experience', () => {
    const commit = toSetupCommit(draftOf(ACTIONS))
    expect(commit).toEqual({
      location_name: PLACE,
      location_tier: 'home',
      equipment: ['bodyweight', 'resistance_bands', 'foam_roller', 'dumbbells', 'pullup_bar', 'barbell'],
      goal_preset: V4_SETUP_DEFAULTS.goal_preset,
      enabled_sections: [...V4_SETUP_DEFAULTS.enabled_sections],
      defaults_version: V4_SETUP_DEFAULTS.defaults_version,
    } satisfies SetupCommit)
    expect(setupCommitSchema.parse(commit)).toEqual(commit)
    expect(commit).not.toHaveProperty('experience_level')
    // The name is committed as the athlete meant it, without stray spaces.
    expect(toSetupCommit(draftOf([...ACTIONS, { type: 'name', value: `  ${PLACE}  ` }]))?.location_name).toBe(PLACE)
    // Not a commit until Equipment is answered.
    expect(toSetupCommit(EMPTY_DRAFT)).toBeNull()
    expect(toSetupCommit(draftOf([{ type: 'tier', value: 'home' }, { type: 'name', value: ' ' }]))).toBeNull()
  })

  it('calls complete_setup with exactly the six arguments, none of them an Experience, and answers the committed rows', async () => {
    const { double, client, bodies } = harness()
    const commit = toSetupCommit(draftOf(ACTIONS))!

    const committed = await client.completeSetup(commit)

    expect(committed.ok, committed.ok ? '' : committed.error.message).toBe(true)
    expect(double.requests()).toEqual([{ method: 'POST', path: '/rpc/complete_setup' }])
    expect(bodies).toEqual([
      {
        p_location_name: PLACE,
        p_location_tier: 'home',
        p_equipment: commit.equipment,
        p_goal_preset: V4_SETUP_DEFAULTS.goal_preset,
        p_sections: [...V4_SETUP_DEFAULTS.enabled_sections],
        p_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
      },
    ])
    const stored = double.store()
    expect(stored.profile).toMatchObject({
      experience_level: null,
      goal_preset: V4_SETUP_DEFAULTS.goal_preset,
      enabled_sections: [...V4_SETUP_DEFAULTS.enabled_sections],
      program_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
    })
    expect(stored.profile.onboarded_at).not.toBeNull()
    expect(stored.locations).toEqual([expect.objectContaining({ name: PLACE, tier: 'home', is_default: true })])
    expect(stored.equipment[stored.locations[0]!.id]).toEqual(commit.equipment)
    expect(stored.constraints).toEqual([])
    if (committed.ok) expect(committed.value).toEqual({ profile: stored.profile, location: stored.locations[0] })
  })

  it('refuses to send a payload carrying an Experience or a blank place, before any request', async () => {
    const { double, client } = harness()
    const commit = toSetupCommit(draftOf(ACTIONS))!

    const withExperience = await client.completeSetup({ ...commit, experience_level: 'some' } as SetupCommit)
    const blank = await client.completeSetup({ ...commit, location_name: '  ' })

    expect(withExperience.ok).toBe(false)
    expect(blank.ok).toBe(false)
    expect(double.requests()).toEqual([])
    expect(double.store()).toEqual(emptyStore())
  })

  it.each(TIERS.map((tier) => tier.value))('commits every unedited %s setup with the defaults', async (tier) => {
    const { double, client } = harness()

    const committed = await client.completeSetup(toSetupCommit(draftOf([{ type: 'tier', value: tier }]))!)

    expect(committed.ok, committed.ok ? '' : committed.error.message).toBe(true)
    expect(double.store().profile.onboarded_at).not.toBeNull()
    expect(double.store().equipment[double.store().locations[0]!.id]).toEqual(EQUIPMENT_BY_TIER[tier])
  })

  it('saves through completeSetup once, never the old interview commit, and lands on Home with Generate available', async () => {
    const { user, userData, queryClient } = setup()

    await answerEquipment(user)
    await user.click(continueButton())
    await onStep('confirm')
    await user.click(within(pinnedFooter()).getByRole('button', { name: SAVE_SETUP_LABEL }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Generate workout' })).toBeEnabled()

    const expected = toSetupCommit(draftOf(ACTIONS))
    expect(userData.setupCalls).toEqual([expected])
    expect(userData.onboardingCalls).toEqual([])
    expect(userData.preferenceWrites).toEqual([])

    // What the guard and Generate read next is what the commit answered, so
    // Home stays Home: the cached profile is onboarded with the defaults' stamp.
    const committed = committedForSetup(expected!)
    expect(queryClient.getState<Profile | null>(profileQueryKey(FIXTURE_USER_ID))).toEqual({
      status: 'ready',
      data: committed.profile,
    })
    expect(queryClient.getState<Location[]>(locationsQueryKey(FIXTURE_USER_ID))).toEqual({
      status: 'ready',
      data: [committed.location],
    })
    expect(committed.profile.experience_level).toBeNull()
    expect(committed.profile.program_defaults_version).toBe(V4_SETUP_DEFAULTS.defaults_version)
    expect(screen.queryByRole('heading', { name: ONBOARDING_TITLE })).toBeNull()
  })

  it('is not sent back to Setup when the app opens again after the commit', async () => {
    // A fresh app over the profile the commit stored: the onboarding guard
    // reads it from the server, not from the cache the screen seeded.
    const stored = committedForSetup(toSetupCommit(draftOf(ACTIONS))!)
    const userData = createFakeUserDataClient({
      profile: async () => ok(stored.profile),
      locations: async () => ok([stored.location]),
    })
    renderApp(['/onboarding'], signedIn({ userData, queryClient: new QueryClient() }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Generate workout' })).toBeEnabled()
    expect(screen.queryByRole('heading', { level: 1, name: ONBOARDING_TITLE })).toBeNull()
    expect(userData.setupCalls).toEqual([])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-003-03
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-003-03 a completed athlete never repeats Setup, and keeps every stored value', () => {
  /** A legacy-interview athlete: answered goal, experience, sections and a limitation. */
  const LEGACY_PROFILE = onboardedProfile({
    goal_preset: 'hypertrophy',
    experience_level: 'confident',
    enabled_sections: ['warmup', 'primary_lift', 'accessory', 'cooldown'],
    program_defaults_version: null,
  })

  it.each(['/onboarding', '/'])('opening %s lands on Home with Generate available and writes nothing', async (path) => {
    const userData = createFakeUserDataClient({
      profile: async () => ok(LEGACY_PROFILE),
      locations: async () => ok([fixtureLocation()]),
    })
    const queryClient = new QueryClient()
    renderApp([path], signedIn({ userData, queryClient }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Generate workout' })).toBeEnabled()
    expect(screen.queryByRole('heading', { name: ONBOARDING_TITLE })).toBeNull()
    expect(userData.setupCalls).toEqual([])
    expect(userData.onboardingCalls).toEqual([])
    expect(userData.preferenceWrites).toEqual([])
    expect(userData.locationWrites).toEqual([])
    expect(queryClient.getState<Profile | null>(profileQueryKey(FIXTURE_USER_ID))).toEqual({
      status: 'ready',
      data: LEGACY_PROFILE,
    })
  })

  it('keeps a completed profile’s goal, experience, sections, stamp, limitations and places even if a setup commit arrives', async () => {
    const legacy: OnboardingStore = {
      profile: LEGACY_PROFILE,
      locations: [fixtureLocation({ name: 'Old place', tier: 'full' })],
      equipment: { [fixtureLocation().id]: [...EQUIPMENT_BY_TIER.full] },
      constraints: [
        { scope: 'movement_pattern', action: 'exclude', persistence: 'persistent', target_pattern: 'power', note: 'Old wrist injury' },
      ],
    }

    const outcome = completeSetup(legacy, {
      p_location_name: PLACE,
      p_location_tier: 'home',
      p_equipment: [...EQUIPMENT_BY_TIER.home],
      p_goal_preset: V4_SETUP_DEFAULTS.goal_preset,
      p_sections: [...V4_SETUP_DEFAULTS.enabled_sections],
      p_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
    })

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.store.profile).toEqual(LEGACY_PROFILE)
    expect(outcome.store.constraints).toEqual(legacy.constraints)
    expect(outcome.store.locations.find((location) => location.name === 'Old place')).toMatchObject({ tier: 'full' })
    expect(outcome.store.equipment[fixtureLocation().id]).toEqual(EQUIPMENT_BY_TIER.full)
  })

  it('holds the transcription to migration 31: first setup only, no Experience written, constraints untouched', () => {
    const sql = read('supabase/migrations/20261203000031_v4_additive_contracts.sql')
    const body = sql.slice(sql.indexOf('create or replace function public.complete_setup('))
    const fn = body.slice(0, body.indexOf('$$;'))
    expect(fn).toContain('if v_onboarded_at is null then')
    expect(fn).toContain('when onboarded_at is null then p_defaults_version')
    expect(fn).toContain('onboarded_at             = coalesce(onboarded_at, now())')
    const update = fn.slice(fn.indexOf('update public.profiles'))
    expect(update.slice(0, update.indexOf('returning'))).not.toContain('experience_level')
    expect(fn).not.toMatch(/(insert into|update|delete from) public\.user_constraints/)
    expect(fn).not.toContain('p_experience_level')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-003-04
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-003-04 a failed commit keeps the athlete on Review your setup with their edits', () => {
  it('shows the existing actionable error, keeps every edit, marks nothing complete, and retries the same payload', async () => {
    let attempt = 0
    const { user, userData, queryClient } = setup({
      completeSetup: async (commit) => {
        attempt += 1
        return attempt === 1
          ? err(createError(ErrorCode.NETWORK_SERVER_ERROR, { details: { status: 503 } }))
          : ok(committedForSetup(commit))
      },
    })

    await answerEquipment(user)
    await user.click(continueButton())
    await onStep('confirm')
    await user.click(within(pinnedFooter()).getByRole('button', { name: SAVE_SETUP_LABEL }))

    const alert = await screen.findByRole('alert')
    await onStep('confirm')
    expect(stepCard()).toContainElement(alert)
    expect(within(alert).getByText(COMMIT_FAILED_TITLE)).toBeInTheDocument()
    expect(within(stepCard()).getByText(COMMIT_FAILED_MESSAGE)).toBeInTheDocument()
    expect(within(stepCard()).getByText(PLACE)).toBeInTheDocument()
    expect(within(pinnedFooter()).getByRole('button', { name: RETRY_SETUP_LABEL })).toBeEnabled()
    // No partial profile: still not onboarded, no place cached.
    expect(queryClient.getState<Profile | null>(profileQueryKey(FIXTURE_USER_ID))).toEqual({
      status: 'ready',
      data: notOnboardedProfile(),
    })
    expect(queryClient.getState<Location[]>(locationsQueryKey(FIXTURE_USER_ID))).toEqual({ status: 'ready', data: [] })

    // Back keeps the edits; the same draft is retried.
    await user.click(within(pinnedFooter()).getByRole('button', { name: 'Back' }))
    await onStep('location')
    expect(placeName()).toHaveValue(PLACE)
    expect(screen.getByRole('checkbox', { name: 'Barbell' })).toBeChecked()
    await user.click(continueButton())
    await onStep('confirm')
    await user.click(within(pinnedFooter()).getByRole('button', { name: RETRY_SETUP_LABEL }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument()
    expect(userData.setupCalls).toHaveLength(2)
    expect(userData.setupCalls[1]).toEqual(userData.setupCalls[0])
  })

  it('stores nothing when the commit is refused, and names only the remedy Setup has', async () => {
    const { double, client } = harness()
    const bare = toSetupCommit(
      EQUIPMENT_BY_TIER.minimal.reduce<typeof EMPTY_DRAFT>(
        (draft, value) => onboardingReducer(draft, { type: 'equipment', value }),
        draftOf([{ type: 'tier', value: 'minimal' }]),
      ),
    )!
    expect(bare.equipment).toEqual([])

    const committed = await client.completeSetup(bare)

    expect(committed.ok).toBe(false)
    expect(double.store()).toEqual(emptyStore())
    if (committed.ok) return
    expect(viabilityFailuresOf(committed.error).length).toBeGreaterThan(0)
    expect(committed.error.message).toMatch(/can be done with no equipment chosen\. Add equipment to your setup\.$/)
    expect(committed.error.message).not.toMatch(/turn off|work around less|Recovery sessions/i)
  })

  it('shows a refusal on Review your setup, stores nothing, and clears it once the equipment is changed', async () => {
    const { double, client } = harness()
    const { user, userData, queryClient } = setup({ completeSetup: (commit) => client.completeSetup(commit) })

    await onStep('location')
    await user.click(screen.getByRole('radio', { name: 'Minimal' }))
    for (const name of ['Bodyweight', 'Resistance bands', 'Foam roller']) {
      await user.click(screen.getByRole('checkbox', { name }))
    }
    await user.click(continueButton())
    await onStep('confirm')
    await user.click(within(pinnedFooter()).getByRole('button', { name: SAVE_SETUP_LABEL }))

    const alert = await screen.findByRole('alert')
    expect(alert.tagName).toBe('P')
    expect(alert).toHaveTextContent(/Add equipment to your setup\.$/)
    expect(screen.queryByText(COMMIT_FAILED_TITLE)).toBeNull()
    expect(double.store()).toEqual(emptyStore())
    expect(queryClient.getState<Profile | null>(profileQueryKey(FIXTURE_USER_ID))).toEqual({
      status: 'ready',
      data: notOnboardedProfile(),
    })

    await user.click(within(pinnedFooter()).getByRole('button', { name: 'Back' }))
    await onStep('location')
    await user.click(screen.getByRole('checkbox', { name: 'Bodyweight' }))
    await user.click(continueButton())
    await onStep('confirm')
    expect(screen.queryByRole('alert')).toBeNull()
    await user.click(within(pinnedFooter()).getByRole('button', { name: SAVE_SETUP_LABEL }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument()
    expect(userData.setupCalls.map((commit) => commit.equipment)).toEqual([[], ['bodyweight']])
    expect(double.store().profile.onboarded_at).not.toBeNull()
  })

  it('words every refusal class without a section or limitation control Setup does not have', () => {
    const failure = (overrides: Partial<ViabilityFailure>): ViabilityFailure => ({
      section: 'primary_lift',
      failureClass: 'missing_equipment',
      incompatibleChoice: { kind: 'equipment', equipment: ['bodyweight'] },
      goals: ['balanced'],
      focuses: [],
      blocksProposedGoal: true,
      ...overrides,
    })
    const message = setupRefusalMessage([
      failure({}),
      failure({ section: 'mobility', blocksProposedGoal: false }),
      failure({ section: 'core', failureClass: 'catalog_gap', incompatibleChoice: { kind: 'section', section: 'core' } }),
      failure({
        section: 'accessory',
        failureClass: 'athlete_exclusion',
        incompatibleChoice: { kind: 'exclusion', exclusions: [{ scope: 'movement_pattern', target: 'pull' }] },
      }),
    ])
    expect(message).toContain('Nothing in Mobility and Primary lift can be done with the equipment you chose (Bodyweight). Add equipment to your setup.')
    expect(message).toContain('CLEAR has no exercises for Core yet.')
    expect(message).toContain('Working around Pulling leaves nothing for Accessory.')
    expect(message).not.toMatch(/turn off|work around less|Recovery sessions always/i)
    // The error the client builds from it is the refusal the screen shows.
    expect(viabilityFailuresOf(notViableError([failure({})], setupRefusalMessage([failure({})])))).toHaveLength(1)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// AC-V4-003-05
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-003-05 reachable primary action, visible focus order and reduced motion', () => {
  it('keeps the primary action in the pinned footer on both steps, never inside the scrolling card', async () => {
    const { user } = setup()
    await onStep('location')
    const scroller = screen.getByRole('region', { name: `${ONBOARDING_TITLE} content` })
    expect(scroller).not.toContainElement(pinnedFooter())
    expect(continueButton()).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Full gym' }))
    expect(continueButton()).toBeEnabled()
    await user.click(continueButton())
    await onStep('confirm')
    const save = within(pinnedFooter()).getByRole('button', { name: SAVE_SETUP_LABEL })
    // The primary is first in the footer's stack, Back after it.
    expect(within(pinnedFooter()).getAllByRole('button').map((button) => button.textContent)).toEqual([
      SAVE_SETUP_LABEL,
      'Back',
    ])
    expect(scroller).not.toContainElement(save)
  })

  it('tabs through Equipment in the order its controls are drawn, every stop named, ending on Continue', async () => {
    const { user } = setup()
    await onStep('location')
    await user.click(screen.getByRole('radio', { name: 'Home gym' }))
    ;(document.activeElement as HTMLElement | null)?.blur()

    const expected = [
      placeName(),
      screen.getByRole('radio', { name: 'Home gym' }),
      ...EQUIPMENT.map((item) => screen.getByRole('checkbox', { name: item.label })),
      continueButton(),
    ]
    const reached: Element[] = []
    for (let presses = 0; presses < 40 && reached.length < expected.length; presses += 1) {
      await user.tab()
      const active = document.activeElement
      if (active === null || active === document.body) continue
      expect(active, 'a focus stop has no accessible name').toHaveAccessibleName(/\S/)
      if (expected.includes(active as HTMLElement) && !reached.includes(active)) reached.push(active)
    }
    expect(reached).toEqual(expected)
    // The other setups are one radio group stop, not four.
    for (const name of ['Minimal', 'Building gym', 'Full gym']) {
      expect(screen.getByRole('radio', { name })).toHaveAttribute('tabindex', '-1')
    }
  })

  it('enters each step with the shared route motion, which reduced motion turns off', async () => {
    const { user } = setup()
    const heading = await onStep('location')
    expect(heading.closest('.route-enter-forward')).not.toBeNull()
    await user.click(screen.getByRole('radio', { name: 'Home gym' }))
    await user.click(continueButton())
    await onStep('confirm')
    await user.click(within(pinnedFooter()).getByRole('button', { name: 'Back' }))
    const back = await onStep('location')
    expect(back.closest('.route-enter-back')).not.toBeNull()

    // The shared motion owner stops both under the device setting.
    const css = read('src/design-system/css/motion.css')
    const reduced = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce) {'))
    expect(reduced).toMatch(/\.route-enter-forward, \.route-enter-back/)
    await waitFor(() => expect(document.title).toBe(`${ONBOARDING_TITLE} · CLEAR`))
  })
})
