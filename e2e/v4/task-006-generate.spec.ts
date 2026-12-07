import { spawn } from 'node:child_process'
import { createServer, type AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import type { Locator, Page, Route } from '@playwright/test'

import { readE2eEnv } from '../../scripts/e2e/env.mjs'
import type { WorkoutSessionRow } from '../../src/state/schemas'
import { makeSessionAcceptance, makeSessionRow } from '../../src/test/factories'
import { fixtureLocation, onboardedProfile } from '../../src/test/user-data-double'
import { installDeterministicCapture } from '../design-0143/fixtures'
import { expect, test as scanned } from '../fixtures'

/**
 * Workout V4 TASK-006 (#770) — REQ-006 / gallery clear-workout-v4 @ dbaacf3,
 * state UI-D03 (`/gallery/workout-v4?state=generate&view=proposed`, returning
 * and first variants), on the actual `/generate` route through to `/review`.
 *
 * JOURNEY-003, completion owner:
 *
 *   ENTRY-004  a returning athlete with workout history opens the Focus value,
 *              switches to Recovery, chooses Lower body, sets Intensity and
 *              generates;
 *   ENTRY-005  a first-workout athlete with no history chooses an Anchor (Generate
 *              workout is disabled until then) and generates.
 *
 *   AC-V4-006-01  the Focus value opens the shared focused dialog, its X named
 *                 Close focus; Normal offers four focuses and Recovery three;
 *                 a choice commits focus and mode, closing cancels a switch;
 *   AC-V4-006-02  explicit first Anchor; returning recommendation collapsed,
 *                 with a one-workout override;
 *   AC-V4-006-03  Intensity is the 1–10 slider titled Intensity with its value
 *                 text and no helper; Place, Time available and Notes remain;
 *   AC-V4-006-04  the request carries what is displayed, Review shows the same
 *                 focus and recovery, and no Power request carries Recovery;
 *   AC-V4-006-05  focus goes to Close focus and back to the Focus value, reduced
 *                 motion is respected, and a failed run keeps the athlete on
 *                 /generate with the existing error and their inputs.
 *
 * Synthetic and contained: an intercepted session for a fictional, onboarded
 * athlete and synthetic reads. The generation request is answered here by a
 * test double composed from the request itself (or refused), never forwarded,
 * so no model is called and nothing is metered; nothing is written.
 */
const OWNER = '00000000-0000-4000-8000-000000000601'
const PLACE = '00000000-0000-4000-8000-000000000611'
const HOME_PLACE = '00000000-0000-4000-8000-000000000612'
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, HEAD, POST, PATCH, DELETE, OPTIONS',
}

const e2e = readE2eEnv()
const SYNTHETIC_ORIGIN_NEEDED = !e2e.usesExternalTarget && (e2e.url === null || e2e.anonKey === null)
const REPO_ROOT = resolve(import.meta.dirname, '..', '..')

function freePort() {
  return new Promise<number>((settle, fail) => {
    const probe = createServer()
    probe.once('error', fail)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => settle(port))
    })
  })
}

/** Ready only when the server answering is this checkout's own. */
async function waitForOrigin(origin: string, deadline: number, exited: () => number | null) {
  const own = `${origin}/@fs${resolve(REPO_ROOT, 'package.json')}`
  while (Date.now() < deadline) {
    const code = exited()
    if (code !== null) throw new Error(`Synthetic TASK-006 server exited (${code}) before ${origin} was ready`)
    try {
      if ((await fetch(origin)).ok && (await fetch(own)).ok) return
    } catch {
      // Not listening yet.
    }
    await new Promise((settle) => setTimeout(settle, 250))
  }
  throw new Error(`Synthetic TASK-006 origin ${origin} did not start`)
}

/**
 * Without public Supabase configuration (a checkout with no backend
 * credentials) the app is served from its own Vite with placeholder public
 * values; every request it makes is answered below either way.
 */
