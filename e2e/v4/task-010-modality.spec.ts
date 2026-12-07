/**
 * Workout V4 TASK-010 (#774) — REQ-009 on the actual `/generate` → `/review` →
 * `/workout` routes. JOURNEY-005, completion owner:
 *
 *   ENTRY-009  a generated workout containing a conditioning block with a carry
 *              is in Review; the athlete inspects the conditioning, accepts it
 *              and starts the workout;
 *   outcome    on /workout the conditioning rows show reps or seconds, the carry
 *              is timed, and the existing actual entry matches the modality;
 *   recovery   output with a mixed modality or distance for new work is refused
 *              through the existing bounded correction/error path before Review.
 *
 *   AC-V4-009-04  the existing format badges (CIRCUIT, EMOM) and movement rows
 *                 carry the reps or seconds targets on both routes, and the
 *                 existing entry is the modality's own: Seconds for the timed
 *                 carry's set logger, reps for the scheduled ladder's rounds.
 *   AC-V4-009-01/02/03, at the route: the first composition (a metred carry in a
 *                 mixed block, and the ladder as a plain alternating EMOM) never
 *                 reaches Review; the corrected one does, one modality per block,
 *                 the ladder on `scheduled_starts` with both movements in every
 *                 round, and is saved as reviewed.
 *
 * Synthetic and contained. Generation is answered by the offline generation test
 * double — the shipped `generate-workout` pipeline mounted by
 * `src/test/generation-reliability/composition-lane.ts` (prompt, validator,
 * bounded retry, hydration) playing recorded model replies over the committed
 * seed — so no model is called and nothing is metered. Start's `persist_session`
 * and `start_session` are answered by the transcribed session functions
 * (`src/test/session-double.ts`); every other read is answered here and nothing
 * is forwarded. This is UI and contract proof, not hosted persistence.
 */
