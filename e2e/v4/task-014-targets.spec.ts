/**
 * Workout V4 TASK-014 (#778), completion owner of JOURNEY-007 — REQ-014 on the
 * actual `/generate` → `/review` → `/workout` → `/history/:id` routes, against
 * the disposable backend when one is configured (gallery clear-workout-v4
 * `dbaacf3`, UI-D04 `/gallery/workout-v4?state=targets&view=proposed`,
 * variants supported and no-guidance).
 *
 *   ENTRY-011  a workout in Review with a supported prepared decision (the
 *              three point row: a stored ready hold of 25 lb per hand):
 *              Accept and Start, then log set 1 at 30 lb with Effort;
 *   ENTRY-013  that started workout with its accepted target: a later context
 *              refresh, reload and resume, then Finish;
 *   outcome    the target row keeps the accepted 25 lb per hand; the logged set
 *              shows its own single 30 lb actual; `/history/:id` shows the same
 *              accepted target and the actual separately (AC-V4-014-01/02/03);
 *   ENTRY-012  a movement without supported guidance (DB incline press, no
 *              record): Accept, Start and open Log set;
 *   recovery   unsupported guidance shows no number and the optional actual
 *              weight starts blank; a save failure keeps the entered actuals
 *              on the existing retry/error path; the logging dialog moves focus
 *              to its close action and back, under reduced motion (AC-04).
 *
 * Generation is the offline generation test double — the shipped
 * `generate-workout` pipeline (`composition-lane.ts`) playing a recorded reply
 * over the committed seed, given the browser's own Accept — so no model is
 * called and nothing is metered. With a backend, everything else is the real
 * database as a namespaced athlete created and deleted per case: the stored
 * prepared records are inserted as the athlete (owner-only RLS) and read by
 * Review through PostgREST; `persist_session`, the set write
 * (`mutate_set_observation`), the reload, the completion
 * (`complete_session_with_context`) and `session_as_performed` are the real
 * ones. Without one, the same walk runs synthetically (transcribed session
 * functions, the records answered in the page) as UI and contract proof only —
 * never persistence proof.
 */
import type { Locator, Page, Request } from '@playwright/test'

import { namespaceId } from '../../scripts/e2e/namespace.mjs'
import { EQUIPMENT_BY_TIER } from '../../src/state/onboarding'
import {
  GENERATION_V4_ACCEPT,
  V4_SETUP_DEFAULTS,
  type SessionSnapshot,
  type TrainingContextRow,
} from '../../src/state/schemas'
import { LANE_LOCATION_ID, LANE_USER_ID, completion } from '../../src/test/generation-reliability/composition-lane'
import { GUIDE_LANE } from '../../src/test/v4-guide-fixtures'
import {
  PRESS,
  ROW,
  TARGETS_MINUTES,
  TARGETS_TITLE,
  insertableContext,
  pendingAnchorRow,
  rowDecision,
  rowPayload,
  targetContextRow,
  targetWorkout,
} from '../../src/test/v4-target-fixtures'
import { expect } from '../fixtures'
import { backend } from '../support/backend'
import { routeEntrySettled } from '../support/route-entry'
import { installOfflineApp, offlineGenerationTest } from '../support/v4-offline-generation'

const test = offlineGenerationTest('v4-task-014-targets')
const LIVE = backend.available
const SESSION_STORAGE_KEY = 'clear.auth.session'
const SYNTHETIC_TOKEN = 'synthetic-v4-task-014-targets'
const WEIGHT = /\b\d+(\.\d+)?\s*(lb|kg)\b/

/** Unix milliseconds encoded in the access token. */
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

/**
 * Review's read of the prepared movement records (`training_contexts`,
 * `kind=movement`), to be awaited before reading a target row. Review draws
 * the composition at once and the records land a round trip later (repair 1:
 * live, ~370 ms after the heading), so until then every row shows its composed
 * load and the inline "Reading load history" status.
 */
function preparedRead(page: Page) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url())
    return response.request().method() === 'GET' && url.pathname.endsWith('/rest/v1/training_contexts') &&
      url.searchParams.get('kind') === 'eq.movement'
  }, { timeout: 60_000 })
}

