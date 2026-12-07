import type { Locator, Page, Route } from '@playwright/test'

import { namespaceId } from '../../scripts/e2e/namespace.mjs'
import { EQUIPMENT, EQUIPMENT_BY_TIER, EXPERIENCE_LEVELS, GOALS, MOVEMENT_PATTERNS, SECTIONS } from '../../src/state/onboarding'
import { V4_SETUP_DEFAULTS } from '../../src/state/schemas'

import { expect, test } from '../fixtures'
import { backend } from '../support/backend'
import { routeEntrySettled } from '../support/route-entry'

/**
 * Workout V4 TASK-003 (#767) — REQ-003 / gallery clear-workout-v4 UI-D01, on
 * the actual Setup route (`/onboarding`, TASK-001), against the disposable
 * backend.
 *
 * JOURNEY-001, completion owner:
 *
 *   ENTRY-001  a signed-in athlete without a completed setup opens the app,
 *              chooses the place name, gym setup and equipment, continues,
 *              reviews and saves;
 *   ENTRY-002  a signed-in athlete whose earlier onboarding stored a goal,
 *              experience, limitations and a place opens the app.
 *
 *   AC-V4-003-01  only Equipment (place name, gym setup, equipment) and Review
 *                 your setup, under the pinned title with Step 1 of 2 then
 *                 Step 2 of 2; Back returns to Equipment with the edits; no
 *                 Goal, Experience or Limitations question;
 *   AC-V4-003-02  Save setup commits `complete_setup` with the place, its
 *                 equipment and the setup defaults with their version — read
 *                 back from the database, Experience still NULL — and lands on
 *                 Home with Generate available; a reload stays Home;
 *   AC-V4-003-03  the completed athlete is never routed through Setup and
 *                 every stored value is unchanged afterwards;
 *   AC-V4-003-04  a failed commit keeps the athlete on Review your setup with
 *                 the existing error and their edits, and nothing is marked
 *                 complete; the retry then saves;
 *   AC-V4-003-05  the primary action stays reachable at 390×844 and 320×568,
 *                 focus follows the visible controls, and reduced motion is
 *                 respected.
 *
 * Each test owns one namespaced athlete and every athlete is deleted even
 * when a walk fails. No generation request is made: the Generate function is
 * refused at the network edge and its call count asserted zero.
 */

const SESSION_STORAGE_KEY = 'clear.auth.session'
const TITLE = 'Set up CLEAR'
const HOME_HEADING = 'Today'
const GENERATE_LABEL = 'Generate workout'
const GOAL_CORRECTION_TITLE = 'Set your goal in Settings'
const COMMIT_FAILED_TITLE = 'Your setup didn’t save'
const COMMIT_FAILED_MESSAGE = 'Nothing was stored, and your answers are still here. Try again when you’re ready.'

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, HEAD, POST, PATCH, DELETE, OPTIONS',
}

/** The six arguments `complete_setup` takes; none of them an Experience. */
const SETUP_ARGS = [
  'p_defaults_version',
  'p_equipment',
  'p_goal_preset',
  'p_location_name',
  'p_location_tier',
  'p_sections',
]

/** The legacy values an earlier five-step onboarding stored; none is a V4 default. */
const LEGACY = {
  goal_preset: 'hypertrophy',
  experience_level: 'confident',
  enabled_sections: ['warmup', 'primary_lift', 'accessory', 'cooldown'],
} as const

type Role = 'journey' | 'failure' | 'focus' | 'legacy'

interface Actor {
  id: string
  email: string
  token: string
  refreshToken: string
}

/** Unix milliseconds encoded in the access token. */
function expiryOf(accessToken: string): number {
  const payload = accessToken.split('.')[1] ?? ''
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as { exp?: number }
  return typeof claims.exp === 'number' ? claims.exp * 1000 : Date.now() + 60 * 60 * 1000
}

const equipmentLabel = (value: string) => {
  const option = EQUIPMENT.find((candidate) => candidate.value === value)
  if (option === undefined) throw new Error(`no equipment "${value}"`)
  return option.label
}