import { spawn } from 'node:child_process'
import { createServer, type AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import type { Locator, Page, Route } from '@playwright/test'

import { readE2eEnv } from '../../scripts/e2e/env.mjs'
import {
  GENERATION_SINGLE_ATTEMPT_ACCEPT,
  generationRequestSchema,
  type GenerationRequest,
} from '../../src/state/schemas'
import {
  LANE_LOCATION_ID,
  LANE_USER_ID,
  completion,
  createCompositionLane,
  type ProviderReply,
} from '../../src/test/generation-reliability/composition-lane'
import { seededCatalog } from '../../src/test/seed-catalog'
import { createSessionDouble } from '../../src/test/session-double'
import { fixtureLocation, onboardedProfile } from '../../src/test/user-data-double'
import {
  CARRY_SECONDS,
  MODALITY_LANE,
  MODALITY_TITLE,
  conditioningWorkout,
  mixedModalityWorkout,
} from '../../src/test/v4-conditioning-fixtures'
import { installDeterministicCapture } from '../design-0143/fixtures'
import { expect, test as scanned } from '../fixtures'
import { routeEntrySettled } from '../support/route-entry'

const OWNER = LANE_USER_ID
const PLACE = LANE_LOCATION_ID
const TOKEN = 'synthetic-v4-task-010-session'
const STORE = 'https://synthetic-v4-task-010.store.invalid'
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, HEAD, POST, PATCH, DELETE, OPTIONS',
  'access-control-expose-headers': 'x-request-id',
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

async function waitForOrigin(origin: string, deadline: number, exited: () => number | null) {
  const own = `${origin}/@fs${resolve(REPO_ROOT, 'package.json')}`
  while (Date.now() < deadline) {
    const code = exited()
    if (code !== null) throw new Error(`Synthetic TASK-010 server exited (${code}) before ${origin} was ready`)
    try {
      if ((await fetch(origin)).ok && (await fetch(own)).ok) return
    } catch {
      // Not listening yet.
    }
    await new Promise((settle) => setTimeout(settle, 250))
  }
  throw new Error(`Synthetic TASK-010 origin ${origin} did not start`)
}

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
          VITE_SUPABASE_URL: 'https://synthetic-v4-task-010.supabase.invalid',
          VITE_SUPABASE_ANON_KEY: 'synthetic-v4-task-010-public-placeholder',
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

const READ_RPCS = new Set([
  'streak_sessions', 'constraints_in_force', 'anchor_evidence', 'conditioning_history',
  'generation_refusal_diagnostics', 'generation_candidate_sets_for_goal', 'generation_candidate_sets',
  'generation_equipment', 'generation_candidates',
])
const SESSION_RPCS = new Set(['persist_session', 'start_session', 'resume_session', 'session_snapshot', 'session_as_performed'])

async function syntheticApp(page: Page, replies: readonly ProviderReply[]) {
  const lane = createCompositionLane(MODALITY_LANE, replies)
  const store = createSessionDouble({
    url: STORE, anonKey: 'anon', users: { [TOKEN]: OWNER },
    exerciseIds: seededCatalog().map((exercise) => exercise.id),
  })
  const names = new Map(seededCatalog().map((exercise) => [exercise.id, exercise.name]))
  const unexpected: string[] = []
  const generations: GenerationRequest[] = []
  const sessionCalls: string[] = []
  const guard = await installDeterministicCapture(page, { skin: 'clear', reducedMotion: true })

  const handler = async (route: Route) => {
    const request = route.request()
    const url = new URL(request.url())
    const name = url.pathname.split('/').at(-1) ?? ''
    const reply = (body: unknown, status = 200) =>
      route.fulfill({ status, headers: CORS, json: body }).catch(() => undefined)
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    if (url.pathname.startsWith('/functions/v1/')) {
      if (request.method() === 'POST' && name === 'generate-workout') {
        // The offline generation test double: the shipped pipeline, played
        // recorded model replies. Its answer — a workout or the typed error —
        // is what the browser receives.
        const body = generationRequestSchema.parse(request.postDataJSON())
        generations.push(body)
        const single = request.headers().accept === GENERATION_SINGLE_ATTEMPT_ACCEPT
        const answer = await lane.generate(body, single ? 1 : undefined)
        return route.fulfill({
          status: answer.status,
          headers: { ...CORS, 'x-request-id': body.request_id },
          json: answer.body,
        }).catch(() => undefined)
      }
      unexpected.push(`${request.method()} ${url.pathname}`)
      return route.abort('blockedbyclient')
    }
    if (request.method() === 'GET') {
      if (name === 'profiles') return reply([onboardedProfile({ id: OWNER })])
      if (name === 'locations') {
        return reply([fixtureLocation({ id: PLACE, user_id: OWNER, tier: 'home', name: 'Home gym', is_default: true })])
      }
      if (name === 'exercise_definitions') {
        const id = url.searchParams.get('id')?.replace(/^eq\./, '') ?? ''
        return reply(names.has(id)
          ? [{ id, name: names.get(id), coaching_cues: [], regression: null, progression: null }]
          : [])
      }
      // Every other read is an empty answer: no history, anchors or favorites.
      return reply([])
    }
    if (request.method() === 'POST' && url.pathname.includes('/rpc/')) {
      if (READ_RPCS.has(name)) return reply([])
      if (SESSION_RPCS.has(name)) {
        // Start persists and starts through the transcribed session functions.
        sessionCalls.push(name)
        const answer = await store.fetch(`${STORE}/rest/v1/rpc/${name}`, {
          method: 'POST',
          headers: { apikey: 'anon', Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
          body: request.postData() ?? '{}',
        })
        return route.fulfill({ status: answer.status, headers: CORS, body: await answer.text(), contentType: 'application/json' })
          .catch(() => undefined)
      }
    }
    unexpected.push(`${request.method()} ${url.pathname}`)
    return reply({ code: 'PGRST000', message: 'Unexpected synthetic V4 TASK-010 request.' }, 503)
  }
  await page.route('**/rest/v1/**', handler)
  await page.route('**/auth/v1/**', handler)
  await page.route('**/functions/v1/**', handler)
  await page.addInitScript(({ owner, token }) => {
    localStorage.setItem('clear.auth.session', JSON.stringify({
      accessToken: token, refreshToken: 'synthetic-v4-task-010-refresh',
      expiresAt: Date.now() + 60 * 60 * 1000,
      user: { id: owner, email: 'synthetic-v4-task-010@example.invalid' },
    }))
  }, { owner: OWNER, token: TOKEN })

  return { lane, store, generations, sessionCalls, unexpected, guard }
}

// ─────────────────────────────────────────────────────────────────────────────
// Readers
// ─────────────────────────────────────────────────────────────────────────────

const GENERATE = 'Generate workout'

async function attachScreen(page: Page, name: string) {
  await routeEntrySettled(page)
  await test.info().attach(`${name}.png`, { body: await page.screenshot({ caret: 'hide', fullPage: true }), contentType: 'image/png' })
}

/** A route's movement groups whose heading is Conditioning: one per conditioning block. */
const conditioningGroups = (page: Page) =>
  page.locator('main .clr-movement-group').filter({
    has: page.locator('.clr-movement-group-header__title', { hasText: /^Conditioning$/ }),
  })

const badgesOf = (groups: Locator) => groups.locator('.clr-movement-group-header__badge')
const rowNames = (group: Locator) => group.locator('.clr-movement-identity__name > span:first-child')
const rowTargets = (group: Locator) => group.locator('.clr-movement-identity__prescription')

/** A distance in metres or miles anywhere in the text: new work never states one. */
const DISTANCE = /\b\d+(?:\.\d+)?\s?(?:m|km|mi|ft)\b|\bmetres?\b|\bmeters?\b/

async function generateFullBody(page: Page, visit: (path: string) => Promise<void>) {
  await visit('/generate')
  const main = page.locator('main')
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Generate')
  // A first workout: the athlete chooses the Anchor; Full body, at a Home gym.
  await main.getByRole('group', { name: 'Anchor' }).getByRole('button', { name: /^Full body/ }).tap()
  await main.getByLabel('Time available', { exact: true }).fill('45')
  await expect(page.getByRole('button', { name: GENERATE, exact: true })).toBeEnabled()
  await page.getByRole('button', { name: GENERATE, exact: true }).tap()
}

test.describe('V4 TASK-010 reps/time conditioning, timed carries and scheduled ladders on /review → /workout', () => {
  test('JOURNEY-005 ENTRY-009 phone-390: a refused mixed composition is corrected before Review; Review and Workout show reps or seconds, a timed carry and the modality’s own entry', async ({ page, visit, checkA11y }) => {
    test.setTimeout(150_000)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.clock.install()
    const app = await syntheticApp(page, [completion(mixedModalityWorkout()), completion(conditioningWorkout())])

    await generateFullBody(page, visit)
    await expect(page).toHaveURL((url) => url.pathname === '/review', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(MODALITY_TITLE)

    // Recovery path: the first answer was refused by the shipped validator and
    // corrected inside the one bounded retry — it never reached this screen.
    expect(app.generations).toHaveLength(1)
    expect(app.generations[0]).toMatchObject({ goal: 'balanced', focus: 'full_body', requested_duration_mins: 45, location_id: PLACE })
    const [first, second] = app.lane.providerCalls()
    expect(app.lane.providerCalls()).toHaveLength(2)
    const correction = second.user.slice(first.user.length)
    expect(correction).toContain('RETRY CORRECTION')
    expect(correction).toContain('farmers-carry is a carry, and carries are timed')
    expect(correction).toContain('a conditioning block prescribes one modality for every movement')
    expect(correction).toContain('ladder_timing {mode: scheduled_starts, rounds: 5, interval_seconds: 60, cap_seconds: null}')

    // Review: the existing format badges and movement rows, reps or seconds only.
    await routeEntrySettled(page)
    const review = conditioningGroups(page)
    await expect(review).toHaveCount(2)
    await expect(badgesOf(review)).toHaveText(['CIRCUIT', 'EMOM'])
    const circuit = review.nth(0)
    await expect(rowNames(circuit)).toHaveText(['01 farmers carry', '02 mountain climbers', '03 jump rope'])
    await expect(rowTargets(circuit)).toHaveText(['40 sec', '30 sec', '40 sec'])
    const ladder = review.nth(1)
    await expect(rowNames(ladder)).toHaveText(['01 burpees', '02 push ups'])
    await expect(rowTargets(ladder)).toHaveText(['5 rungs · 1-2-3-4-5 reps', '5 rungs · 5-4-3-2-1 reps'])
    // Both movements in every round: the scheduled ladder's own round grid.
    await expect(ladder.locator('[data-ladder-round]')).toHaveCount(5)
    await expect(ladder.locator('[data-ladder-round="1"] [data-ladder-entry] > [aria-hidden="true"]'))
      .toHaveText(['1 × burpees', '5 × push ups'])
    await expect(ladder.locator('[data-ladder-round="5"] [data-ladder-entry] > [aria-hidden="true"]'))
      .toHaveText(['5 × burpees', '1 × push ups'])
    for (const group of [circuit, ladder]) await expect(group).not.toContainText(DISTANCE)
    await expect(circuit).not.toContainText(/reps/)
    await attachScreen(page, 'review-conditioning-phone-390')
    await checkA11y()

    // Accept and start: what is saved is what was reviewed.
    await page.getByRole('button', { name: 'Start workout', exact: true }).click()
    await expect(page).toHaveURL((url) => url.pathname === '/workout', { timeout: 30_000 })
    expect(app.sessionCalls).toEqual(expect.arrayContaining(['persist_session', 'start_session']))
    const stored = app.store.store()
    const rows = (ids: readonly string[]) => stored.exercises.filter((row) => ids.includes(row.exercise_id))
    expect(rows(['farmers-carry', 'mountain-climbers', 'jump-rope']).map((row) =>
      [row.exercise_id, row.modality, row.target_value, row.distance_unit])).toEqual([
      ['farmers-carry', 'time', CARRY_SECONDS, null], ['mountain-climbers', 'time', 30, null], ['jump-rope', 'time', 40, null],
    ])
    expect(rows(['burpees', 'push-ups']).map((row) => [row.exercise_id, row.modality, row.target_sequence])).toEqual([
      ['burpees', 'reps', [1, 2, 3, 4, 5]], ['push-ups', 'reps', [5, 4, 3, 2, 1]],
    ])
    expect(stored.exercises.every((row) => row.modality !== 'distance')).toBe(true)

    // Workout: the conditioning section, with the same badges and rows.
    await routeEntrySettled(page)
    await page.getByRole('button', { name: 'All sections', exact: true }).click()
    await page.getByRole('button', { name: /^Conditioning, / }).click()
    await expect(page.getByRole('heading', { level: 2, name: 'Conditioning', exact: true }).first()).toBeVisible()
    const workout = conditioningGroups(page)
    await expect(workout).toHaveCount(2)
    await expect(badgesOf(workout)).toHaveText(['CIRCUIT', 'EMOM'])
    const performed = workout.nth(0)
    await expect(performed.locator('.clr-movement-identity__name > span:first-child'))
      .toHaveText(['1. farmers carry', '2. mountain climbers', '3. jump rope'])
    await expect(rowTargets(performed)).toHaveText(['40 sec', '30 sec', '40 sec'])
    await expect(performed).not.toContainText(DISTANCE)
    const scheduled = workout.nth(1)
    await expect(scheduled.locator('[data-structure-meta]')).toHaveText('5 rounds · a new round every 01:00')
    await expect(scheduled.locator('[data-ladder-movement]')).toHaveText([
      'burpees · 1 → 5 reps · +1 per round', 'push ups · 5 → 1 reps · −1 per round',
    ])
    await expect(scheduled.locator('[data-ladder-round="3"] [data-ladder-entry] > [aria-hidden="true"]'))
      .toHaveText(['3 × burpees', '3 × push ups'])
    await attachScreen(page, 'workout-conditioning-phone-390')
    await checkA11y()

    // The carry's existing entry is the set logger in seconds: no reps, no distance.
    await page.getByRole('button', { name: 'Rest for farmers carry', exact: true }).click()
    const entry = page.getByRole('dialog', { name: 'Log set 1', exact: true })
    await expect(entry).toBeVisible()
    await expect(entry).toContainText('farmers carry · 1 × 40 sec')
    await expect(entry.getByLabel('Seconds', { exact: true })).toBeVisible()
    await expect(entry.getByLabel('Reps', { exact: true })).toHaveCount(0)
    await expect(entry.getByLabel(/^Distance/)).toHaveCount(0)
    await attachScreen(page, 'workout-carry-entry-phone-390')
    await entry.getByRole('button', { name: 'Close log', exact: true }).click()
    await expect(entry).toBeHidden()
    await page.getByRole('button', { name: 'Hide load entry for farmers carry', exact: true }).click()

    // The scheduled ladder runs on its own clock; at its end its existing
    // result entry asks for the rounds reached, in reps.
    await scheduled.getByRole('button', { name: 'Start schedule', exact: true }).click()
    await page.clock.fastForward(5 * 60 * 1000 + 1000)
    const log = page.getByRole('dialog', { name: 'Log results', exact: true })
    await expect(log).toBeVisible()
    await expect(log.locator('[data-ladder-rung]')).toHaveCount(5)
    for (const [rung, label] of ['1 / 5', '2 / 4', '3', '4 / 2', '5 / 1'].entries()) {
      await expect(log.getByRole('button', { name: `Round ${rung + 1}: ${label} reps`, exact: true })).toBeVisible()
    }
    await expect(log).not.toContainText(DISTANCE)
    await attachScreen(page, 'workout-ladder-log-phone-390')
    await log.getByRole('button', { name: 'Close log', exact: true }).click()

    expect(app.unexpected, 'Every request has an explicit synthetic disposition').toEqual([])
    expect(app.guard.blockedGenerations(), 'No generation reached the model route').toBe(0)
  })

  test('JOURNEY-005 recovery phone-320: a mixed or metred composition refused twice ends in the existing error on /generate, never Review', async ({ page, visit }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 320, height: 568 })
    const app = await syntheticApp(page, [completion(mixedModalityWorkout()), completion(mixedModalityWorkout()), completion(conditioningWorkout())])

    await generateFullBody(page, visit)
    // The existing failure, said on /generate; the third recorded answer is never asked for.
    await expect(page.locator('main').getByRole('status').filter({ hasText: /^Generation failed/ })).toBeVisible({ timeout: 30_000 })
    await expect(page).toHaveURL((url) => url.pathname === '/generate')
    expect(app.lane.providerCalls()).toHaveLength(2)
    expect(app.lane.providerOverruns()).toBe(0)
    expect(app.sessionCalls.filter((name) => name === 'persist_session')).toEqual([])
    expect(app.store.store().sessions).toEqual([])
    // The exhausted-attempts error: the bounded correction was spent, and said so.
    const toast = page.getByRole('alert').filter({ hasText: 'Generation could not complete after two attempts.' })
    await expect(toast).toBeVisible()
    await expect(toast).toContainText(app.generations[0].request_id)
    await attachScreen(page, 'generate-refused-phone-320')
    await toast.getByRole('button', { name: 'Dismiss', exact: true }).tap()
    await page.locator('main').getByRole('button', { name: 'Cancel', exact: true }).tap()
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Generate')
    await expect(page.locator('main').getByLabel('Time available', { exact: true })).toHaveValue('45')
    expect(app.unexpected).toEqual([])
  })
})
