/**
 * Workout V4 TASK-015 (#779), completion owner of JOURNEY-008 — REQ-015 on the
 * actual `/generate` → `/review` → `/workout` routes, against the disposable
 * backend when one is configured (gallery clear-workout-v4 `dbaacf3`, UI-D04
 * `/gallery/workout-v4?state=targets&view=proposed`: the conditioning row
 * "Thruster 8 reps · 20–25 lb per hand", and the no-guidance variant).
 *
 *   ENTRY-014  a workout in Review whose conditioning movement has a supported
 *              range (the dumbbell thruster, 20–25 lb per hand): Accept and
 *              Start, log the thruster at 30 lb (outside the range), reload
 *              and resume;
 *   outcome    the ordinary conditioning target row still shows 20–25 lb per
 *              hand after reload and resume, and the logged actual is one
 *              scalar weight (30 lb) — AC-V4-015-03/04;
 *   recovery   the shipped pipeline (ranges switched off): a reply carrying a
 *              malformed range is corrected through the existing bounded
 *              correction, and the row shows no number; Start saves no range
 *              and the optional actual weight starts blank.
 *
 * Ranges ship switched off (owner decision 4, 2026-12-02): no production
 * producer emits one until the owner sets `LOAD-RANGE-RULE`. ENTRY-014 needs a
 * workout that carries one, so its generation answer is the shipped pipeline's
 * (`composition-lane.ts`, the recorded reply over the committed seed) with the
 * thruster's range added where a source-supported composition would carry it
 * (`withThrusterRange`). Everything after that answer — Review, Start's
 * `persist_session`, the set write, reload, resume — is the real path: the
 * disposable backend as a namespaced athlete created and deleted per case,
 * or, without one, the synthetic stand-ins (UI and contract proof only, never
 * persistence proof). No model is called and nothing is metered.
 */
import type { Page, Request, Route } from '@playwright/test'

import { namespaceId } from '../../scripts/e2e/namespace.mjs'
import { EQUIPMENT_BY_TIER } from '../../src/state/onboarding'
import {
  GENERATION_V4_ACCEPT,
  V4_SETUP_DEFAULTS,
  generationRequestSchema,
  type SessionAcceptance,
  type SessionSnapshot,
  type TrainingContextRow,
} from '../../src/state/schemas'
import { LANE_LOCATION_ID, LANE_USER_ID, completion, type ProviderReply } from '../../src/test/generation-reliability/composition-lane'
import { GUIDE_LANE } from '../../src/test/v4-guide-fixtures'
import {
  BURPEES,
  RANGE,
  RANGES_MINUTES,
  RANGES_TITLE,
  THRUSTER,
  rangeWorkout,
  thrusterPayload,
  thrusterRecord,
  withThrusterRange,
} from '../../src/test/v4-range-fixtures'
import { insertableContext } from '../../src/test/v4-target-fixtures'
import { expect } from '../fixtures'
import { backend } from '../support/backend'
import { routeEntrySettled } from '../support/route-entry'
import { installOfflineApp, offlineGenerationTest } from '../support/v4-offline-generation'

const test = offlineGenerationTest('v4-task-015-ranges')
const LIVE = backend.available
const SESSION_STORAGE_KEY = 'clear.auth.session'
const SYNTHETIC_TOKEN = 'synthetic-v4-task-015-ranges'
const WEIGHT = /\b\d+(\.\d+)?\s*(lb|kg)\b/
const MIDPOINT = /22\.5/

function expiryOf(accessToken: string): number {
  const payload = accessToken.split('.')[1] ?? ''
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as { exp?: number }
  return typeof claims.exp === 'number' ? claims.exp * 1000 : Date.now() + 60 * 60 * 1000
}

