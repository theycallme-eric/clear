import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'

import { namespaceId } from '../scripts/e2e/namespace.mjs'

import { expect, test } from './fixtures'
import { REQUIRED_JOURNEYS, REQUIRED_SCREENS } from './required-routes'
import { backend } from './support/backend'
import { routeEntrySettled } from './support/route-entry'

/**
 * REQ-010 / JOURNEY-017 — History list to Review or Session Detail, in a
 * browser, on the phone.
 *
 * The unit suite proves the list derives rest runs and the detail screen reads
 * a reconstruction. What neither can prove is that a signed-in person on the
 * deployed build reaches a past workout the way the product offers it: Home's
 * `View history`, a filter, a row, the record. This walk does that, and it
 * starts at `/` on purpose — History is reached through Home's link, never by
 * typing its URL, so a History the product stopped linking to fails here.
 *
 * **It owns its data.** Two disposable users, created here and deleted in
 * teardown (auth deletion cascades every row below). The owner gets a completed
 * session with logged sets, a session never started, and a marked rest day in
 * the gap between them — so the list shows both kinds of row it has, and the
 * filter has something to narrow. The second user owns one session whose id the
 * owner asks for directly: the detail screen must answer with its not-found
 * error, never with somebody else's workout.
 *
 * **Signing in without an inbox.** The OTP screen is `auth-otp.spec.ts`'s
 * alone. Here a session is minted by the harness and handed to the app in the
 * shape `src/data/auth.ts` persists, before the first script runs — the same
 * state a person who verified a code is left in.
 */

/** Every step the inventory names for this journey, so the walk cannot drift from it. */
const JOURNEY = REQUIRED_JOURNEYS.find((journey) => journey.id === 'history-detail')

/** `src/data/auth.ts`'s `SESSION_STORAGE_KEY`, restated: nothing in `e2e/` imports `src/`. */
const SESSION_STORAGE_KEY = 'clear.auth.session'

/** The labels this walk drives by, as the screens render them. */
const VIEW_HISTORY = 'View history'
const HISTORY_LIST = 'Workout history'
const HISTORY_FILTER = 'Show'
const NOT_FOUND_TITLE = 'Workout not found'

async function expectPinnedAction(page: Page, name: string) {
  const action = page.getByRole('button', { name, exact: true })
  const foot = action.locator('xpath=ancestor::*[contains(@class,"clr-scroll-region__foot")]')
  await expect(foot, `${name} stays in the measured footer`).toBeVisible()
  // The bound is on where the footer rests. A screen entering a mode shifts up
  // into place over `route-enter-up`, and a box read during that shift is
  // displaced by the animation's own offset rather than by the layout.
  await page
    .locator('main')
    .evaluate((main) => Promise.all(main.getAnimations().map((animation) => animation.finished)))
  const box = await foot.boundingBox()
  const viewport = page.viewportSize()
  expect(box, `${name}'s footer has no box`).not.toBeNull()
  expect(viewport, 'the project has no fixed viewport').not.toBeNull()
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual((viewport?.height ?? 0) + 1)
}