const test = scanned.extend<object, { syntheticOrigin: string | null }>({
  syntheticOrigin: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      if (!SYNTHETIC_ORIGIN_NEEDED) return use(null)
      const port = await freePort()
      const origin = `http://localhost:${port}`
      const server = spawn(process.execPath, [
        resolve(REPO_ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort',
      ], {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          VITE_SUPABASE_URL: 'https://synthetic-v4-task-006.supabase.invalid',
          VITE_SUPABASE_ANON_KEY: 'synthetic-v4-task-006-public-placeholder',
        },
        stdio: 'ignore',
      })
      let exitCode: number | null = null
      server.once('exit', (code) => { exitCode = code ?? -1 })
      try {
        await waitForOrigin(origin, Date.now() + 90_000, () => exitCode)
        await use(origin)
      } finally {
        server.kill()
      }
    },
    { scope: 'worker', timeout: 120_000 },
  ],
  baseURL: async ({ baseURL, syntheticOrigin }, use) => use(syntheticOrigin ?? baseURL),
})

type Viewport = { width: number; height: number }
/** The approved phone widths the UI-D03 captures were taken at. */
const VIEWPORTS: ReadonlyArray<{ name: string; viewport: Viewport }> = [
  { name: 'phone-390', viewport: { width: 390, height: 844 } },
  { name: 'phone-320', viewport: { width: 320, height: 568 } },
]

const NORMAL_FOCUSES = ['Upper body', 'Lower body', 'Full body', 'Power']
const RECOVERY_FOCUSES = ['Upper body', 'Lower body', 'Full body']
const FOCUS_TITLE = 'Focus'
const RECOVERY_FOCUS_TITLE = 'Recovery focus'
const CLOSE_FOCUS = 'Close focus'
const RECOVERY = 'Recovery session'
const GENERATE = 'Generate workout'
const WORKOUT_TITLE = 'V4 TASK-006 synthetic workout'

function daysAgo(days: number) {
  const now = new Date()
  now.setUTCDate(now.getUTCDate() - days)
  return now.toISOString().slice(0, 10)
}

function completed(index: number, daysBack: number, focus: WorkoutSessionRow['session_focus'] = 'upper_body'): WorkoutSessionRow {
  const date = daysAgo(daysBack)
  return makeSessionRow({
    id: `00000000-0000-4000-8000-00000000062${index}`,
    user_id: OWNER, location_id: PLACE, date,
    created_at: `${date}T09:00:00.000Z`, updated_at: `${date}T09:31:00.000Z`,
    started_at: `${date}T09:00:00.000Z`, completed_at: `${date}T09:31:00.000Z`,
    title: 'Synthetic completed session', session_focus: focus,
    goal_preset: 'balanced', requested_duration_mins: 45,
    actual_duration_mins: 31, requested_intensity: 7, effective_intensity: 7,
  })
}
/** Upper body this week, lower body 16 days back: the recommendation is Lower body. */
const RETURNING = [completed(1, 1), completed(2, 3), completed(3, 16, 'lower_body')]
/** The other three this week and Power 16 days back: the recommendation is Power. */
const POWER_DUE = [completed(1, 1), completed(2, 2, 'lower_body'), completed(3, 3, 'full_body'), completed(4, 16, 'power')]

// ─────────────────────────────────────────────────────────────────────────────
// The synthetic app
// ─────────────────────────────────────────────────────────────────────────────

interface AppOptions {
  readonly history: readonly WorkoutSessionRow[]
  readonly reducedMotion?: boolean
  /** The generation request is refused rather than answered. */
  readonly failGeneration?: boolean
}

type GenerationBody = Record<string, unknown> & {
  goal: string
  focus: string
  requested_intensity: number
  requested_duration_mins: number
  location_id: string
  notes: string | null
  deload: boolean
  date: string
}

/** The reads the two routes make, answered here as empty; anything else is unexpected. */
const READ_RPCS = new Set([
  'resume_session', 'streak_sessions', 'constraints_in_force', 'anchor_evidence', 'conditioning_history',
  'generation_refusal_diagnostics', 'generation_candidate_sets_for_goal', 'generation_candidate_sets',
  'generation_equipment', 'generation_candidates',
])