/** The read has answered and Review has drawn it: no loading or error status remains. */
async function expectPreparedReadSettled(page: Page, read: ReturnType<typeof preparedRead>) {
  expect((await read).ok(), 'Review read the prepared records').toBe(true)
  await expect(page.getByText('Reading load history')).toHaveCount(0)
  await expect(page.getByText('Suggested weights didn’t load')).toHaveCount(0)
}

/** The one movement panel on /workout, by its heading. */
function movementCard(page: Page, name: string): Locator {
  return page.locator('main section').filter({ has: page.getByRole('heading', { name, exact: true }) }).last()
}

const logDialog = (page: Page) => page.locator('dialog.clr-logging-overlay[open]')

/** The screen at rest, with `name`'s movement row in view when one is given. */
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

async function jumpTo(page: Page, label: RegExp) {
  await page.getByRole('button', { name: 'All sections' }).tap()
  await page.getByRole('button', { name: label }).tap()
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

/**
 * Reduced motion is honoured by the open logging dialog: nothing in it
 * animates under the setting, while the same elements do without it.
 */
async function expectDialogReducedMotion(page: Page) {
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
  const motion = () => page.evaluate(() => {
    const seconds = (value: string) => Math.max(...value.split(',').map((part) => (part.trim().endsWith('ms') ? parseFloat(part) / 1000 : parseFloat(part)) || 0))
    const elements = [...document.querySelectorAll('dialog.clr-logging-overlay[open], dialog.clr-logging-overlay[open] *')]
    return {
      longest: Math.max(0, ...elements.map((element) => {
        const style = getComputedStyle(element)
        return Math.max(seconds(style.transitionDuration), seconds(style.animationDuration))
      })),
      running: document.getAnimations().filter((animation) => animation.playState === 'running' &&
        Number.isFinite(Number(animation.effect?.getComputedTiming().endTime))).length,
    }
  })
  await expect.poll(async () => (await motion()).running).toBe(0)
  expect((await motion()).longest).toBeLessThanOrEqual(0.001)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  expect((await motion()).longest).toBeGreaterThan(0.001)
  await page.emulateMedia({ reducedMotion: 'reduce' })
}

// ─────────────────────────────────────────────────────────────────────────────

test.describe('V4 TASK-014 JOURNEY-007 suggested target → accepted snapshot → stable Workout/History target', () => {
  let athlete: Athlete | null = null
  let client: ReturnType<typeof backend.client> | null = null
  let email = ''

  test.beforeEach(async ({ page }, testInfo) => {
    athlete = null
    if (!LIVE) return
    const caseId = testInfo.testId.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 16)
    email = `clear-e2e-${namespaceId()}-${testInfo.project.name}-v4-targets-${caseId}@example.com`
    client = backend.client()
    const prior = await client.findUserByEmail(email)
    if (prior) await client.deleteUser(prior.id)
    const created = await client.ensureConfirmedUser(email)
    const session = await client.mintSession(email)
    const setup = await client.rpcAs('complete_setup', {
      p_location_name: `V4 targets gym ${namespaceId()}`,
      p_location_tier: 'home',
      p_equipment: [...EQUIPMENT_BY_TIER.home],
      p_goal_preset: V4_SETUP_DEFAULTS.goal_preset,
      p_sections: [...V4_SETUP_DEFAULTS.enabled_sections],
      p_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
    }, session.accessToken)
    expect(setup.ok, `setting up the targets athlete (status ${setup.status})`).toBe(true)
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
    expect(await client.findUserByEmail(email), 'the targets athlete outlived the run').toBeNull()
  })

  /**
   * The app in whichever mode this run is, with the athlete's stored prepared
   * records: inserted as the athlete live (owner-only RLS), answered in the
   * page synthetically. `refresh` replaces the row's record afterwards, as a
   * later save's refresh would.
   */
  async function setUp(page: Page, records: (owner: string) => TrainingContextRow[]) {
    const owner = athlete?.id ?? LANE_USER_ID
    const place = athlete?.place ?? LANE_LOCATION_ID
    const contexts = records(owner)
    const app = await installOfflineApp(page, {
      lane: GUIDE_LANE, replies: [completion(targetWorkout())], owner, place, token: SYNTHETIC_TOKEN, live: LIVE, contexts,
    })
    if (LIVE && client !== null && athlete !== null) {
      for (const row of contexts) {
        const inserted = await client.insertAs('training_contexts', insertableContext(row), athlete.token)
        expect(inserted.ok, `inserting ${row.context_key} as the athlete (status ${inserted.status})`).toBe(true)
      }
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
    /** A later refresh of the row's record: an increase to 30 lb now stands. */
    const refresh = async () => {
      const payload = rowPayload({ decision: rowDecision('increase', 30), increase_valid_through: '2099-12-31' })
      if (LIVE && client !== null && athlete !== null) {
        const updated = await client.updateAs('training_contexts', { context_key: `eq.${ROW.contextKey}` },
          { payload, source_revision: 4, processed_at: new Date().toISOString() }, athlete.token)
        expect(updated.ok, `refreshing the row's record (status ${updated.status})`).toBe(true)
        return
      }
      const index = contexts.findIndex((row) => row.context_key === ROW.contextKey)
      contexts[index] = { ...contexts[index], payload, source_revision: 4 }
    }
    return { app, rpc, latestSessionId, refresh }
  }

  /** A first workout: the Full body Anchor, 45 minutes, Generate → Review. */
  async function generate(page: Page, visit: (path: string) => Promise<void>) {
    await visit('/generate')
    const main = page.locator('main')
    await main.getByRole('group', { name: 'Anchor' }).getByRole('button', { name: /^Full body/ }).tap()
    await main.getByLabel('Time available', { exact: true }).fill(String(TARGETS_MINUTES))
    await page.getByRole('button', { name: 'Generate workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/review', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(TARGETS_TITLE)
  }

  /** Start workout, then the Accessory section, where both rows are. */
  async function startAtAccessory(page: Page) {
    await page.getByRole('button', { name: 'Start workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/workout', { timeout: 30_000 })
    await expect(page.getByRole('navigation', { name: 'Workout sections' })).toBeVisible({ timeout: 30_000 })
    await jumpTo(page, /^Accessory, /)
    await expect(movementCard(page, ROW.name)).toBeVisible()
  }

  /** The saved prescription rows of one movement. */
  const savedExercise = (snapshot: SessionSnapshot, exerciseId: string) =>
    snapshot.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))
      .find((entry) => entry.exercise.exercise_id === exerciseId)!

  test('ENTRY-011/ENTRY-013 phone-390: Review shows 3 × 8–12 reps · 25 lb per hand from the prepared decision; Start saves it with provenance; set 1 logged at 30 lb with Effort is its own single actual; a later refresh, reload and resume keep 25 lb per hand; /history/:id shows the target and the actual separately', async ({ page, visit, checkA11y }) => {
    test.setTimeout(300_000)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.clock.install()
    const { app, rpc, latestSessionId, refresh } = await setUp(page, (owner) => [targetContextRow(owner), pendingAnchorRow(owner)])

    // ── Review: the supported decision in the movement's own target row ────
    const read = preparedRead(page)
    await generate(page, visit)
    expect(app.generations[0].accept).toBe(GENERATION_V4_ACCEPT)
    // Until the records (and the profile's unit) land, the row shows its
    // composed load; then the prepared decision replaces it in the same slot.
    await expectPreparedReadSettled(page, read)
    await expect.poll(() => targetRow(page, ROW.name), { timeout: 15_000 })
      .toEqual({ prescription: '3 × 8–12 reps', load: '25 lb per hand' })
    // No guidance → no number: the press and the pending anchor show none.
    const press = await targetRow(page, PRESS.name)
    expect(press?.prescription).toBe('3 × 8–12 reps')
    expect(press?.load ?? '').not.toMatch(WEIGHT)
    expect((await targetRow(page, 'rdl'))?.load ?? '').not.toMatch(WEIGHT)
    // One quiet action, on the supported row only — no Last/date row, badge,
    // comparison panel, paragraph or load picker.
    const accessory = page.locator('main [data-review-section]').filter({ hasText: ROW.name })
    await expect(page.getByRole('button', { name: 'Suggested 25 lb per hand' })).toHaveCount(1)
    await expect(page.locator('main').getByRole('button', { name: /^(Suggested|Your weight)/ })).toHaveCount(1)
    await expect(accessory).not.toContainText(/\bLast\b|\d{4}-\d{2}-\d{2}|session(s)? of|increase|progress|personal best|\bPR\b/i)
    await expect(page.locator('main').getByRole('spinbutton')).toHaveCount(0)
    await attachScreen(page, 'review-targets-supported-phone-390', ROW.name)
    await checkA11y()

    // ── Start: the displayed suggestion is accepted with its provenance ────
    await startAtAccessory(page)
    const sessionId = await latestSessionId()
    const accepted = await rpc('session_snapshot', { p_session_id: sessionId }) as SessionSnapshot
    const row = savedExercise(accepted, ROW.exerciseId).exercise
    expect(row).toMatchObject({ load_type: 'absolute', load_value: 25 })
    expect(row.load_recommendation).toEqual({
      version: 1,
      decision: rowDecision(),
      accepted: { source: 'suggestion', load: { value: 25, unit: 'lb', per_hand: true } },
    })
    const pressRow = savedExercise(accepted, PRESS.exerciseId).exercise
    expect(pressRow).toMatchObject({ load_type: 'rir', load_value: 2 })
    expect(pressRow.load_recommendation ?? null).toBeNull()

    // /workout shows the same target in the same slot.
    expect(await targetRow(page, ROW.name)).toEqual({ prescription: '3 × 8–12 reps', load: '25 lb per hand' })
    expect((await targetRow(page, PRESS.name))?.load ?? '').not.toMatch(WEIGHT)
    await attachScreen(page, 'workout-targets-accessory-phone-390', ROW.name)

    // ── Log set 1 at 30 lb with Effort (AC-03), focus on Close log (AC-04) ─
    const writes = recordSetWrites(page)
    const card = movementCard(page, ROW.name)
    const rest = card.getByRole('button', { name: 'Rest', exact: true })
    await rest.tap()
    const form1 = page.getByRole('form', { name: `Log set 1 of ${ROW.name}` })
    await expect(form1).toBeVisible()
    await expect(logDialog(page).getByRole('button', { name: 'Close log', exact: true })).toBeFocused()
    // The optional actual weight starts at the accepted target, editable.
    await expect(form1.getByLabel('Weight')).toHaveValue('25')
    await form1.getByLabel('Weight').fill('30')
    await form1.getByLabel('Reps').fill('10')
    await form1.getByRole('radio', { name: 'About right' }).check()
    await form1.getByRole('button', { name: 'Log set 1', exact: true }).tap()

    // The existing save confirmation beside the running rest; no next form.
    const dialog = logDialog(page)
    await expect(dialog.getByRole('heading', { name: 'Set 1 logged', exact: true })).toBeVisible()
    await expect(dialog.getByRole('form')).toHaveCount(0)
    await expect(page.getByRole('form', { name: `Log set 2 of ${ROW.name}` })).toHaveCount(0)
    const status = dialog.locator('[role="status"].clr-set-sheet__saved, .clr-set-sheet__frame > [role="status"]')
    await expect(status).toContainText('Set 1 · 10 reps · 30 lb')
    await expect(status.getByRole('img', { name: 'Effort: about right' })).toBeVisible()
    await expect(status).toContainText('Saved', { timeout: 15_000 })
    await expect(dialog.getByRole('region', { name: 'Rest', exact: true })).toBeVisible()
    await expectDialogReducedMotion(page)
    await attachScreen(page, 'workout-set-1-logged-30-lb-phone-390')
    await checkA11y()

    // Skip rest ends the rest and the confirmation; focus returns; the next
    // form is not opened.
    await dialog.getByRole('region', { name: 'Rest', exact: true }).getByRole('button', { name: 'Skip rest' }).tap()
    await expect(logDialog(page)).toHaveCount(0)
    await expect(rest).toBeFocused()
    await expect(page.getByRole('form', { name: `Log set 2 of ${ROW.name}` })).toHaveCount(0)

    // Collapse: set 2's entry opens only from Rest, and its X closes it with nothing written.
    await rest.tap()
    await expect(page.getByRole('form', { name: `Log set 2 of ${ROW.name}` })).toBeVisible()
    await logDialog(page).getByRole('button', { name: 'Close log', exact: true }).tap()
    await expect(logDialog(page)).toHaveCount(0)
    await expect(rest).toBeFocused()

    // One write: set 1's own single actual, with its reps and Effort.
    expect(writes.writes).toHaveLength(1)
    expect(writes.writes[0]).toMatchObject({
      p_operation: 'insert', p_set_number: 1,
      p_values: { weight: 30, weight_unit: 'lb', actual_reps: 10, effort: 'about_right' },
    })
    writes.stop()
    // The target row is unchanged, and the one logged set reads 30 lb.
    expect(await targetRow(page, ROW.name)).toEqual({ prescription: '3 × 8–12 reps', load: '25 lb per hand' })
    await expect(card).toContainText('30 lb')
    const logged = await rpc('session_snapshot', { p_session_id: sessionId }) as SessionSnapshot
    const loggedRow = savedExercise(logged, ROW.exerciseId)
    expect(loggedRow.exercise.load_value).toBe(25)
    expect(loggedRow.exercise.load_recommendation).toEqual(row.load_recommendation)
    expect(loggedRow.set_logs.map((set) => [set.set_number, set.weight, set.weight_unit, set.actual_reps, set.effort]))
      .toEqual([[1, 30, 'lb', 10, 'about_right']])
    expect(savedExercise(logged, PRESS.exerciseId).set_logs).toEqual([])

    // ── ENTRY-013: a later refresh, then reload and resume ─────────────────
    await refresh()
    await page.reload()
    await expect(page.getByRole('navigation', { name: 'Workout sections' })).toBeVisible({ timeout: 30_000 })
    await expect(movementCard(page, ROW.name)).toBeVisible({ timeout: 30_000 })
    expect(await targetRow(page, ROW.name)).toEqual({ prescription: '3 × 8–12 reps', load: '25 lb per hand' })
    await expect(movementCard(page, ROW.name)).toContainText('30 lb')
    await attachScreen(page, 'workout-reloaded-after-refresh-phone-390', ROW.name)

    await visit('/')
    await page.getByRole('button', { name: 'Resume workout' }).first().tap()
    await expect(page).toHaveURL((url) => url.pathname === '/workout', { timeout: 30_000 })
    await expect(movementCard(page, ROW.name)).toBeVisible({ timeout: 30_000 })
    expect(await targetRow(page, ROW.name)).toEqual({ prescription: '3 × 8–12 reps', load: '25 lb per hand' })
    const resumed = await rpc('session_snapshot', { p_session_id: sessionId }) as SessionSnapshot
    expect(savedExercise(resumed, ROW.exerciseId).exercise.load_recommendation).toEqual(row.load_recommendation)

    // Finish, through the existing completion path.
    await jumpTo(page, /^Cooldown, /)
    await page.getByRole('button', { name: 'Finish workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/summary', { timeout: 30_000 })

    // ── /history/:id: the same accepted target, and the actual separately ──
    await visit(`/history/${sessionId}`)
    await expect(page.getByRole('table', { name: `Sets logged for ${ROW.name}` })).toBeVisible({ timeout: 30_000 })
    expect(await targetRow(page, ROW.name)).toEqual({ prescription: '3 × 8–12 reps', load: '25 lb per hand' })
    const table = page.getByRole('table', { name: `Sets logged for ${ROW.name}` })
    await expect(table).toContainText('30 lb')
    await expect(table).not.toContainText('25 lb')
    // V4 TASK-018: History states the press's own saved guidance (`2 RIR`), never a weight.
    expect((await targetRow(page, PRESS.name))?.load ?? '').not.toMatch(WEIGHT)
    await attachScreen(page, 'history-target-and-actual-phone-390', ROW.name)
    await checkA11y()
    const performed = await rpc('session_as_performed', { p_session_id: sessionId }) as SessionSnapshot
    expect(savedExercise(performed, ROW.exerciseId).exercise.load_recommendation).toEqual(row.load_recommendation)

    expect(app.unexpected, 'Every request has an explicit disposition').toEqual([])
    expect(app.guard.blockedGenerations(), 'No generation reached the model route').toBe(0)
    expect(app.lane.providerOverruns()).toBe(0)
  })

  test('ENTRY-012 phone-320: unsupported guidance shows no number and Log set starts blank; a refused save keeps the entered actuals on the existing retry path; the dialog focuses its close action and returns focus, under reduced motion', async ({ page, visit, checkA11y }) => {
    test.setTimeout(240_000)
    await page.setViewportSize({ width: 320, height: 568 })
    await page.clock.install()
    // No record for any movement: nothing is supported.
    const { app, rpc, latestSessionId } = await setUp(page, () => [])

    const read = preparedRead(page)
    await generate(page, visit)
    // The absences below are read only once the records' read has answered.
    await expectPreparedReadSettled(page, read)
    for (const name of [ROW.name, PRESS.name, 'rdl']) {
      const reading = await targetRow(page, name)
      expect(reading?.load ?? '', name).not.toMatch(WEIGHT)
    }
    expect(await targetRow(page, PRESS.name)).toEqual({ prescription: '3 × 8–12 reps', load: '2 RIR' })
    await expect(page.locator('main').getByRole('button', { name: /^(Suggested|Your weight)/ })).toHaveCount(0)
    await attachScreen(page, 'review-targets-no-guidance-phone-320', PRESS.name)
    await checkA11y()

    await startAtAccessory(page)
    const sessionId = await latestSessionId()
    const saved = await rpc('session_snapshot', { p_session_id: sessionId }) as SessionSnapshot
    // Nothing was displayed, so nothing was accepted in its place.
    for (const exerciseId of [ROW.exerciseId, PRESS.exerciseId]) {
      const exercise = savedExercise(saved, exerciseId).exercise
      expect(exercise).toMatchObject({ load_type: 'rir', load_value: 2 })
      expect(exercise.load_recommendation ?? null).toBeNull()
    }
    expect((await targetRow(page, PRESS.name))?.load ?? '').not.toMatch(WEIGHT)

    // Log set: the optional actual weight starts blank; focus on Close log.
    const card = movementCard(page, PRESS.name)
    const rest = card.getByRole('button', { name: 'Rest', exact: true })
    await rest.tap()
    const form1 = page.getByRole('form', { name: `Log set 1 of ${PRESS.name}` })
    await expect(form1).toBeVisible()
    await expect(logDialog(page).getByRole('button', { name: 'Close log', exact: true })).toBeFocused()
    await expect(form1.getByLabel('Weight')).toHaveValue('')
    await expectDialogReducedMotion(page)
    await attachScreen(page, 'workout-log-set-blank-weight-phone-320')
    await checkA11y()

    // A refused write: the next save of a set fails once, then the network answers.
    let refused = 0
    await page.route('**/rest/v1/rpc/mutate_set_observation', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      if (refused === 0) {
        refused += 1
        return route.fulfill({
          status: 503,
          headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
          json: { code: 'PGRST000', message: 'Synthetic refused write.' },
        })
      }
      return route.fallback()
    })
    await form1.getByLabel('Weight').fill('20')
    await form1.getByLabel('Reps').fill('9')
    await form1.getByRole('radio', { name: 'Too hard' }).check()
    await form1.getByRole('button', { name: 'Log set 1', exact: true }).tap()

    // Held on this device with what was entered — never said to be saved — then retried.
    const dialog = logDialog(page)
    await expect(dialog.getByRole('heading', { name: 'Set 1 logged', exact: true })).toBeVisible()
    const status = dialog.locator('[role="status"].clr-set-sheet__saved, .clr-set-sheet__frame > [role="status"]')
    await expect(status).toContainText('Set 1 · 9 reps · 20 lb')
    await expect(status).toContainText('On this device only')
    await expect(status).not.toContainText('Saved')
    expect(refused).toBe(1)
    await attachScreen(page, 'workout-refused-save-held-phone-320')
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(status).toContainText('Saved', { timeout: 30_000 })

    // Close log returns focus to the entry action; nothing else opened.
    await dialog.getByRole('button', { name: 'Close log', exact: true }).tap()
    await expect(logDialog(page)).toHaveCount(0)
    await expect(rest).toBeFocused()

    const stored = await rpc('session_snapshot', { p_session_id: sessionId }) as SessionSnapshot
    const pressSaved = savedExercise(stored, PRESS.exerciseId)
    expect(pressSaved.set_logs.map((set) => [set.set_number, set.weight, set.weight_unit, set.actual_reps, set.effort]))
      .toEqual([[1, 20, 'lb', 9, 'too_hard']])
    expect(pressSaved.exercise).toMatchObject({ load_type: 'rir', load_value: 2 })

    // Reload: the actual is the saved one; the row still states no weight.
    await page.reload()
    await expect(movementCard(page, PRESS.name)).toBeVisible({ timeout: 30_000 })
    await expect(movementCard(page, PRESS.name)).toContainText('20 lb')
    expect((await targetRow(page, PRESS.name))?.load ?? '').not.toMatch(WEIGHT)

    expect(app.unexpected, 'Every request has an explicit disposition').toEqual([])
    expect(app.lane.providerOverruns()).toBe(0)
  })
})