const stepCard = (page: Page) => page.locator('main .clr-card')
const footer = (page: Page) => page.locator('main .clr-footer')
const placeName = (page: Page) => page.getByRole('textbox', { name: 'Place name', exact: true })
const tier = (page: Page, label: string) => page.getByRole('radio', { name: new RegExp(`^${label}`) })
const equipmentGroup = (page: Page) => page.getByRole('group', { name: 'Equipment', exact: true })
const equipmentBox = (page: Page, value: string) =>
  equipmentGroup(page).getByRole('checkbox', { name: equipmentLabel(value), exact: true })
const action = (page: Page, name: string) => footer(page).getByRole('button', { name, exact: true })
const scroller = (page: Page) => page.getByRole('region', { name: `${TITLE} content`, exact: true })

/**
 * AC-V4-003-01 on the rendered route: the pinned title over Step n of 2, one
 * shared Card headed by the step, and no retired question anywhere.
 */
async function expectStep(page: Page, n: 1 | 2) {
  const heading = n === 1 ? 'Equipment' : 'Review your setup'
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(TITLE)
  await expect(stepCard(page)).toHaveCount(1)
  await expect(stepCard(page).getByRole('heading', { level: 2, name: heading, exact: true })).toBeVisible()
  await expect(stepCard(page).locator('.clr-card__bar')).toBeVisible()

  // TASK-025's pinned head: the title's header, then the progress, outside the scroller.
  const head = page.locator('main .clr-scroll-region__head')
  await expect(head).toHaveCount(1)
  await expect(head.locator(':scope > header.clr-setup-header h1')).toHaveText(TITLE)
  const progress = head.locator(':scope > .clr-setup-progress').getByRole('progressbar', { name: `Step ${n} of 2`, exact: true })
  await expect(progress).toBeVisible()
  await expect(progress).toHaveAttribute('aria-valuenow', String(n))
  await expect(progress).toHaveAttribute('aria-valuemax', '2')
  await expect(page.getByRole('progressbar')).toHaveCount(1)
  await expect(head.getByText(`Step ${n} of 2`, { exact: true })).toBeVisible()

  // No Goal, Experience or Limitations question, and nothing hidden waiting on one.
  for (const name of ['Goal', 'Experience', 'Sections', 'Work around', 'Limitations']) {
    await expect(page.getByRole('group', { name, exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name, exact: true })).toHaveCount(0)
  }
  for (const option of [...GOALS, ...EXPERIENCE_LEVELS, ...MOVEMENT_PATTERNS, ...SECTIONS]) {
    await expect(page.getByRole('radio', { name: option.label, exact: true })).toHaveCount(0)
    await expect(page.getByRole('checkbox', { name: option.label, exact: true })).toHaveCount(0)
  }
  await expect(page.getByRole('textbox', { name: /^Note/ })).toHaveCount(0)
  const hidden = await page.evaluate(() =>
    [...document.querySelectorAll('main input:not([type="hidden"]), main textarea, main select')]
      .filter((control) => control.closest('[hidden], [aria-hidden="true"], [inert]') !== null)
      .map((control) => control.outerHTML),
  )
  expect(hidden, 'a hidden control the commit could wait on').toEqual([])
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    'Setup scrolls sideways',
  ).toBe(true)
}

/** The equipment ticked on screen, as catalog ids, in the catalog's order. */
async function shownEquipment(page: Page) {
  const ticked: string[] = []
  for (const item of EQUIPMENT) {
    if (await equipmentBox(page, item.value).isChecked()) ticked.push(item.value)
  }
  return ticked
}

/** The primary action is on screen, unobscured, at the current viewport. */
async function expectReachable(page: Page, button: Locator) {
  await expect(button).toBeVisible()
  const box = await button.boundingBox()
  const viewport = page.viewportSize()
  if (box === null || viewport === null) throw new Error('the primary action has no box')
  expect(box.y, 'the primary action starts above the viewport').toBeGreaterThanOrEqual(0)
  expect(box.y + box.height, 'the primary action ends below the viewport').toBeLessThanOrEqual(viewport.height + 1)
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1)
  const hit = await button.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return top !== null && element.contains(top)
  })
  expect(hit, 'something covers the primary action').toBe(true)
}