async function syntheticApp(page: Page, options: AppOptions) {
  const unexpected: string[] = []
  const writes: string[] = []
  const generations: GenerationBody[] = []
  const guard = await installDeterministicCapture(page, { skin: 'clear', reducedMotion: options.reducedMotion ?? false })

  const handler = async (route: Route) => {
    const request = route.request()
    const url = new URL(request.url())
    const name = url.pathname.split('/').at(-1) ?? ''
    const reply = (body: unknown, status = 200) =>
      route.fulfill({ status, headers: CORS, json: body }).catch(() => undefined)
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    if (url.pathname.startsWith('/functions/v1/')) {
      if (request.method() === 'POST' && name === 'generate-workout') {
        const body = request.postDataJSON() as GenerationBody
        generations.push(body)
        if (options.failGeneration) {
          return reply({ error: { code: 'GENERATION_FAILED', message: 'Synthetic generation refusal.' } }, 503)
        }
        // The generation test double: the workout the request asked for.
        const acceptance = makeSessionAcceptance({
          date: body.date,
          location_id: body.location_id,
          session_focus: body.focus as WorkoutSessionRow['session_focus'],
          goal_preset: body.goal as WorkoutSessionRow['goal_preset'],
          requested_duration_mins: body.requested_duration_mins,
          effective_duration_target_mins: body.requested_duration_mins,
          requested_intensity: body.requested_intensity,
          effective_intensity: body.requested_intensity,
          is_deload: body.deload,
          prompt_version: 'e2e-task-006-double',
          workout: { ...makeSessionAcceptance().workout, title: WORKOUT_TITLE },
        })
        return reply({ requestId: request.headers()['x-request-id'], acceptance })
      }
      unexpected.push(`${request.method()} ${url.pathname}`)
      return route.abort('blockedbyclient')
    }
    if (request.method() === 'GET') {
      if (name === 'profiles') return reply([onboardedProfile({ id: OWNER, goal_preset: 'hypertrophy' })])
      if (name === 'locations') {
        return reply([
          fixtureLocation({ id: PLACE, user_id: OWNER, tier: 'full', name: 'Building gym', is_default: true }),
          fixtureLocation({ id: HOME_PLACE, user_id: OWNER, tier: 'home', name: 'Home gym', is_default: false }),
        ])
      }
      if (name === 'workout_sessions') return reply(options.history)
      // Every other read is an empty answer: no anchors, catalog or favorites.
      return reply([])
    }
    if (request.method() === 'POST' && url.pathname.includes('/rpc/') && READ_RPCS.has(name)) {
      if (name === 'resume_session') return reply(null)
      if (name === 'streak_sessions') {
        return reply(options.history.map((row) => ({
          session_id: row.id, completed_at: row.completed_at, counts_for_streak: row.counts_for_streak,
        })))
      }
      return reply([])
    }
    writes.push(`${request.method()} ${url.pathname}`)
    unexpected.push(`${request.method()} ${url.pathname}`)
    return reply({ code: 'PGRST000', message: 'Unexpected synthetic V4 TASK-006 request.' }, 503)
  }
  await page.route('**/rest/v1/**', handler)
  await page.route('**/auth/v1/**', handler)
  await page.route('**/functions/v1/**', handler)
  await page.addInitScript(({ owner }) => {
    localStorage.setItem('clear.auth.session', JSON.stringify({
      accessToken: 'synthetic-v4-task-006-session', refreshToken: 'synthetic-v4-task-006-refresh',
      expiresAt: Date.now() + 60 * 60 * 1000,
      user: { id: owner, email: 'synthetic-v4-task-006@example.invalid' },
    }))
  }, { owner: OWNER })

  return {
    generations: () => generations,
    assertContained(expected: { generations?: number } = {}) {
      expect(unexpected, 'Every API request has an explicit synthetic disposition').toEqual([])
      expect(writes, 'Nothing is written').toEqual([])
      expect(generations.length, 'Generation runs only when Generate workout is pressed').toBe(expected.generations ?? 0)
      expect(guard.blockedGenerations(), 'No generation reached the model route').toBe(0)
      for (const body of generations) {
        expect(body.focus === 'power' && body.goal === 'active_recovery', 'a Power request carried Recovery').toBe(false)
      }
    },
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Readers
// ─────────────────────────────────────────────────────────────────────────────

async function settle(page: Page) {
  await page.evaluate(async () => {
    void document.body.offsetHeight
    await Promise.all([...document.fonts].map((face) => face.load().catch(() => undefined)))
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  })
  await page.waitForFunction(() =>
    document.getAnimations()
      .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
      .every((animation) => animation.playState !== 'running'))
}

async function openGenerate(page: Page, visit: (path: string) => Promise<void>, path = '/generate') {
  await visit(path)
  await expect(page).toHaveURL(/\/generate/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Generate')
  await expect(page.getByLabel('Time available', { exact: true })).toBeVisible()
  await settle(page)
}

async function attachScreen(page: Page, name: string) {
  await settle(page)
  await test.info().attach(`${name}.png`, { body: await page.screenshot({ caret: 'hide' }), contentType: 'image/png' })
}

async function noHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

/** The existing interactive Focus value: named for what it shows, then what it does. */
const focusValue = (page: Page) => page.locator('main').getByRole('button', { name: /, change focus$/ })
const focusItem = (page: Page) =>
  page.locator('main .clr-v4-program-summary > div').filter({ has: page.locator('span', { hasText: /^Focus$/ }) })
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const anyDialog = (page: Page) => page.getByRole('dialog')
const radios = (scope: Locator) => scope.getByRole('radio')
const generateButton = (page: Page) => page.getByRole('button', { name: GENERATE, exact: true })

/** Review's Overview reading for a term. */
function reviewFact(page: Page, term: string) {
  return page.locator('main dl[aria-label="Workout facts"] .clr-summary-fact')
    .filter({ has: page.locator('dt', { hasText: new RegExp(`^${term}$`) }) })
    .locator('dd')
}

/** AC-V4-006-03: the slider's block is its label/value and the control; Place follows it. */
async function expectBareIntensity(page: Page) {
  const slider = page.locator('main').getByRole('slider', { name: /^Intensity/ })
  await expect(slider).toBeVisible()
  await expect(slider).toHaveAttribute('min', '1')
  await expect(slider).toHaveAttribute('max', '10')
  const value = await slider.inputValue()
  await expect(slider).toHaveAttribute('aria-valuetext', `${value} of 10`)
  expect(await slider.getAttribute('aria-describedby')).toBeNull()
  const block = await slider.evaluate((input) => {
    const own = input.parentElement!
    return {
      children: [...own.children].map((child) => child.tagName),
      nextHasPlace: own.nextElementSibling?.querySelector('select') !== null,
    }
  })
  expect(block).toEqual({ children: ['LABEL', 'INPUT'], nextHasPlace: true })
  await expect(page.locator('main .clr-card')).not.toContainText(/works at|composed as|what changed|conditioning/i)
}

// ─────────────────────────────────────────────────────────────────────────────

test.describe('V4 TASK-006 Generate Focus/Recovery/Anchor/Intensity on /generate → /review (UI-D03)', () => {
  for (const { name, viewport } of VIEWPORTS) {
    test(`JOURNEY-003 ENTRY-004 ${name}: a returning athlete opens Focus, switches to Recovery, chooses Lower body, sets Intensity and reaches a matching Review`, async ({ page, visit, checkA11y }) => {
      test.setTimeout(150_000)
      await page.setViewportSize(viewport)
      const app = await syntheticApp(page, { history: RETURNING })
      await openGenerate(page, visit)

      // The recommended Focus, collapsed, beside the Balanced program.
      const main = page.locator('main')
      await expect(main.locator('.clr-v4-program-summary .clr-v4-program-value')).toHaveText('Balanced')
      await expect(focusValue(page)).toHaveText('Lower body')
      await expect(focusValue(page)).toHaveAccessibleName('Lower body, change focus')
      await expect(focusValue(page)).toHaveAttribute('aria-haspopup', 'dialog')
      await expect(main.getByRole('button', { name: /change focus/i })).toHaveCount(1)
      await expect(main.getByRole('button', { name: RECOVERY, exact: true })).toHaveCount(0)
      await expect(main.getByRole('group', { name: 'Anchor' })).toHaveCount(0)
      await expect(anyDialog(page)).toHaveCount(0)
      await expect(main.getByLabel('Place')).toBeVisible()
      await expect(main.getByLabel('Notes', { exact: true })).toBeVisible()
      await expectBareIntensity(page)
      await noHorizontalOverflow(page)
      await attachScreen(page, `generate-returning-${name}`)

      // Open: the shared focused dialog, opening focus on Close focus.
      await focusValue(page).tap()
      const focus = dialog(page, FOCUS_TITLE)
      await expect(focus).toBeVisible()
      await expect(focus).toHaveClass(/clr-logging-overlay/)
      await expect(focus.getByRole('button', { name: CLOSE_FOCUS, exact: true })).toBeFocused()
      await expect(radios(focus)).toHaveText(NORMAL_FOCUSES)
      await expect(focus.getByRole('radio', { name: 'Lower body' })).toHaveAttribute('aria-checked', 'true')
      await expect(focus.getByRole('button', { name: RECOVERY, exact: true })).toHaveAttribute('aria-pressed', 'false')
      await noHorizontalOverflow(page)
      await attachScreen(page, `generate-focus-dialog-${name}`)
      await checkA11y()

      // Switch to Recovery, then close: the switch is cancelled.
      await focus.getByRole('button', { name: RECOVERY, exact: true }).tap()
      const recovery = dialog(page, RECOVERY_FOCUS_TITLE)
      await expect(recovery).toBeVisible()
      await expect(radios(recovery)).toHaveText(RECOVERY_FOCUSES)
      await expect(recovery.getByRole('radio', { name: 'Power' })).toHaveCount(0)
      await attachScreen(page, `generate-recovery-dialog-${name}`)
      await recovery.getByRole('button', { name: CLOSE_FOCUS, exact: true }).tap()
      await expect(anyDialog(page)).toHaveCount(0)
      await expect(focusValue(page)).toBeFocused()
      await expect(focusValue(page)).toHaveText('Lower body')
      await expect(page).toHaveURL(/\/generate$/)

      // Reopened on the committed Normal mode; switch and choose Lower body: committed.
      await focusValue(page).tap()
      await expect(dialog(page, FOCUS_TITLE).getByRole('button', { name: RECOVERY, exact: true })).toHaveAttribute('aria-pressed', 'false')
      await dialog(page, FOCUS_TITLE).getByRole('button', { name: RECOVERY, exact: true }).tap()
      await dialog(page, RECOVERY_FOCUS_TITLE).getByRole('radio', { name: 'Lower body' }).tap()
      await expect(anyDialog(page)).toHaveCount(0)
      await expect(focusValue(page)).toBeFocused()
      await expect(focusValue(page)).toHaveText('Lower body · Recovery')
      await expect(focusItem(page)).not.toContainText('this workout only')
      await expect(page).toHaveURL(/\/generate\?recovery=1$/)

      // Intensity, place, time and notes.
      const slider = main.getByRole('slider', { name: /^Intensity/ })
      await slider.focus()
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowLeft')
      await expect(slider).toHaveValue('8')
      await expectBareIntensity(page)
      await main.getByLabel('Place').selectOption(HOME_PLACE)
      await main.getByLabel('Time available', { exact: true }).fill('35')
      await main.getByLabel('Notes', { exact: true }).fill('Tight hamstrings today.')
      await noHorizontalOverflow(page)
      await attachScreen(page, `generate-composed-${name}`)
      await checkA11y()

      // Generate: what was displayed is what is sent, and Review shows it.
      await generateButton(page).tap()
      await expect(page).toHaveURL((url) => url.pathname === '/review', { timeout: 30_000 })
      await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(WORKOUT_TITLE)
      expect(app.generations()).toHaveLength(1)
      expect(app.generations()[0]).toMatchObject({
        goal: 'active_recovery',
        focus: 'lower_body',
        requested_intensity: 8,
        requested_duration_mins: 35,
        location_id: HOME_PLACE,
        notes: 'Tight hamstrings today.',
        deload: false,
      })
      await expect(reviewFact(page, 'Anchor')).toHaveText('Lower body')
      await expect(reviewFact(page, 'Goal')).toHaveText('Active recovery')
      await expect(reviewFact(page, 'Intensity')).toHaveText('8')
      await attachScreen(page, `review-recovery-lower-${name}`)
      await checkA11y()
      app.assertContained({ generations: 1 })
    })
  }

  test('JOURNEY-003 ENTRY-005 phone-390: a first-workout athlete must choose an Anchor before Generate workout, and Review shows it', async ({ page, visit, checkA11y }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 390, height: 844 })
    const app = await syntheticApp(page, { history: [] })
    await openGenerate(page, visit)

    const main = page.locator('main')
    const anchor = main.getByRole('group', { name: 'Anchor' })
    await expect(anchor.getByRole('button')).toHaveText(NORMAL_FOCUSES)
    for (const chip of await anchor.getByRole('button').all()) await expect(chip).toHaveAttribute('aria-pressed', 'false')
    await expect(focusValue(page)).toHaveCount(0)
    await expect(generateButton(page)).toBeDisabled()
    await expectBareIntensity(page)
    await attachScreen(page, 'generate-first-phone-390')

    // Recovery on a first workout offers only the three body Anchors.
    await main.getByRole('button', { name: RECOVERY, exact: true }).tap()
    await expect(anchor.getByRole('button')).toHaveText(RECOVERY_FOCUSES)
    await main.getByRole('button', { name: RECOVERY, exact: true }).tap()
    await expect(anchor.getByRole('button')).toHaveText(NORMAL_FOCUSES)

    await anchor.getByRole('button', { name: /^Full body/ }).tap()
    await expect(generateButton(page)).toBeEnabled()
    await checkA11y()
    await generateButton(page).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/review', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(WORKOUT_TITLE)
    expect(app.generations()[0]).toMatchObject({ goal: 'balanced', focus: 'full_body', location_id: PLACE })
    await expect(reviewFact(page, 'Anchor')).toHaveText('Full body')
    await expect(reviewFact(page, 'Goal')).toHaveText('Balanced')
    app.assertContained({ generations: 1 })
  })

  test('JOURNEY-003 Power phone-390: a recommended Power is not offered under Recovery, Escape cancels the switch, and the request never pairs them', async ({ page, visit }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 390, height: 844 })
    const app = await syntheticApp(page, { history: POWER_DUE })
    await openGenerate(page, visit)

    await expect(focusValue(page)).toHaveText('Power')
    await focusValue(page).tap()
    await dialog(page, FOCUS_TITLE).getByRole('button', { name: RECOVERY, exact: true }).tap()
    const recovery = dialog(page, RECOVERY_FOCUS_TITLE)
    await expect(radios(recovery)).toHaveText(RECOVERY_FOCUSES)
    await expect(recovery.getByRole('radio', { checked: true })).toHaveCount(0)

    // Escape cancels the uncommitted switch.
    await page.keyboard.press('Escape')
    await expect(anyDialog(page)).toHaveCount(0)
    await expect(focusValue(page)).toHaveText('Power')
    await expect(page).toHaveURL(/\/generate$/)

    await focusValue(page).tap()
    await dialog(page, FOCUS_TITLE).getByRole('button', { name: RECOVERY, exact: true }).tap()
    await dialog(page, RECOVERY_FOCUS_TITLE).getByRole('radio', { name: 'Full body' }).tap()
    await expect(anyDialog(page)).toHaveCount(0)
    await expect(focusValue(page)).toHaveText('Full body · Recovery')
    await expect(focusItem(page)).toContainText('this workout only')
    await expect(page).toHaveURL(/\/generate\?override=full_body&recovery=1$/)

    await generateButton(page).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/review', { timeout: 30_000 })
    expect(app.generations()[0]).toMatchObject({ goal: 'active_recovery', focus: 'full_body' })
    await expect(reviewFact(page, 'Anchor')).toHaveText('Full body')
    await expect(reviewFact(page, 'Goal')).toHaveText('Active recovery')
    app.assertContained({ generations: 1 })
  })

  test('JOURNEY-003 keyboard and reduced motion phone-390: the dialog opens on Close focus, nothing animates, and closing returns focus to the Focus value', async ({ page, visit, checkA11y }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 390, height: 844 })
    const app = await syntheticApp(page, { history: RETURNING, reducedMotion: true })
    await openGenerate(page, visit)
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)

    await focusValue(page).focus()
    await page.keyboard.press('Enter')
    const focus = dialog(page, FOCUS_TITLE)
    await expect(focus).toBeVisible()
    await expect(focus.getByRole('button', { name: CLOSE_FOCUS, exact: true })).toBeFocused()
    // At rest at once: nothing finite still running, nothing left blank.
    await expect.poll(() => page.evaluate(() =>
      document.getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .filter((animation) => animation.playState === 'running').length)).toBe(0)
    const blanked = await focus.evaluate((element) =>
      [element, ...element.querySelectorAll('h2, button, legend')]
        .filter((node) => {
          const style = getComputedStyle(node)
          return style.opacity === '0' || style.visibility === 'hidden'
        }).length)
    expect(blanked).toBe(0)
    await checkA11y()

    // Keyboard: Tab reaches the checked focus; Enter on another commits and closes.
    await page.keyboard.press('Tab')
    await expect(focus.getByRole('radio', { name: 'Lower body' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(anyDialog(page)).toHaveCount(0)
    await expect(focusValue(page)).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(dialog(page, FOCUS_TITLE).getByRole('button', { name: CLOSE_FOCUS, exact: true })).toBeFocused()
    await dialog(page, FOCUS_TITLE).getByRole('radio', { name: 'Upper body' }).focus()
    await page.keyboard.press('Enter')
    await expect(anyDialog(page)).toHaveCount(0)
    await expect(focusValue(page)).toBeFocused()
    await expect(focusValue(page)).toHaveText('Upper body')
    await expect(focusItem(page)).toContainText('this workout only')
    await expect(page).toHaveURL(/\/generate\?override=upper_body$/)
    app.assertContained()
  })

  test('JOURNEY-003 failure phone-320: a failed generation keeps the athlete on /generate with the existing error, and Cancel returns every input', async ({ page, visit, checkA11y }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 320, height: 568 })
    const app = await syntheticApp(page, { history: RETURNING, failGeneration: true })
    await openGenerate(page, visit)

    const main = page.locator('main')
    await focusValue(page).tap()
    await dialog(page, FOCUS_TITLE).getByRole('button', { name: RECOVERY, exact: true }).tap()
    await dialog(page, RECOVERY_FOCUS_TITLE).getByRole('radio', { name: 'Upper body' }).tap()
    await expect(anyDialog(page)).toHaveCount(0)
    await main.getByLabel('Time available', { exact: true }).fill('30')
    await main.getByLabel('Notes', { exact: true }).fill('Left shoulder is tight.')
    await expect(page).toHaveURL(/\/generate\?override=upper_body&recovery=1$/)

    await generateButton(page).tap()
    await expect.poll(() => app.generations().length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1)
    expect(app.generations()[0]).toMatchObject({
      goal: 'active_recovery', focus: 'upper_body', requested_duration_mins: 30, notes: 'Left shoulder is tight.',
    })
    // The existing failure: said, on /generate, with Retry beside it.
    await expect(main.getByRole('status').filter({ hasText: /^Generation failed/ })).toBeVisible({ timeout: 15_000 })
    await expect(page).toHaveURL(/\/generate\?override=upper_body&recovery=1$/)
    const toast = page.getByRole('alert').filter({ hasText: 'Server error' })
    await expect(toast.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
    await toast.getByRole('button', { name: 'Dismiss', exact: true }).tap()
    await main.getByRole('button', { name: 'Cancel', exact: true }).tap()

    // Nothing was discarded.
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Generate')
    await expect(focusValue(page)).toHaveText('Upper body · Recovery')
    await expect(focusItem(page)).toContainText('this workout only')
    await expect(main.getByLabel('Time available', { exact: true })).toHaveValue('30')
    await expect(main.getByLabel('Notes', { exact: true })).toHaveValue('Left shoulder is tight.')
    await expect(page).toHaveURL(/\/generate\?override=upper_body&recovery=1$/)
    await expect(generateButton(page)).toBeEnabled()
    await noHorizontalOverflow(page)
    await attachScreen(page, 'generate-after-failure-phone-320')
    await checkA11y()
    app.assertContained({ generations: app.generations().length })
  })
})