interface Athlete {
  readonly id: string
  readonly email: string
  readonly token: string
  readonly refreshToken: string
  readonly place: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Readings
// ─────────────────────────────────────────────────────────────────────────────

/**
 * One movement's target row, as the screen draws it: the shared
 * `MovementIdentity`'s prescription and its load slot (null when empty).
 */
async function targetRow(page: Page, name: string) {
  await routeEntrySettled(page)
  return page.locator('main').evaluate((main, wanted) => {
    const text = (node: Element | null | undefined) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
    const identity = [...main.querySelectorAll('.clr-movement-identity')].find((node) => {
      const span = node.querySelector('.clr-movement-identity__name > span:first-child')?.cloneNode(true) as Element | undefined
      span?.querySelector('.clr-movement-identity__ordinal')?.remove()
      return text(span).replace(/^([A-Z]\d+|\d+)\.?\s+/, '') === wanted
    })
    if (identity === undefined) return null
    const detail = identity.querySelector('[data-movement-detail]')
    const parts = detail === null ? [] : [...detail.children].map((child) => text(child))
    return { prescription: parts[0] ?? null, load: parts[1] ?? null }
  }, name)
}

/** Review's read of the prepared movement records, to be awaited before reading a row. */
function preparedRead(page: Page) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url())
    return response.request().method() === 'GET' && url.pathname.endsWith('/rest/v1/training_contexts') &&
      url.searchParams.get('kind') === 'eq.movement'
  }, { timeout: 60_000 })
}

async function expectPreparedReadSettled(page: Page, read: ReturnType<typeof preparedRead>) {
  expect((await read).ok(), 'Review read the prepared records').toBe(true)
  await expect(page.getByText('Reading load history')).toHaveCount(0)
  await expect(page.getByText('Suggested weights didn’t load')).toHaveCount(0)
}

const logDialog = (page: Page) => page.locator('dialog.clr-logging-overlay[open]')

async function attachScreen(page: Page, name: string, movement?: string) {
  await routeEntrySettled(page)
  if (movement !== undefined) {
    await page.locator('main .clr-movement-identity').filter({ hasText: movement }).first()
      .evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }))
  }
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((animation) =>
    animation.playState === 'running' && Number.isFinite(Number(animation.effect?.getComputedTiming().endTime))).length)).toBe(0)
  await test.info().attach(`${name}.png`, { body: await page.screenshot({ caret: 'hide' }), contentType: 'image/png' })
}

async function toConditioning(page: Page) {
  await expect(page.getByRole('navigation', { name: 'Workout sections' })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'All sections', exact: true }).tap()
  await page.getByRole('button', { name: /^Conditioning, / }).tap()
  await expect(page.getByRole('button', { name: `Rest for ${THRUSTER.name}`, exact: true })).toBeVisible({ timeout: 30_000 })
}

/** Every set write the page sends (`mutate_set_observation`), with its body. */
function recordSetWrites(page: Page) {
  const writes: Record<string, unknown>[] = []
  const record = (request: Request) => {
    if (request.method() !== 'POST' || !/\/rest\/v1\/rpc\/mutate_set_observation$/.test(new URL(request.url()).pathname)) return
    writes.push(request.postDataJSON() as Record<string, unknown>)
  }
  page.on('request', record)
  return { writes, stop: () => page.off('request', record) }
}

const savedExercise = (snapshot: SessionSnapshot, exerciseId: string) =>
  snapshot.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))
    .find((entry) => entry.exercise.exercise_id === exerciseId)!

// ─────────────────────────────────────────────────────────────────────────────