/**
 * From the first control in `expected`, Tab reaches each of the others in
 * that order, without reaching a later one first or wrapping back to an
 * earlier one, and every stop on the way carries an accessible name.
 *
 * It starts by focusing the first control rather than by blurring: Chromium
 * keeps its sequential-focus starting point at a blurred element, so "from
 * the top of the document" would depend on whatever was clicked last.
 */
async function expectFocusOrder(page: Page, expected: readonly Locator[]) {
  const handles = await Promise.all(
    expected.map(async (locator) => {
      const handle = await locator.elementHandle()
      if (handle === null) throw new Error(`${locator.toString()} is not on the screen`)
      return handle
    }),
  )
  await expected[0].focus()
  await expect(expected[0]).toBeFocused()
  await expect(page.locator(':focus'), 'a focus stop has no accessible name').toHaveAccessibleName(/\S/)

  let presses = 0
  for (let target = 1; target < handles.length; target += 1) {
    for (;;) {
      expect(presses, `Tab never reached ${expected[target].toString()}`).toBeLessThan(80)
      await page.keyboard.press('Tab')
      presses += 1
      await expect(page.locator(':focus'), 'a focus stop has no accessible name').toHaveAccessibleName(/\S/)
      const reached = await page.evaluate(
        (elements) => (elements as Element[]).indexOf(document.activeElement as Element),
        handles,
      )
      if (reached === -1) continue
      expect(reached, `focus reached ${expected[reached].toString()} out of order`).toBe(target)
      break
    }
  }
  await Promise.all(handles.map((handle) => handle.dispose()))
}

/**
 * Opens `path` as a new document, as typing it or a bookmark would, and
 * returns once that document has loaded — never while the old one is still
 * the page, so a URL check after it cannot read the address it left.
 */
async function openDirectly(page: Page, path: string) {
  const loaded = page.waitForEvent('load')
  await page.evaluate((target) => {
    window.setTimeout(() => window.location.assign(target), 0)
  }, path)
  await loaded
}

/** Nothing animating, and nothing left blank by a silenced animation. */
async function expectAtRest(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() =>
        document
          .getAnimations()
          .filter((animation) => animation.playState === 'running')
          .map((animation) => (animation as Animation & { animationName?: string }).animationName ?? 'unnamed'),
      ),
    )
    .toEqual([])
  const blanked = await page.evaluate(() =>
    // Native checkbox inputs are drawn by their box and label (U09), so the
    // labels stand for them here.
    [...document.querySelectorAll('h1, main h2, main p, main button, main label, main dt, main dd, main input:not([type="checkbox"])')]
      .filter((element) => {
        const style = getComputedStyle(element)
        return style.opacity === '0' || style.visibility === 'hidden'
      })
      .map((element) => `${element.tagName.toLowerCase()}.${element.className}`),
  )
  expect(blanked).toEqual([])
}

/**
 * Every write the browser attempts to the setup's tables or commits, and every
 * generation call. A completed athlete's open makes none of them; nothing here
 * may generate.
 */
function recordTraffic(page: Page) {
  const writes: string[] = []
  const generations: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    const method = request.method()
    if (pathname.endsWith('/functions/v1/generate-workout')) {
      if (method !== 'OPTIONS') generations.push(`${method} ${pathname}`)
      return
    }
    if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return
    if (
      /\/rpc\/(complete_setup|complete_onboarding|save_location|set_default_location)$/.test(pathname) ||
      /\/rest\/v1\/(profiles|locations|location_equipment|user_constraints)$/.test(pathname)
    ) {
      writes.push(`${method} ${pathname}`)
    }
  })
  return { writes, generations }
}