async function reachByKeyboard(page: Page, name: string) {
  const action = page.getByRole('button', { name, exact: true })
  for (let step = 0; step < 60; step += 1) {
    if (await action.evaluate((node) => node === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  expect(await action.evaluate((node) => node === document.activeElement), `${name} is keyboard reachable`).toBe(true)
}

test.describe('history-detail — the inventory names this walk', () => {
  test('Home, History, Review, Session Detail — each a required screen', () => {
    expect(JOURNEY?.steps).toEqual(['Home', 'History', 'Review', 'Session Detail'])

    for (const step of JOURNEY?.steps ?? []) {
      const screen = REQUIRED_SCREENS.find((candidate) => candidate.screen === step)
      expect(screen?.journeys, step).toContain('history-detail')
      expect(screen?.pendingOwner, `${step} is not mounted yet`).toBeUndefined()
    }
  })
})

test.describe('history-detail — History list to Review or Session Detail on the deployed build', () => {
  test.skip(!backend.available, backend.reason)
  test.describe.configure({ mode: 'serial' })
  // The list places today in the browser's zone and the rows carry their own
  // day; pinning the zone keeps the seeded gap a gap wherever this runs.
  test.use({ timezoneId: 'UTC' })

  let client: ReturnType<typeof backend.client>

  type Actor = { id: string; email: string; token: string; refreshToken: string }
  let owner: Actor | null = null
  let other: Actor | null = null

  // Assigned per Playwright project in beforeAll. A local phone+desktop run
  // executes both projects concurrently, so sharing the same disposable auth
  // user lets one project's teardown delete the other's fixture mid-journey.
  let ownerEmail = ''
  let otherEmail = ''

  /** Distinct titles, so a row, a heading and a leak are each unambiguous. */
  const TITLES = {
    completed: `History walk — completed (${namespaceId()})`,
    unstarted: `History walk — not started (${namespaceId()})`,
    foreign: `History walk — another user's (${namespaceId()})`,
  }

  const seeded = { completedId: '', unstartedId: '', foreignId: '', restDay: '' }

  const must = <T>(
    response: { ok: boolean; status: number; body: unknown },
    what: string,
  ): T => {
    const body = response.body as Record<string, unknown> | null
    const failure = body?.message ?? body?.msg ?? body?.error_description
    const detail = typeof failure === 'string' ? `: ${failure}` : ''
    expect(response.ok, `${what} (status ${response.status}${detail})`).toBe(true)
    return response.body as T
  }

  /** `YYYY-MM-DD`, `offset` days before today in UTC. */
  const daysAgo = (offset: number) => {
    const day = new Date()
    day.setUTCDate(day.getUTCDate() - offset)
    return day.toISOString().slice(0, 10)
  }

  /** Unix milliseconds the access token stops working at, read from the token itself. */
  const expiryOf = (accessToken: string) => {
    const payload = accessToken.split('.')[1] ?? ''
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      exp?: number
    }
    return typeof claims.exp === 'number' ? claims.exp * 1000 : Date.now() + 60 * 60 * 1000
  }

  /** A fresh, confirmed, onboarded user — any earlier run's leftover deleted first. */
  const onboardedUser = async (email: string, equipment: string[]): Promise<Actor> => {
    const prior = await client.findUserByEmail(email)
    if (prior) await client.deleteUser(prior.id)

    const created = await client.ensureConfirmedUser(email)
    const session = await client.mintSession(email)

    must(
      await client.rpcAs(
        'complete_onboarding',
        {
          p_location_name: 'History walk fixture',
          p_location_tier: 'full',
          p_equipment: equipment,
          p_experience_level: 'some',
          p_goal_preset: 'balanced',
          p_sections: ['warmup', 'primary_lift', 'cooldown'],
          p_avoid_patterns: [],
          p_note: null,
        },
        session.accessToken,
      ),
      `onboarding ${email}`,
    )

    return {
      id: created.id,
      email,
      token: session.accessToken,
      refreshToken: session.refreshToken,
    }
  }

  const prescription = (exercise: { id: string; default_equipment: string }) => ({
    exercise_id: exercise.id,
    equipment: exercise.default_equipment,
    modality: 'reps',
    sets: 2,
    target_kind: 'fixed',
    target_value: 8,
    per_side: false,
    rest_seconds: 90,
    load_type: 'bodyweight',
    is_interval_exercise: false,
  })

  const acceptance = (
    date: string,
    title: string,
    exercise: { id: string; default_equipment: string },
  ) => ({
    date,
    location_id: null,
    session_focus: 'full_body',
    goal_preset: 'balanced',
    requested_duration_mins: 30,
    effective_duration_target_mins: 30,
    computed_duration_mins: null,
    requested_intensity: 5,
    effective_intensity: 5,
    adjustment_reason: null,
    generation_notes: null,
    prompt_version: 'e2e',
    // A current contract makes this completed fixture eligible for the
    // History -> Restart journey below. Legacy incompatibility is exercised
    // separately by the Session Detail component suite.
    contract_version: '4.1.0',
    workout: {
      title,
      overview: null,
      estimated_duration_mins: 30,
      sections: [
        {
          section_type: 'primary_lift',
          section_title: 'Primary',
          section_notes: null,
          blocks: [
            {
              structure_type: 'standard',
              rounds: null,
              timer_type: 'none',
              timer_seconds: null,
              round_rest_seconds: null,
              rep_scheme: 'fixed',
              block_notes: null,
              exercises: [prescription(exercise)],
            },
          ],
        },
      ],
    },
  })

  type Persisted = {
    session: { id: string }
    sections: { blocks: { exercises: { exercise: { id: string } }[] }[] }[]
  }

  const persist = async (actor: Actor, date: string, title: string, exercise: Catalogued) =>
    must<Persisted>(
      await client.rpcAs(
        'persist_session',
        { p_user_id: actor.id, p_session: acceptance(date, title, exercise) },
        actor.token,
      ),
      `persisting "${title}"`,
    )

  type Catalogued = { id: string; default_equipment: string }

  test.beforeAll(async ({ browserName }, testInfo) => {
    void browserName
    client = backend.client()

    const fixtureNamespace = `${namespaceId()}-${testInfo.project.name}`
    ownerEmail = `clear-e2e-${fixtureNamespace}-history@example.com`
    otherEmail = `clear-e2e-${fixtureNamespace}-history-other@example.com`

    const catalog = must<Catalogued[]>(
      await client.selectAsService('exercise_definitions', {
        select: 'id,default_equipment',
        order: 'id.asc',
        limit: '1',
      }),
      'reading the catalog',
    )
    expect(catalog.length, 'the catalog has no exercise to prescribe').toBeGreaterThan(0)
    const [exercise] = catalog
    const equipment = [exercise.default_equipment]

    owner = await onboardedUser(ownerEmail, equipment)
    other = await onboardedUser(otherEmail, equipment)

    // Newest first, as History reads it: yesterday's finished workout, two
    // untrained days (the first of them marked as rest), then one never begun.
    const completed = await persist(owner, daysAgo(1), TITLES.completed, exercise)
    seeded.completedId = completed.session.id
    const performedId = completed.sections[0].blocks[0].exercises[0].exercise.id

    const started = must<{ outcome: string }>(
      await client.rpcAs('start_session', { p_session_id: seeded.completedId }, owner.token),
      'starting the completed session',
    )
    expect(started.outcome).toBe('started')

    for (const setNumber of [1, 2]) {
      must(
        await client.insertAs(
          'exercise_set_logs',
          {
            // Client-minted, as the app mints them (EXE-07).
            id: randomUUID(),
            workout_exercise_id: performedId,
            set_number: setNumber,
            actual_reps: 8,
            weight: 40,
            weight_unit: 'kg',
          },
          owner.token,
        ),
        `logging set ${setNumber}`,
      )
    }

    const finished = must<{ outcome: string }>(
      await client.rpcAs(
        'complete_session',
        { p_session_id: seeded.completedId, p_actual_duration_mins: 30 },
        owner.token,
      ),
      'completing the session',
    )
    expect(finished.outcome).toBe('completed')

    seeded.restDay = daysAgo(2)
    must(
      await client.rpcAs(
        'mark_rest_day',
        { p_day: seeded.restDay, p_reason: 'rest', p_note: null },
        owner.token,
      ),
      'marking the rest day',
    )

    seeded.unstartedId = (await persist(owner, daysAgo(4), TITLES.unstarted, exercise)).session.id
    seeded.foreignId = (await persist(other, daysAgo(1), TITLES.foreign, exercise)).session.id
  })

  test.afterAll(async () => {
    // One delete per user: `auth.users` cascades to the profile, the
    // sessions, their set logs and the rest day.
    for (const actor of [owner, other]) {
      if (client && actor) await client.deleteUser(actor.id)
    }

    if (client) {
      for (const email of [ownerEmail, otherEmail]) {
        expect(await client.findUserByEmail(email), `${email} survived teardown`).toBeNull()
      }
    }
  })

  test.beforeEach(async ({ page }) => {
    const actor = owner
    if (actor === null) throw new Error('the owner was not seeded')

    // Written only when absent, so a token the app refreshes is not overwritten
    // by the stale one on the next navigation.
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
  })

  test('Home → History → compatible Review and non-reviewable Detail', async ({
    page,
    visit,
    checkA11y,
  }, testInfo) => {
    // The production entry point: Home, not `/history` typed in.
    await visit('/')
    await expect(page.locator('main .clr-scroll-region__foot .clr-footer')).toContainText(
      'Generate workout',
    )
    const workouts = page.locator('main .folder-tab-card')
    await expect(workouts).toHaveCount(1)
    const tabs = workouts.getByRole('tablist')
    await expect(tabs).toHaveCount(1)
    await expect(tabs.getByRole('tab')).toHaveText(['Recent workouts', 'Favorites'])
    await expect(tabs.getByRole('tab', { name: 'Recent workouts' })).toHaveAttribute('aria-selected', 'true')
    const recent = workouts.getByRole('tabpanel').getByRole('list', { name: 'Recent workouts' })
    await expect(recent).toHaveClass(/clr-list/)
    // Not `exact`: the public TextAction ends in a CSS-generated chevron, and a
    // browser computes that into the link's name after the label.
    const viewHistory = page.getByRole('link', { name: VIEW_HISTORY })
    await expect(viewHistory).toHaveCount(1)
    await expect(viewHistory).toHaveText(VIEW_HISTORY)
    await viewHistory.click()

    await expect(page).toHaveURL(/\/history$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('History')

    const list = page.getByRole('list', { name: HISTORY_LIST })
    await expect(list).toHaveClass(/clr-list/)
    await expect(list.locator(':scope > .clr-list__row')).toHaveCount(3)
    // This seeded account has a week strip alongside the single chronology.
    // A duplicate, nested card or missing strip should still fail this walk.
    const cards = page.locator('main .clr-card')
    const week = cards.filter({ has: page.getByRole('heading', { level: 2, name: 'This week', exact: true }) })
    const card = cards.filter({ has: list })
    await expect(cards).toHaveCount(2)
    await expect(cards.locator('.clr-card')).toHaveCount(0)
    await expect(week).toHaveCount(1)
    const strip = week.getByRole('list', { name: 'This week', exact: true })
    await expect(strip).toBeVisible()
    await expect(strip.getByRole('listitem')).toHaveCount(7)
    await expect(card).toHaveCount(1)
    await expect(card.getByRole('heading', { level: 2, name: HISTORY_LIST })).toBeVisible()
    await expect(card.getByRole('group', { name: 'Workout source' })).toBeVisible()
    await expect(card.getByRole('list', { name: HISTORY_LIST })).toHaveCount(1)
    await expect(card.getByRole('combobox')).toHaveCount(1)
    await expect(list).not.toHaveClass(/clr-chamfer/)
    await expect(list.locator('.clr-card, .clr-chamfer')).toHaveCount(0)
    const completedRow = list.getByRole('link', { name: TITLES.completed })
    const unstartedRow = list.getByRole('link', { name: TITLES.unstarted })
    // A rest run is not a link — there is no session behind it — and it reads
    // as a span and a count, whatever the week looked like.
    const restRow = list.getByRole('listitem').filter({ hasText: /· 2 rest days/ })

    // Both kinds of row, before any filter narrows them.
    await expect(completedRow).toBeVisible()
    await expect(unstartedRow).toBeVisible()
    await expect(restRow).toHaveCount(1)
    await expect(restRow.getByRole('link')).toHaveCount(0)
    // Scan History at rest, not mid route-entry fade (e2e/support/route-entry.ts).
    await routeEntrySettled(page)
    await checkA11y()
    await page.screenshot({ path: testInfo.outputPath('vibe-d-history.png') })

    const original = page.viewportSize()!
    await page.setViewportSize({ width: 320, height: 568 })
    await expect(strip).toBeVisible()
    await expect(list).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    await page.setViewportSize(original)

    const filter = page.getByLabel(HISTORY_FILTER)

    // TASK-026 (C53, R08): the filter offers the useful outcomes only. Rest
    // days and Not started are not choices; both kinds of record stay in
    // All entries above.
    await expect(filter.locator('option')).toHaveText(['All entries', 'Completed', 'Partial'])

    await filter.selectOption({ label: 'Completed' })
    await expect(completedRow).toBeVisible()
    await expect(unstartedRow).toHaveCount(0)
    await expect(restRow).toHaveCount(0)
    await routeEntrySettled(page)
    await checkA11y()

    await completedRow.click()

    // A completed current-contract session uses its stored prescription and
    // enters Review directly. It does not need a generation call or a detail
    // detour.
    await expect(page).toHaveURL(/\/review$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(TITLES.completed)
    await expect(page.getByRole('button', { name: 'Start workout', exact: true })).toBeVisible()
    await routeEntrySettled(page)
    await checkA11y()
    await page.screenshot({ path: testInfo.outputPath('vibe-d-history-review.png') })

    await page.goBack()
    await expect(page).toHaveURL(/\/history$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('History')

    // A never-started record is history, but it is not a workout that can be
    // restarted. Its durable information view remains Session Detail. It is
    // reached from All entries, which still lists it.
    await expect(page.getByLabel(HISTORY_FILTER)).toHaveValue('all')
    const unstartedAfterBack = page
      .getByRole('list', { name: HISTORY_LIST })
      .getByRole('link', { name: TITLES.unstarted })
    await unstartedAfterBack.click()

    await expect(page).toHaveURL(new RegExp(`/history/${seeded.unstartedId}$`))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(TITLES.unstarted)
    const sections = page.getByRole('region', { name: 'Sections' })
    await expect(sections).toBeVisible()
    // One overview card heads the facts, the provenance and the debrief; each
    // section is a card of its own and no card holds another.
    const overview = page
      .locator('main .clr-card')
      .filter({ has: page.getByRole('heading', { level: 2, name: 'Overview' }) })
    await expect(overview).toHaveCount(1)
    await expect(overview.getByText('Never started', { exact: true })).toBeVisible()
    await expect(overview.getByRole('heading', { level: 3, name: 'Mood' })).toBeVisible()
    await expect(overview.getByRole('heading', { level: 3, name: 'Notes' })).toBeVisible()
    await expect(overview.locator('dl .clr-chamfer')).toHaveCount(0)
    await expect(sections.locator('.clr-card')).not.toHaveCount(0)
    await expect(page.locator('main .clr-card')).toHaveCount(
      (await sections.locator('.clr-card').count()) + 1,
    )
    await expect(page.locator('main .clr-card .clr-card')).toHaveCount(0)
    await expect(page.locator('main .clr-scroll-region__foot .clr-footer')).toContainText(
      'Only a completed workout can be restarted.',
    )
    await routeEntrySettled(page)
    await checkA11y()
    await page.screenshot({ path: testInfo.outputPath('vibe-d-session-detail.png') })
  })

  test('a compatible completed session restarts into Review without generation', async ({
    page,
    visit,
    checkA11y,
  }) => {
    const generationRequests: string[] = []
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        request.url().includes('/functions/v1/generate-workout')
      ) {
        generationRequests.push(request.url())
      }
    })

    await visit(`/history/${seeded.completedId}`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(TITLES.completed)

    await page.getByRole('button', { name: 'Restart', exact: true }).click()

    await expect(page).toHaveURL(/\/review$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(TITLES.completed)
    await expect(page.getByRole('button', { name: 'Start workout', exact: true })).toBeVisible()
    expect(generationRequests, 'Restart called the model-backed generation endpoint').toEqual([])
    await routeEntrySettled(page)
    await checkA11y()
  })

  test('Home → Favorites restores the saved workout into Review without generation', async ({
    page,
    visit,
    checkA11y,
  }, testInfo) => {
    const generationRequests: string[] = []
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        request.url().includes('/functions/v1/generate-workout')
      ) {
        generationRequests.push(request.url())
      }
    })

    // Create the favorite through the same reconstruction and validation path
    // the product uses. A hand-built row can look plausible while carrying a
    // snapshot the app correctly refuses to restore.
    await visit(`/history/${seeded.completedId}`)
    await page.getByRole('button', { name: 'Save as favorite', exact: true }).click()
    await expect(page.getByText('Saved to favorites', { exact: true })).toBeVisible()

    await visit('/')
    await page.getByRole('tab', { name: 'Favorites', exact: true }).click()

    const favorites = page.getByRole('list', { name: 'Favorites' })
    await expect(favorites).toHaveClass(/clr-list/)
    await expect(favorites.getByText(TITLES.completed, { exact: true })).toBeVisible()
    await favorites.scrollIntoViewIfNeeded()
    await routeEntrySettled(page)
    await checkA11y()
    await page.screenshot({ path: testInfo.outputPath('vibe-d-favorites.png') })

    await favorites.getByRole('button', { name: 'Start', exact: true }).click()

    await expect(page).toHaveURL(/\/review$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(TITLES.completed)
    await expect(page.getByRole('button', { name: 'Start workout', exact: true })).toBeVisible()
    expect(generationRequests, 'Favorite Start called the model-backed endpoint').toEqual([])
    await routeEntrySettled(page)
    await checkA11y()
  })

  test('Review → Workout → Summary → Home keeps every primary action visible', async ({
    page,
    visit,
    checkA11y,
  }, testInfo) => {
    // VIBE-C's deterministic visual walk starts from the same real, persisted
    // prescription as History's restart coverage. It deliberately makes no
    // paid model call: core-loop.spec.ts owns the generation boundary, while
    // this walk keeps the three post-generation screens reviewable even when
    // the external model service is unavailable.
    await visit(`/history/${seeded.completedId}`)
    await page.getByRole('button', { name: 'Restart', exact: true }).click()

    await expect(page).toHaveURL(/\/review$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(TITLES.completed)
    await expectPinnedAction(page, 'Start workout')
    await reachByKeyboard(page, 'Start workout')
    await routeEntrySettled(page)
    await checkA11y()
    await page.screenshot({ path: testInfo.outputPath('vibe-c-review.png') })
    await page.getByRole('button', { name: 'Start workout', exact: true }).click()

    await expect(page).toHaveURL(/\/workout$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Workout')
    await expectPinnedAction(page, 'Finish workout')
    await routeEntrySettled(page)
    await checkA11y()
    await page.screenshot({ path: testInfo.outputPath('vibe-c-workout.png') })
    await page.getByRole('button', { name: 'Finish workout', exact: true }).click()

    await expect(page).toHaveURL(/\/summary$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Nice work')
    await expect(page.getByText(`${TITLES.completed}, done.`)).toBeVisible()
    // TASK-045: the debrief is entered in the Workout feedback dialog its
    // card opens; Save and close is inside it (no pinned foot on Summary).
    await reachByKeyboard(page, 'Log workout feedback')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Workout feedback', exact: true })).toBeVisible()
    await page.getByRole('radio', { name: /Ready/ }).click()
    await reachByKeyboard(page, 'Save and close')
    await routeEntrySettled(page)
    await checkA11y()
    await page.screenshot({ path: testInfo.outputPath('vibe-c-summary.png') })
    await page.getByRole('button', { name: 'Save and close', exact: true }).click()

    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Today')
  })

  test("another user's session id renders the error state, not their workout", async ({
    page,
    visit,
  }) => {
    // Asking for it is the point, so this is the one URL typed in; `visit`
    // still scans the screen it lands on.
    await visit(`/history/${seeded.foreignId}`)

    const alert = page.getByRole('alert')
    // A direct reconstruction can cold-start independently of the list read;
    // wait on the product's resolved state rather than Playwright's five-second
    // assertion default. The loading screen remains visible and honest while
    // RLS resolves the foreign id to the same not-found answer as a missing id.
    await expect(alert).toBeVisible({ timeout: 30_000 })
    await expect(alert).toContainText(NOT_FOUND_TITLE)
    await expect(page.getByText(TITLES.foreign)).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Sections' })).toHaveCount(0)
  })
})