test.describe('V4 TASK-015 JOURNEY-008 a supported conditioning range persists through Review, Workout and reload', () => {
  let athlete: Athlete | null = null
  let client: ReturnType<typeof backend.client> | null = null
  let email = ''

  test.beforeEach(async ({ page }, testInfo) => {
    athlete = null
    if (!LIVE) return
    const caseId = testInfo.testId.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 16)
    email = `clear-e2e-${namespaceId()}-${testInfo.project.name}-v4-ranges-${caseId}@example.com`
    client = backend.client()
    const prior = await client.findUserByEmail(email)
    if (prior) await client.deleteUser(prior.id)
    const created = await client.ensureConfirmedUser(email)
    const session = await client.mintSession(email)
    const setup = await client.rpcAs('complete_setup', {
      p_location_name: `V4 ranges gym ${namespaceId()}`,
      p_location_tier: 'home',
      p_equipment: [...EQUIPMENT_BY_TIER.home],
      p_goal_preset: V4_SETUP_DEFAULTS.goal_preset,
      p_sections: [...V4_SETUP_DEFAULTS.enabled_sections],
      p_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
    }, session.accessToken)
    expect(setup.ok, `setting up the ranges athlete (status ${setup.status})`).toBe(true)
    const places = await client.selectAs('locations', { select: 'id', user_id: `eq.${created.id}` }, session.accessToken)
    expect(places.ok).toBe(true)
    const [place] = places.body as { id: string }[]
    athlete = { id: created.id, email, token: session.accessToken, refreshToken: session.refreshToken, place: place.id }
    const value = JSON.stringify({
      accessToken: athlete.token, refreshToken: athlete.refreshToken, expiresAt: expiryOf(athlete.token),
      user: { id: athlete.id, email: athlete.email },
    })
    await page.addInitScript(({ key, stored }) => {
      if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, stored)
    }, { key: SESSION_STORAGE_KEY, stored: value })
  })

  test.afterEach(async () => {
    if (client === null || email === '') return
    const provisioned = await client.findUserByEmail(email)
    if (provisioned) await client.deleteUser(provisioned.id)
    expect(await client.findUserByEmail(email), 'the ranges athlete outlived the run').toBeNull()
  })

  /**
   * The app in whichever mode this run is, with the athlete's stored prepared
   * records. `supported` answers `generate-workout` with the shipped
   * pipeline's acceptance plus the thruster's range; otherwise the shipped
   * pipeline's answer is delivered exactly.
   */
  async function setUp(page: Page, options: {
    readonly replies: readonly ProviderReply[]
    readonly records: (owner: string) => TrainingContextRow[]
    readonly supported: boolean
  }) {
    const owner = athlete?.id ?? LANE_USER_ID
    const place = athlete?.place ?? LANE_LOCATION_ID
    const contexts = options.records(owner)
    const app = await installOfflineApp(page, {
      lane: GUIDE_LANE, replies: options.replies, owner, place, token: SYNTHETIC_TOKEN, live: LIVE, contexts,
    })
    if (LIVE && client !== null && athlete !== null) {
      for (const row of contexts) {
        const inserted = await client.insertAs('training_contexts', insertableContext(row), athlete.token)
        expect(inserted.ok, `inserting ${row.context_key} as the athlete (status ${inserted.status})`).toBe(true)
      }
    }
    const delivered: SessionAcceptance[] = []
    const accepts: string[] = []
    if (options.supported) {
      // Registered after the harness, so it answers generate-workout first.
      await page.route('**/functions/v1/generate-workout', async (route: Route) => {
        const request = route.request()
        if (request.method() !== 'POST') return route.fallback()
        const body = generationRequestSchema.parse(request.postDataJSON())
        const accept = request.headers().accept ?? ''
        accepts.push(accept)
        const answer = await app.lane.generate({ ...body, location_id: LANE_LOCATION_ID }, undefined, accept)
        const acceptance = answer.body.acceptance as SessionAcceptance | undefined
        const json = acceptance === undefined
          ? answer.body
          : { ...answer.body, acceptance: withThrusterRange({ ...acceptance, location_id: place }) }
        if (acceptance !== undefined) delivered.push((json as { acceptance: SessionAcceptance }).acceptance)
        return route.fulfill({
          status: answer.status,
          headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': 'x-request-id', 'x-request-id': body.request_id },
          json,
        }).catch(() => undefined)
      })
    }
    const rpc = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
      if (LIVE && client !== null && athlete !== null) {
        const answer = await client.rpcAs(name, args, athlete.token)
        expect(answer.ok, `${name} (status ${answer.status})`).toBe(true)
        return answer.body
      }
      const answer = await app.store.fetch(`https://synthetic-v4.store.invalid/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers: { apikey: 'anon', Authorization: `Bearer ${SYNTHETIC_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
      })
      expect(answer.ok, `${name} (status ${answer.status})`).toBe(true)
      return answer.json()
    }
    const latestSessionId = async (): Promise<string> => {
      if (LIVE && client !== null && athlete !== null) {
        const rows = await client.selectAs('workout_sessions', { select: 'id', order: 'created_at.desc', limit: '1' }, athlete.token)
        return (rows.body as { id: string }[])[0].id
      }
      const sessions = app.store.store().sessions
      return [...sessions].sort((left, right) => left.created_at.localeCompare(right.created_at)).at(-1)!.id
    }
    /** A later refresh of the thruster's record: another range, and a heavier reference. */
    const refresh = async () => {
      const payload = thrusterPayload({
        reference: { load: { value: 35, unit: 'lb', per_hand: true }, reps: 8, date: '2026-12-06' },
        conditioning_range: { ...RANGE, lower: 30, upper: 35 },
      })
      if (LIVE && client !== null && athlete !== null) {
        const updated = await client.updateAs('training_contexts', { context_key: `eq.${contexts[0].context_key}` },
          { payload, source_revision: 6, processed_at: new Date().toISOString() }, athlete.token)
        expect(updated.ok, `refreshing the thruster's record (status ${updated.status})`).toBe(true)
        return
      }
      contexts[0] = { ...contexts[0], payload, source_revision: 6 }
    }
    return { app, rpc, latestSessionId, refresh, delivered, accepts }
  }

  /** A first workout: the Full body Anchor, 45 minutes, Generate → Review. */
  async function generate(page: Page, visit: (path: string) => Promise<void>) {
    await visit('/generate')
    const main = page.locator('main')
    await main.getByRole('group', { name: 'Anchor' }).getByRole('button', { name: /^Full body/ }).tap()
    await main.getByLabel('Time available', { exact: true }).fill(String(RANGES_MINUTES))
    await page.getByRole('button', { name: 'Generate workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/review', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(RANGES_TITLE)
  }

  async function start(page: Page) {
    await page.getByRole('button', { name: 'Start workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/workout', { timeout: 30_000 })
    await toConditioning(page)
  }

  test('ENTRY-014 phone-390: Review shows db thruster 8 reps · 20–25 lb per hand with no weight action; Start saves the range; 30 lb (outside it) is the set’s one actual, held on this device then saved; reload and resume keep 20–25 lb per hand', async ({ page, visit, checkA11y }) => {
    test.setTimeout(300_000)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.clock.install()
    // A stored record for the thruster exists: Review and Workout never read a
    // suggestion or another range from it in place of the composition's.
    const { app, rpc, latestSessionId, refresh, delivered, accepts } = await setUp(page, {
      replies: [completion(rangeWorkout())],
      records: (owner) => [thrusterRecord(owner, {
        payload: thrusterPayload({ conditioning_range: { ...RANGE, lower: 15, upper: 18 } }),
      })],
      supported: true,
    })

    // ── Review: the range in the ordinary conditioning target row ─────────
    const read = preparedRead(page)
    await generate(page, visit)
    expect(app.lane.providerCalls()).toHaveLength(1)
    expect(delivered).toHaveLength(1)
    // The client that receives a range names the 4.3.0 reader.
    expect(accepts).toEqual([GENERATION_V4_ACCEPT])
    await expectPreparedReadSettled(page, read)
    expect(await targetRow(page, THRUSTER.name)).toEqual({ prescription: '8 reps', load: '20–25 lb per hand' })
    // The bodyweight movement states no weight.
    expect((await targetRow(page, BURPEES.name))?.load ?? '').not.toMatch(WEIGHT)
    // No Review weight change for the circuit, no picker, no field.
    const conditioning = page.locator('main [data-review-section]').filter({ hasText: THRUSTER.name })
    await expect(page.locator('main').getByRole('button', { name: /^(Suggested|Your weight|Change weight)/ })).toHaveCount(0)
    await expect(page.locator('main').getByRole('spinbutton')).toHaveCount(0)
    await expect(page.locator('main').getByRole('slider')).toHaveCount(0)
    await expect(conditioning).not.toContainText(MIDPOINT)
    await expect(conditioning).not.toContainText(/15–18/)
    await attachScreen(page, 'review-conditioning-range-phone-390', THRUSTER.name)
    await checkA11y()

    // ── Start: the range is saved as TASK-002's contract, beside no scalar ─
    await start(page)
    const sessionId = await latestSessionId()
    const accepted = await rpc('session_snapshot', { p_session_id: sessionId }) as SessionSnapshot
    const row = savedExercise(accepted, THRUSTER.exerciseId).exercise
    expect(row).toMatchObject({ load_type: 'none', load_value: null })
    expect(row.load_range).toEqual(RANGE)
    expect(savedExercise(accepted, BURPEES.exerciseId).exercise.load_range ?? null).toBeNull()

    // ── Workout: the same ordinary row ───────────────────────────────────
    expect(await targetRow(page, THRUSTER.name)).toEqual({ prescription: '8 reps', load: '20–25 lb per hand' })
    expect((await targetRow(page, BURPEES.name))?.load ?? '').not.toMatch(WEIGHT)
    await attachScreen(page, 'workout-conditioning-range-phone-390', THRUSTER.name)
    await checkA11y()

    // ── Log the thruster at 30 lb: the actual weight starts blank ─────────
    // The network refuses set writes until it is released: the set is held.
    let offline = true
    let refused = 0
    await page.route('**/rest/v1/rpc/mutate_set_observation', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      if (offline) {
        refused += 1
        return route.fulfill({
          status: 503,
          headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
          json: { code: 'PGRST000', message: 'Synthetic refused write.' },
        })
      }
      return route.fallback()
    })
    const writes = recordSetWrites(page)
    await page.getByRole('button', { name: `Rest for ${THRUSTER.name}`, exact: true }).tap()
    const entry = page.getByRole('dialog', { name: 'Log set 1', exact: true })
    await expect(entry).toBeVisible()
    await expect(entry.getByRole('button', { name: 'Close log', exact: true })).toBeFocused()
    // One optional weight field, blank: never a bound or the midpoint.
    await expect(entry.getByLabel('Weight', { exact: true })).toHaveCount(1)
    await expect(entry.getByLabel('Weight', { exact: true })).toHaveValue('')
    await expect(entry).not.toContainText(MIDPOINT)
    await attachScreen(page, 'workout-thruster-log-blank-weight-phone-390')
    await entry.getByLabel('Weight', { exact: true }).fill('30')
    await entry.getByLabel('Reps', { exact: true }).fill('8')
    await entry.getByRole('radio', { name: 'About right' }).check()
    await entry.getByRole('button', { name: 'Log set 1', exact: true }).tap()

    // The refused write is held on this device with what was entered — never
    // said to be saved — and the target row is unchanged beside it.
    const sets = page.locator('main').getByRole('list', { name: 'Logged sets' })
    await expect(sets).toContainText('Set 1 · 8 reps · 30 lb', { timeout: 15_000 })
    await expect.poll(() => refused, { timeout: 15_000 }).toBeGreaterThanOrEqual(1)
    await expect(sets).toContainText('On this device only', { timeout: 15_000 })
    await expect(sets).not.toContainText('Saved')
    expect(await targetRow(page, THRUSTER.name)).toEqual({ prescription: '8 reps', load: '20–25 lb per hand' })
    await attachScreen(page, 'workout-thruster-30-lb-held-phone-390', THRUSTER.name)
    offline = false
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(sets).toContainText('Saved', { timeout: 30_000 })
    await expect(sets).not.toContainText('On this device only')

    // Every write carried one scalar weight: 30 lb, the same observation retried.
    expect(writes.writes.length).toBeGreaterThanOrEqual(1)
    for (const write of writes.writes) {
      expect(write).toMatchObject({ p_operation: 'insert', p_set_number: 1, p_values: { weight: 30, weight_unit: 'lb', actual_reps: 8 } })
      expect(JSON.stringify(write)).not.toMatch(/range|lower|upper/)
    }
    expect(new Set(writes.writes.map((write) => write.p_observation_id)).size).toBe(1)
    writes.stop()

    const logged = await rpc('session_snapshot', { p_session_id: sessionId }) as SessionSnapshot
    const loggedRow = savedExercise(logged, THRUSTER.exerciseId)
    expect(loggedRow.exercise).toMatchObject({ load_type: 'none', load_value: null })
    expect(loggedRow.exercise.load_range).toEqual(RANGE)
    expect(loggedRow.set_logs.map((set) => [set.set_number, set.weight, set.weight_unit, set.actual_reps]))
      .toEqual([[1, 30, 'lb', 8]])

    // ── A later refresh, reload, then resume: the same range ──────────────
    await refresh()
    await page.reload()
    await toConditioning(page)
    expect(await targetRow(page, THRUSTER.name)).toEqual({ prescription: '8 reps', load: '20–25 lb per hand' })
    await expect(page.locator('main')).toContainText('1 set logged')
    await expect(page.locator('main')).not.toContainText(/30–35|22\.5/)
    await attachScreen(page, 'workout-reloaded-range-phone-390', THRUSTER.name)

    await visit('/')
    await page.getByRole('button', { name: 'Resume workout' }).first().tap()
    await expect(page).toHaveURL((url) => url.pathname === '/workout', { timeout: 30_000 })
    await toConditioning(page)
    expect(await targetRow(page, THRUSTER.name)).toEqual({ prescription: '8 reps', load: '20–25 lb per hand' })
    const resumed = await rpc('session_snapshot', { p_session_id: sessionId }) as SessionSnapshot
    expect(savedExercise(resumed, THRUSTER.exerciseId).exercise.load_range).toEqual(RANGE)
    expect(savedExercise(resumed, THRUSTER.exerciseId).set_logs.map((set) => set.weight)).toEqual([30])

    expect(app.unexpected, 'Every request has an explicit disposition').toEqual([])
    expect(app.guard.blockedGenerations(), 'No generation reached the model route').toBe(0)
    expect(app.lane.providerOverruns()).toBe(0)
  })

  test('recovery phone-320: ranges switched off — a reply with a malformed range is corrected once, the row shows no number, Start saves no range and the actual weight starts blank', async ({ page, visit, checkA11y }) => {
    test.setTimeout(240_000)
    await page.setViewportSize({ width: 320, height: 568 })
    await page.clock.install()
    const malformed = JSON.stringify(withThrusterRange({ workout: rangeWorkout() }, { ...RANGE, lower: 30 }).workout)
    const { app, rpc, latestSessionId } = await setUp(page, {
      replies: [completion(malformed), completion(rangeWorkout())],
      records: (owner) => [thrusterRecord(owner)],
      supported: false,
    })

    const read = preparedRead(page)
    await generate(page, visit)
    // The existing bounded correction: one retry, told the path.
    const calls = app.lane.providerCalls()
    expect(calls).toHaveLength(2)
    expect(calls[1].user).toContain('RETRY CORRECTION')
    expect(calls[1].user).toContain('load_range.upper: upper must not be below lower')
    await expectPreparedReadSettled(page, read)
    const shown = await targetRow(page, THRUSTER.name)
    expect(shown?.prescription).toBe('8 reps')
    expect(shown?.load ?? null).toBeNull()
    await expect(page.locator('main').getByRole('button', { name: /^(Suggested|Your weight|Change weight)/ })).toHaveCount(0)
    await attachScreen(page, 'review-conditioning-no-range-phone-320', THRUSTER.name)
    await checkA11y()

    await start(page)
    const sessionId = await latestSessionId()
    const saved = await rpc('session_snapshot', { p_session_id: sessionId }) as SessionSnapshot
    const row = savedExercise(saved, THRUSTER.exerciseId).exercise
    expect(row).toMatchObject({ load_type: 'none', load_value: null })
    expect(row.load_range ?? null).toBeNull()
    expect((await targetRow(page, THRUSTER.name))?.load ?? null).toBeNull()

    await page.getByRole('button', { name: `Rest for ${THRUSTER.name}`, exact: true }).tap()
    const entry = page.getByRole('dialog', { name: 'Log set 1', exact: true })
    await expect(entry).toBeVisible()
    await expect(entry.getByLabel('Weight', { exact: true })).toHaveValue('')
    await attachScreen(page, 'workout-thruster-blank-weight-phone-320')
    await entry.getByRole('button', { name: 'Close log', exact: true }).tap()
    await expect(logDialog(page)).toHaveCount(0)

    await page.reload()
    await toConditioning(page)
    expect((await targetRow(page, THRUSTER.name))?.load ?? null).toBeNull()

    expect(app.unexpected, 'Every request has an explicit disposition').toEqual([])
    expect(app.guard.blockedGenerations(), 'No generation reached the model route').toBe(0)
    expect(app.lane.providerOverruns()).toBe(0)
  })
})