test.describe('V4 TASK-003 — equipment-centred Setup on the actual route, against the disposable backend', () => {
  test.skip(!backend.available, backend.reason)
  test.describe.configure({ mode: 'serial' })

  let client: ReturnType<typeof backend.client>
  const emails = {} as Record<Role, string>
  const actors = {} as Record<Role, Actor>

  /** The database's own answer, read as the athlete (RLS applies). */
  async function readStored(actor: Actor) {
    const profiles = await client.selectAs(
      'profiles',
      {
        select: 'goal_preset,experience_level,enabled_sections,program_defaults_version,onboarded_at,weight_unit',
        id: `eq.${actor.id}`,
      },
      actor.token,
    )
    expect(profiles.ok, `reading the profile (status ${profiles.status})`).toBe(true)
    const rows = profiles.body as Array<Record<string, unknown>>
    expect(rows).toHaveLength(1)

    const locations = await client.selectAs(
      'locations',
      { select: 'id,name,tier,is_default', user_id: `eq.${actor.id}`, order: 'name' },
      actor.token,
    )
    expect(locations.ok, `reading the places (status ${locations.status})`).toBe(true)
    const places = locations.body as Array<{ id: string; name: string; tier: string; is_default: boolean }>
    const equipment: Record<string, string[]> = {}
    for (const place of places) {
      const held = await client.selectAs(
        'location_equipment',
        { select: 'equipment_id', location_id: `eq.${place.id}`, order: 'equipment_id' },
        actor.token,
      )
      expect(held.ok, `reading ${place.name}'s equipment (status ${held.status})`).toBe(true)
      equipment[place.name] = (held.body as Array<{ equipment_id: string }>).map((row) => row.equipment_id).sort()
    }

    const constraints = await client.selectAs(
      'user_constraints',
      { select: 'scope,action,persistence,target_pattern,note', user_id: `eq.${actor.id}`, order: 'target_pattern' },
      actor.token,
    )
    expect(constraints.ok, `reading the limitations (status ${constraints.status})`).toBe(true)

    return { profile: rows[0], places, equipment, constraints: constraints.body as unknown[] }
  }

  /** The athlete's session, written before any app script runs and only once. */
  async function signIn(page: Page, actor: Actor) {
    await page.addInitScript(
      ({ key, value }) => {
        if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value)
      },
      {
        key: SESSION_STORAGE_KEY,
        value: JSON.stringify({
          accessToken: actor.token,
          refreshToken: actor.refreshToken,
          expiresAt: expiryOf(actor.token),
          user: { id: actor.id, email: actor.email },
        }),
      },
    )
  }

  /** Generation is never called from this spec; refuse it at the edge if it were. */
  async function refuseGeneration(page: Page) {
    await page.route('**/functions/v1/generate-workout', (route: Route) =>
      route.request().method() === 'OPTIONS'
        ? route.fulfill({ status: 204, headers: CORS })
        : route.abort('blockedbyclient'),
    )
  }

  async function provision(role: Role, projectName: string): Promise<Actor> {
    const email = `clear-e2e-${namespaceId()}-${projectName}-v4-setup-${role}@example.com`
    emails[role] = email
    const prior = await client.findUserByEmail(email)
    if (prior) await client.deleteUser(prior.id)
    const created = await client.ensureConfirmedUser(email)
    const session = await client.mintSession(email)
    return { id: created.id, email, token: session.accessToken, refreshToken: session.refreshToken }
  }

  test.beforeAll(async ({ browserName }, testInfo) => {
    void browserName
    client = backend.client()
    for (const role of ['journey', 'failure', 'focus'] as const) {
      actors[role] = await provision(role, testInfo.project.name)
    }

    // ENTRY-002: an athlete the earlier five-step onboarding completed.
    actors.legacy = await provision('legacy', testInfo.project.name)
    const onboarded = await client.rpcAs(
      'complete_onboarding',
      {
        p_location_name: `V4 legacy gym ${namespaceId()}`,
        p_location_tier: 'home',
        p_equipment: ['bodyweight', 'dumbbells'],
        p_experience_level: LEGACY.experience_level,
        p_goal_preset: LEGACY.goal_preset,
        p_sections: [...LEGACY.enabled_sections],
        p_avoid_patterns: ['power'],
        p_note: 'Old wrist injury',
      },
      actors.legacy.token,
    )
    expect(onboarded.ok, `onboarding the legacy athlete (status ${onboarded.status})`).toBe(true)
  })

  test.afterAll(async () => {
    if (!client) return
    for (const email of Object.values(emails)) {
      const provisioned = await client.findUserByEmail(email)
      if (provisioned) await client.deleteUser(provisioned.id)
      expect(await client.findUserByEmail(email), `${email} outlived the run`).toBeNull()
    }
  })

  test('JOURNEY-001 ENTRY-001 — Equipment, Review your setup, Save setup; Home with Generate, and a reload stays Home', async ({
    page,
    visit,
    checkA11y,
  }, testInfo) => {
    test.setTimeout(150_000)
    const actor = actors.journey
    const traffic = recordTraffic(page)
    await refuseGeneration(page)
    await signIn(page, actor)

    // The starting point: a profile the signup made, not yet set up.
    const before = await readStored(actor)
    expect(before.profile).toMatchObject({ onboarded_at: null, experience_level: null, program_defaults_version: null })
    expect(before.places).toEqual([])

    // Setup, opened; and the guard sends a not-set-up athlete from Home to it.
    await visit('/onboarding')
    await routeEntrySettled(page)
    await openDirectly(page, '/')
    await expect(page).toHaveURL((url) => url.pathname === '/onboarding', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(TITLE)
    await routeEntrySettled(page)
    await checkA11y()

    // ── Equipment, Step 1 of 2 ──────────────────────────────────────────────
    await expectStep(page, 1)
    await expect(placeName(page)).toHaveValue('')
    for (const option of ['Minimal', 'Home gym', 'Building gym', 'Full gym']) {
      await expect(tier(page, option)).toHaveAttribute('aria-checked', 'false')
    }
    await expect(action(page, 'Continue')).toBeDisabled()
    await expect(stepCard(page)).toContainText('Choose the setup closest to yours.')

    await tier(page, 'Home gym').click()
    await expect(tier(page, 'Home gym')).toHaveAttribute('aria-checked', 'true')
    await expect(placeName(page)).toHaveValue('Home gym')
    expect(await shownEquipment(page)).toEqual([...EQUIPMENT_BY_TIER.home])

    const place = `V4 setup place ${namespaceId()}`
    await placeName(page).fill(place)
    await equipmentBox(page, 'kettlebells').setChecked(false)
    await equipmentBox(page, 'barbell').setChecked(true)
    const chosen = EQUIPMENT.map((item) => item.value).filter(
      (value) => value === 'barbell' || (value !== 'kettlebells' && EQUIPMENT_BY_TIER.home.includes(value)),
    )
    expect(await shownEquipment(page)).toEqual(chosen)
    await checkA11y()
    await page.screenshot({ path: testInfo.outputPath('setup-v4-equipment.png'), fullPage: true })

    // ── Review your setup, Step 2 of 2 ──────────────────────────────────────
    await action(page, 'Continue').click()
    await expectStep(page, 2)
    await routeEntrySettled(page)
    await checkA11y()
    const review = stepCard(page).locator('dl')
    await expect(review.locator('dt')).toHaveText(['Place name', 'Gym setup', 'Equipment'])
    await expect(review.locator('dd')).toHaveText([place, 'Home gym', chosen.map(equipmentLabel).join(', ')])
    await expect(stepCard(page)).not.toContainText(/balanced|experience|goal|limitation/i)
    await page.screenshot({ path: testInfo.outputPath('setup-v4-review.png'), fullPage: true })

    // Back returns to Equipment with every edit.
    await action(page, 'Back').click()
    await expectStep(page, 1)
    await expect(placeName(page)).toHaveValue(place)
    await expect(tier(page, 'Home gym')).toHaveAttribute('aria-checked', 'true')
    expect(await shownEquipment(page)).toEqual(chosen)
    await action(page, 'Continue').click()
    await expectStep(page, 2)

    // Nothing was written while the athlete moved between the steps.
    expect(traffic.writes).toEqual([])

    // ── Save setup ──────────────────────────────────────────────────────────
    const committed = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith('/rest/v1/rpc/complete_setup') &&
        response.request().method() === 'POST',
    )
    await action(page, 'Save setup').click()
    const response = await committed
    expect(response.ok(), `complete_setup answered ${response.status()}`).toBe(true)
    const sent = response.request().postDataJSON() as Record<string, unknown>
    expect(Object.keys(sent).sort()).toEqual(SETUP_ARGS)
    expect(sent).toEqual({
      p_location_name: place,
      p_location_tier: 'home',
      p_equipment: chosen,
      p_goal_preset: V4_SETUP_DEFAULTS.goal_preset,
      p_sections: [...V4_SETUP_DEFAULTS.enabled_sections],
      p_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
    })

    // ── Home, with Generate available ───────────────────────────────────────
    await expect(page).toHaveURL((url) => url.pathname === '/', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(HOME_HEADING)
    await expect(page.getByRole('button', { name: GENERATE_LABEL, exact: true })).toBeEnabled()
    await routeEntrySettled(page)
    await checkA11y()

    // What the database holds: the place and its equipment, the defaults with
    // their version, no Experience, no limitation, and setup complete.
    const after = await readStored(actor)
    expect(after.profile).toMatchObject({
      goal_preset: V4_SETUP_DEFAULTS.goal_preset,
      enabled_sections: [...V4_SETUP_DEFAULTS.enabled_sections],
      program_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
      experience_level: null,
      weight_unit: before.profile.weight_unit,
    })
    expect(after.profile.onboarded_at).not.toBeNull()
    expect(after.places).toEqual([expect.objectContaining({ name: place, tier: 'home', is_default: true })])
    expect(after.equipment[place]).toEqual([...chosen].sort())
    expect(after.constraints).toEqual([])
    expect(traffic.writes).toEqual(['POST /rest/v1/rpc/complete_setup'])

    // ── Reload: the athlete is not sent back to Setup ───────────────────────
    await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(HOME_HEADING, { timeout: 30_000 })
    await expect(page).toHaveURL((url) => url.pathname === '/')
    await expect(page.getByRole('button', { name: GENERATE_LABEL, exact: true })).toBeEnabled()
    await routeEntrySettled(page)
    await checkA11y()

    // Opening Setup directly sends them Home as well.
    await openDirectly(page, '/onboarding')
    await expect(page).toHaveURL((url) => url.pathname === '/', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(HOME_HEADING)
    await routeEntrySettled(page)

    // Generate is available: Home's primary opens it with no goal correction.
    await page.getByRole('button', { name: GENERATE_LABEL, exact: true }).click()
    await expect(page).toHaveURL((url) => url.pathname === '/generate', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Generate')
    await expect(page.getByText(GOAL_CORRECTION_TITLE)).toHaveCount(0)
    await expect(page.getByRole('button', { name: GENERATE_LABEL, exact: true })).toBeVisible({ timeout: 30_000 })
    await routeEntrySettled(page)
    await checkA11y()
    await page.screenshot({ path: testInfo.outputPath('setup-v4-generate.png'), fullPage: true })

    expect(traffic.writes).toEqual(['POST /rest/v1/rpc/complete_setup'])
    expect(traffic.generations, 'a generation was requested').toEqual([])
  })

  test('JOURNEY-001 recovery — a failed commit keeps Review your setup, the error and the edits; nothing is complete; the retry saves', async ({
    page,
    visit,
    checkA11y,
  }, testInfo) => {
    test.setTimeout(120_000)
    const actor = actors.failure
    const traffic = recordTraffic(page)
    await refuseGeneration(page)
    await signIn(page, actor)
    const before = await readStored(actor)

    await visit('/onboarding')
    await routeEntrySettled(page)
    await expectStep(page, 1)
    await tier(page, 'Building gym').click()
    const place = `V4 failing place ${namespaceId()}`
    await placeName(page).fill(place)
    await equipmentBox(page, 'rowing_machine').setChecked(false)
    const chosen = await shownEquipment(page)
    expect(chosen).not.toContain('rowing_machine')
    await action(page, 'Continue').click()
    await expectStep(page, 2)

    // The commit fails at the network edge; nothing reaches the database.
    let refused = 0
    const failSetup = (route: Route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
      refused += 1
      return route.fulfill({
        status: 503,
        headers: CORS,
        json: { code: 'PGRST000', message: 'Controlled TASK-003 setup failure.' },
      })
    }
    await page.route('**/rest/v1/rpc/complete_setup', failSetup)
    await action(page, 'Save setup').click()

    // The existing actionable error, in the review card, with the athlete's
    // answers still on screen and Try again as the primary.
    const alert = stepCard(page).getByRole('alert').filter({ hasText: COMMIT_FAILED_TITLE })
    await expect(alert).toBeVisible({ timeout: 30_000 })
    await expect(stepCard(page)).toContainText(COMMIT_FAILED_MESSAGE)
    await expectStep(page, 2)
    await expect(page).toHaveURL((url) => url.pathname === '/onboarding')
    await expect(stepCard(page).locator('dd').first()).toHaveText(place)
    await expect(action(page, 'Try again')).toBeEnabled()
    await routeEntrySettled(page)
    await checkA11y()
    await page.screenshot({ path: testInfo.outputPath('setup-v4-commit-failed.png'), fullPage: true })
    expect(refused).toBe(1)

    // No partial profile: still not set up, no place stored.
    const afterFailure = await readStored(actor)
    expect(afterFailure).toEqual(before)
    expect(afterFailure.profile.onboarded_at).toBeNull()

    // Back keeps every edit.
    await action(page, 'Back').click()
    await expectStep(page, 1)
    await expect(placeName(page)).toHaveValue(place)
    await expect(tier(page, 'Building gym')).toHaveAttribute('aria-checked', 'true')
    expect(await shownEquipment(page)).toEqual(chosen)
    await action(page, 'Continue').click()
    await expectStep(page, 2)

    // The retry sends the same draft and saves it.
    await page.unroute('**/rest/v1/rpc/complete_setup', failSetup)
    const committed = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith('/rest/v1/rpc/complete_setup') &&
        response.request().method() === 'POST',
    )
    await action(page, 'Try again').click()
    expect((await committed).ok(), 'the retried setup was not stored').toBe(true)
    await expect(page).toHaveURL((url) => url.pathname === '/', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(HOME_HEADING)
    await expect(page.getByRole('button', { name: GENERATE_LABEL, exact: true })).toBeEnabled()

    const after = await readStored(actor)
    expect(after.profile).toMatchObject({
      goal_preset: V4_SETUP_DEFAULTS.goal_preset,
      program_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
      experience_level: null,
    })
    expect(after.profile.onboarded_at).not.toBeNull()
    expect(after.places).toEqual([expect.objectContaining({ name: place, tier: 'building', is_default: true })])
    expect(after.equipment[place]).toEqual([...chosen].sort())
    expect(traffic.generations).toEqual([])
  })

  test('AC-V4-003-05 — the primary action stays reachable, focus follows the visible controls, and reduced motion is respected', async ({
    page,
    visit,
  }) => {
    test.setTimeout(120_000)
    const actor = actors.focus
    const traffic = recordTraffic(page)
    await refuseGeneration(page)
    await signIn(page, actor)

    for (const viewport of [
      { width: 390, height: 844 },
      { width: 320, height: 568 },
    ]) {
      await page.setViewportSize(viewport)
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await visit('/onboarding')
      await routeEntrySettled(page)
      await expectStep(page, 1)

      // Before a setup is chosen: the place name, then the gym setup's one
      // stop; the held Continue is not a stop.
      await expectFocusOrder(page, [placeName(page), tier(page, 'Minimal')])
      await expect(action(page, 'Continue')).toBeDisabled()
      await expectReachable(page, action(page, 'Continue'))

      await tier(page, 'Full gym').click()
      // Reading order: place name, the chosen setup (one radio stop), every
      // equipment box, then the primary. Nothing hidden is a stop.
      await expectFocusOrder(page, [
        placeName(page),
        tier(page, 'Full gym'),
        ...EQUIPMENT.map((item) => equipmentBox(page, item.value)),
        action(page, 'Continue'),
      ])
      for (const other of ['Minimal', 'Home gym', 'Building gym']) {
        await expect(tier(page, other)).toHaveAttribute('tabindex', '-1')
      }

      // The primary stays put and reachable while the equipment scrolls.
      await expectReachable(page, action(page, 'Continue'))
      await scroller(page).evaluate((element) => {
        element.scrollTop = element.scrollHeight
      })
      await expectReachable(page, action(page, 'Continue'))
      await expect(page.locator('main .clr-scroll-region__head h1')).toBeInViewport()

      // Keyboard alone moves on, and Review's primary comes first.
      await action(page, 'Continue').focus()
      await page.keyboard.press('Enter')
      await expectStep(page, 2)
      await expectReachable(page, action(page, 'Save setup'))
      await expectFocusOrder(page, [action(page, 'Save setup'), action(page, 'Back')])
      await action(page, 'Back').focus()
      await page.keyboard.press('Enter')
      await expectStep(page, 1)
      await expect(tier(page, 'Full gym')).toHaveAttribute('aria-checked', 'true')

      // Reduced motion: each step arrives finished, nothing left blank.
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await visit('/onboarding')
      await expectAtRest(page)
      await expectStep(page, 1)
      await tier(page, 'Home gym').click()
      await action(page, 'Continue').click()
      await expectStep(page, 2)
      await expectAtRest(page)
      await action(page, 'Back').click()
      await expectStep(page, 1)
      await expectAtRest(page)
    }

    // This walk never saves.
    expect(traffic.writes).toEqual([])
    expect((await readStored(actor)).profile.onboarded_at).toBeNull()
  })

  test('JOURNEY-001 ENTRY-002 — a completed athlete is never routed through Setup, and every stored value is unchanged', async ({
    page,
    visit,
    checkA11y,
  }, testInfo) => {
    test.setTimeout(120_000)
    const actor = actors.legacy
    const traffic = recordTraffic(page)
    await refuseGeneration(page)
    await signIn(page, actor)

    // Any frame of the Setup steps, in any document this tab loads, would set
    // this; the guard must never show one. (The guard's own loading frame
    // carries the route title, not a step.)
    await page.addInitScript(() => {
      const seen = () =>
        document.querySelector('.clr-setup-progress, [aria-label="Step 1 of 2"], [aria-label="Step 2 of 2"]') !== null
      const observer = new MutationObserver(() => {
        if (seen()) window.sessionStorage.setItem('v4-task-003-setup-shown', 'yes')
      })
      observer.observe(document, { childList: true, subtree: true })
    })
    const setupShown = () =>
      page.evaluate(() => window.sessionStorage.getItem('v4-task-003-setup-shown') === 'yes')

    const before = await readStored(actor)
    expect(before.profile).toMatchObject({ ...LEGACY, enabled_sections: [...LEGACY.enabled_sections], program_defaults_version: null })
    expect(before.profile.onboarded_at).not.toBeNull()
    expect(before.places).toHaveLength(1)
    expect(before.constraints).toEqual([
      { scope: 'movement_pattern', action: 'exclude', persistence: 'persistent', target_pattern: 'power', note: 'Old wrist injury' },
    ])

    // Opening the app: Home, with Generate available.
    await visit('/')
    await expect(page).toHaveURL((url) => url.pathname === '/')
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(HOME_HEADING)
    await expect(page.getByRole('button', { name: GENERATE_LABEL, exact: true })).toBeEnabled()
    await routeEntrySettled(page)

    // Opening Setup directly, and reloading: Home every time.
    await openDirectly(page, '/onboarding')
    await expect(page).toHaveURL((url) => url.pathname === '/', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(HOME_HEADING)
    await routeEntrySettled(page)
    await checkA11y()
    await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(HOME_HEADING, { timeout: 30_000 })
    await expect(page).toHaveURL((url) => url.pathname === '/')
    expect(await setupShown(), 'a completed athlete saw a Setup step').toBe(false)

    // Continuing to Generate: no goal correction, nothing sent.
    await page.getByRole('button', { name: GENERATE_LABEL, exact: true }).click()
    await expect(page).toHaveURL((url) => url.pathname === '/generate', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Generate')
    await expect(page.getByText(GOAL_CORRECTION_TITLE)).toHaveCount(0)
    await expect(page.getByRole('button', { name: GENERATE_LABEL, exact: true })).toBeVisible({ timeout: 30_000 })
    await routeEntrySettled(page)
    await checkA11y()
    await page.screenshot({ path: testInfo.outputPath('setup-v4-legacy-generate.png'), fullPage: true })

    // The database: goal, experience, sections, stamp, limitations and the
    // place with its equipment exactly as the earlier onboarding stored them.
    expect(await readStored(actor)).toEqual(before)
    expect(await setupShown()).toBe(false)
    expect(traffic.writes, 'opening the app wrote a stored value').toEqual([])
    expect(traffic.generations).toEqual([])
  })
})
