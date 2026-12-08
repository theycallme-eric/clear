/**
 * Workout V4 TASK-018 (#782), completion owner of JOURNEY-011 — REQ-018 on the
 * actual `/history` → `/history/:id` and `/review` routes, against the
 * disposable backend when one is configured.
 *
 *   ENTRY-017  a fixture athlete owning a legacy session (4.2.0: a structured
 *              Warm-up, one prescribed anchor weight, a 500 m rowing-machine
 *              piece in a conditioning AMRAP, numeric RPE) and a V4 session
 *              (4.3.0: Warm-up/Cooldown guides, an accepted 25 lb per hand
 *              target, a 20–25 lb per hand conditioning range, categorical
 *              Effort), each saved as a favorite: open each session's details,
 *              then repeat the V4 favorite;
 *   outcome    the details show what was prescribed and performed that day —
 *              never today's 35 lb suggestion, never a range bound as the
 *              weight lifted — with numeric RPE under the Effort title; the
 *              repeat opens Review, today's target is accepted as a new
 *              prescription, and the original session and favorite keep 25 lb
 *              (AC-V4-018-01/02);
 *   recovery   the legacy distance workout is repeated exactly (Restart: Start
 *              saves 500 m in metres), and its favorite is changed only
 *              explicitly — the swap says a replacement can't take metres, the
 *              section is regenerated into reps-or-time work — after which the
 *              repeat claims none of the original AMRAP's best (AC-V4-018-02/03).
 *
 * The fixture sessions are written through the session functions as the
 * athlete (`persist_session`, the set and block-result rows, `complete_session`,
 * `save_favorite`) — the real ones on the disposable backend as a namespaced
 * athlete created and deleted per case, else the transcribed ones (synthetic:
 * UI and contract proof only, never persistence proof). The one model-backed
 * call, the section regeneration, is the offline generation test double (the
 * shipped `generate-section` pipeline with a recorded reply); nothing is
 * metered. Non-personal synthetic data only.
 */
import { randomUUID } from 'node:crypto'

import type { Page, Route } from '@playwright/test'

import { namespaceId } from '../../scripts/e2e/namespace.mjs'
import { favoriteDraft } from '../../src/state/favorites'
import { EQUIPMENT_BY_TIER } from '../../src/state/onboarding'
import {
  V4_SETUP_DEFAULTS,
  savedWorkoutRowSchema,
  sessionReconstructionSchema,
  type ExerciseSetLogRow,
  type SavedWorkoutDraft,
  type SavedWorkoutRow,
  type SessionAcceptance,
  type SessionSnapshot,
  type TrainingContextRow,
} from '../../src/state/schemas'
import { LANE_LOCATION_ID, LANE_USER_ID, completion, type ProviderReply } from '../../src/test/generation-reliability/composition-lane'
import { GUIDE_LANE, sectionReply } from '../../src/test/v4-guide-fixtures'
import {
  LEGACY_AMRAP_ROUNDS,
  LEGACY_TITLE,
  ROWER,
  V4_TITLE,
  legacyAcceptance,
  legacyChangedConditioning,
  rowRecord,
  v4Acceptance,
} from '../../src/test/v4-history-fixtures'
import { THRUSTER } from '../../src/test/v4-range-fixtures'
import { ROW, insertableContext } from '../../src/test/v4-target-fixtures'
import { expect } from '../fixtures'
import { backend } from '../support/backend'
import { routeEntrySettled } from '../support/route-entry'
import { installOfflineApp, offlineGenerationTest } from '../support/v4-offline-generation'

const test = offlineGenerationTest('v4-task-018-history')
const LIVE = backend.available
const SESSION_STORAGE_KEY = 'clear.auth.session'
const SYNTHETIC_TOKEN = 'synthetic-v4-task-018-history'
const STORE = 'https://synthetic-v4.store.invalid'
const LEGACY_DATE = '2026-11-20'
const V4_DATE = '2026-12-01'
const WEIGHT = /\b\d+(\.\d+)?\s*(lb|kg)\b/
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' }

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

/** One movement's target row, as `MovementIdentity` draws it: the prescription and the load slot. */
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

/** A movement's logged-set table on `/history/:id`: its column titles and each row's cells. */
async function setTable(page: Page, name: string) {
  const table = page.getByRole('table', { name: `Sets logged for ${name}` })
  await expect(table).toBeVisible()
  const headers = (await table.getByRole('columnheader').allTextContents()).map((cell) => cell.trim())
  const rows = await table.locator('tbody tr').evaluateAll((rows) => rows.map((row) =>
    [...row.querySelectorAll('td')].map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())))
  return { table, headers, rows }
}

/** Review's read of the prepared movement records, to be awaited before reading a row. */
function preparedRead(page: Page) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url())
    return response.request().method() === 'GET' && url.pathname.endsWith('/rest/v1/training_contexts')
  }, { timeout: 60_000 })
}

async function attachScreen(page: Page, name: string) {
  await routeEntrySettled(page)
  await test.info().attach(`${name}.png`, { body: await page.screenshot({ caret: 'hide', fullPage: true }), contentType: 'image/png' })
}

const exercisesOf = (snapshot: SessionSnapshot) =>
  snapshot.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))

const savedExercise = (snapshot: SessionSnapshot, exerciseId: string) => {
  const found = exercisesOf(snapshot).find((entry) => entry.exercise.exercise_id === exerciseId)
  if (found === undefined) throw new Error(`${exerciseId} is not in the saved session`)
  return found
}

// ─────────────────────────────────────────────────────────────────────────────

test.describe('V4 TASK-018 JOURNEY-011 History, favorites and repeats keep their original meaning', () => {
  let athlete: Athlete | null = null
  let client: ReturnType<typeof backend.client> | null = null
  let email = ''

  test.beforeEach(async ({ page }, testInfo) => {
    athlete = null
    if (!LIVE) return
    const caseId = testInfo.testId.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 16)
    email = `clear-e2e-${namespaceId()}-${testInfo.project.name}-v4-history-${caseId}@example.com`
    client = backend.client()
    const prior = await client.findUserByEmail(email)
    if (prior) await client.deleteUser(prior.id)
    const created = await client.ensureConfirmedUser(email)
    const session = await client.mintSession(email)
    const setup = await client.rpcAs('complete_setup', {
      p_location_name: `V4 history gym ${namespaceId()}`,
      p_location_tier: 'home',
      p_equipment: [...EQUIPMENT_BY_TIER.home],
      p_goal_preset: V4_SETUP_DEFAULTS.goal_preset,
      p_sections: [...V4_SETUP_DEFAULTS.enabled_sections],
      p_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
    }, session.accessToken)
    expect(setup.ok, `setting up the history athlete (status ${setup.status})`).toBe(true)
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
    expect(await client.findUserByEmail(email), 'the history athlete outlived the run').toBeNull()
  })

  /**
   * The app in whichever mode this run is, with the athlete's two recorded
   * sessions and their favorites written through the session functions, and
   * the stored prepared records `contexts` names.
   */
  async function setUp(page: Page, options: {
    readonly replies: readonly ProviderReply[]
    readonly contexts: (owner: string) => TrainingContextRow[]
  }) {
    const owner = athlete?.id ?? LANE_USER_ID
    const place = athlete?.place ?? LANE_LOCATION_ID
    const contexts = options.contexts(owner)
    const app = await installOfflineApp(page, {
      lane: GUIDE_LANE, replies: options.replies, owner, place, token: SYNTHETIC_TOKEN, live: LIVE, contexts,
    })

    const rpc = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
      if (LIVE && client !== null && athlete !== null) {
        const answer = await client.rpcAs(name, args, athlete.token)
        expect(answer.ok, `${name} (status ${answer.status})`).toBe(true)
        return answer.body
      }
      const answer = await app.store.fetch(`${STORE}/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers: { apikey: 'anon', Authorization: `Bearer ${SYNTHETIC_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
      })
      expect(answer.ok, `${name} (status ${answer.status})`).toBe(true)
      return answer.json()
    }
    const logSet = async (workoutExerciseId: string, setNumber: number, values: Partial<ExerciseSetLogRow>) => {
      const row = { workout_exercise_id: workoutExerciseId, set_number: setNumber, weight_unit: 'lb' as const, is_warmup_set: false, ...values }
      if (LIVE && client !== null && athlete !== null) {
        const inserted = await client.insertAs('exercise_set_logs', { id: randomUUID(), ...row }, athlete.token)
        expect(inserted.ok, `logging a fixture set (status ${inserted.status})`).toBe(true)
        return
      }
      app.store.logSet(row)
    }
    const scoreBlock = async (blockId: string, rounds: number) => {
      if (LIVE && client !== null && athlete !== null) {
        const inserted = await client.insertAs('block_results', { block_id: blockId, rounds_completed: rounds }, athlete.token)
        expect(inserted.ok, `scoring the fixture AMRAP (status ${inserted.status})`).toBe(true)
        return
      }
      app.store.recordBlockResult({ block_id: blockId, rounds_completed: rounds })
    }
    if (LIVE && client !== null && athlete !== null) {
      for (const row of contexts) {
        const inserted = await client.insertAs('training_contexts', insertableContext(row), athlete.token)
        expect(inserted.ok, `inserting ${row.context_key} as the athlete (status ${inserted.status})`).toBe(true)
      }
    }

    /** Accept, start, log, score and complete one fixture session; answers its id. */
    async function record(acceptance: SessionAcceptance, sets: Readonly<Record<string, readonly Partial<ExerciseSetLogRow>[]>>, amrapRounds: number | null) {
      const saved = await rpc('persist_session', { p_user_id: owner, p_session: acceptance }) as SessionSnapshot
      await rpc('start_session', { p_session_id: saved.session.id })
      for (const entry of exercisesOf(saved)) {
        for (const [index, values] of (sets[entry.exercise.exercise_id] ?? []).entries()) {
          await logSet(entry.exercise.id, index + 1, values)
        }
      }
      if (amrapRounds !== null) {
        const amrap = saved.sections.flatMap((section) => section.blocks).find((block) => block.block.structure_type === 'amrap')
        if (amrap === undefined) throw new Error('the fixture holds no AMRAP')
        await scoreBlock(amrap.block.id, amrapRounds)
      }
      await rpc('complete_session', { p_session_id: saved.session.id, p_actual_duration_mins: 44 })
      return saved.session.id
    }

    const legacyId = await record(legacyAcceptance(place, LEGACY_DATE), {
      rdl: [{ actual_reps: 5, weight: 60, rpe: 8 }, { actual_reps: 5, weight: 60, rpe: 8.5 }],
      [ROWER.exerciseId]: [{ actual_distance: 500, actual_distance_unit: 'm' }],
    }, LEGACY_AMRAP_ROUNDS)
    const v4Id = await record(await v4Acceptance(place, V4_DATE, owner), {
      [ROW.exerciseId]: [{ actual_reps: 10, weight: 30, effort: 'about_right' }],
      [THRUSTER.exerciseId]: [{ actual_reps: 8, weight: 30, effort: 'too_hard' }],
    }, null)

    // Each saved as a favorite, from its intended-at-start record, as Summary saves one.
    const favorites: SavedWorkoutRow[] = []
    const attempts: { id: string; saved_workout_id: string; session_id: string; started_at: string; completed_at: string | null }[] = []
    for (const sessionId of [legacyId, v4Id]) {
      const reconstruction = sessionReconstructionSchema.parse(await rpc('session_as_intended_at_start', { p_session_id: sessionId }))
      const draft = favoriteDraft(reconstruction)
      if (!draft.ok) throw new Error('the fixture favorite was refused')
      if (LIVE && client !== null && athlete !== null) {
        const saved = await rpc('save_favorite', { p_user_id: owner, p_favorite: draft.value }) as { favorite: unknown }
        favorites.push(savedWorkoutRowSchema.parse(saved.favorite))
        continue
      }
      const completedAt = app.store.store().sessions.find((row) => row.id === sessionId)!.completed_at!
      const row = savedFavorite(owner, draft.value, completedAt)
      favorites.push(row)
      attempts.push({ id: randomUUID(), saved_workout_id: row.id, session_id: sessionId, started_at: completedAt, completed_at: completedAt })
    }
    if (!LIVE) await serveFavorites(page, favorites, attempts)

    const latestSessionId = async (): Promise<string> => {
      if (LIVE && client !== null && athlete !== null) {
        const rows = await client.selectAs('workout_sessions', { select: 'id', order: 'created_at.desc', limit: '1' }, athlete.token)
        return (rows.body as { id: string }[])[0].id
      }
      const sessions = app.store.store().sessions
      return [...sessions].sort((left, right) => left.created_at.localeCompare(right.created_at)).at(-1)!.id
    }
    /** The favorite as stored now. */
    const favoriteNow = async (id: string): Promise<SavedWorkoutRow> => {
      if (LIVE && client !== null && athlete !== null) {
        const rows = await client.selectAs('saved_workouts', { select: '*', id: `eq.${id}` }, athlete.token)
        expect(rows.ok).toBe(true)
        return savedWorkoutRowSchema.parse((rows.body as unknown[])[0])
      }
      return favorites.find((row) => row.id === id)!
    }

    return { app, rpc, legacyId, v4Id, favorites, latestSessionId, favoriteNow }
  }

  test('ENTRY-017 phone-390: /history lists both; /history/:id shows each as prescribed and performed that day; the V4 favorite repeats on /review with today’s target accepted as a new prescription', async ({ page, visit, checkA11y }) => {
    test.setTimeout(300_000)
    await page.setViewportSize({ width: 390, height: 844 })
    // Today a refreshed record would suggest 35 lb per hand for the row.
    const { app, rpc, legacyId, v4Id, favorites, latestSessionId, favoriteNow } = await setUp(page, {
      replies: [],
      contexts: (owner) => [rowRecord(owner, 35)],
    })

    // ── /history: the inherited list — title, status, date — and its filters ─
    await visit('/history')
    const list = page.getByRole('list', { name: 'Workout history' })
    const legacyRow = list.locator('li').filter({ hasText: LEGACY_TITLE })
    const v4Row = list.locator('li').filter({ hasText: V4_TITLE })
    await expect(legacyRow).toContainText('Completed', { timeout: 30_000 })
    await expect(legacyRow).toContainText('Fri 20 Nov 2026')
    await expect(v4Row).toContainText('Completed')
    await expect(v4Row).toContainText('Tue 1 Dec 2026')
    await expect(legacyRow.getByRole('link', { name: LEGACY_TITLE })).toHaveAttribute('href', `/history/${legacyId}`)
    await expect(v4Row.getByRole('link', { name: V4_TITLE })).toHaveAttribute('href', `/history/${v4Id}`)
    await page.getByLabel('Show').selectOption({ label: 'Completed' })
    await expect(legacyRow).toBeVisible()
    await expect(v4Row).toBeVisible()
    await page.getByLabel('Show').selectOption({ label: 'Partial' })
    await expect(page.locator('main li').filter({ hasText: LEGACY_TITLE })).toHaveCount(0)
    await page.getByLabel('Show').selectOption({ label: 'All entries' })
    await expect(legacyRow).toBeVisible()
    await attachScreen(page, 'history-list-phone-390')

    // ── /history/:id, the legacy session as recorded ───────────────────────
    await visit(`/history/${legacyId}`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(LEGACY_TITLE, { timeout: 30_000 })
    // Legacy distance: prescribed and performed in metres.
    expect(await targetRow(page, ROWER.name)).toEqual({ prescription: '1 × 500 m', load: null })
    const rower = await setTable(page, ROWER.name)
    expect(rower.headers).toContain('Distance')
    expect(rower.rows[0]).toContain('500 m')
    // The single prescribed weight in the load slot; the sets keep their actuals.
    expect(await targetRow(page, 'rdl')).toEqual({ prescription: '3 × 5 reps', load: '60 lb' })
    const anchorSets = await setTable(page, 'rdl')
    // Numeric RPE, as stored, under the Effort title.
    expect(anchorSets.headers).toEqual(['Set', 'Weight', 'Reps', 'Effort'])
    expect(anchorSets.rows).toEqual([['60 lb', '5 reps', 'RPE 8'], ['60 lb', '5 reps', 'RPE 8.5']])
    await expect(page.getByRole('columnheader', { name: 'RPE' })).toHaveCount(0)
    // The structured warm-up still reads as the concise guide.
    await expect(page.locator('main [data-preparation-guide="Warm-up"]')).toBeVisible()
    await attachScreen(page, 'history-legacy-detail-phone-390')

    // ── /history/:id, the V4 session as recorded ───────────────────────────
    await visit(`/history/${v4Id}`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(V4_TITLE, { timeout: 30_000 })
    await expect(page.locator('main [data-preparation-guide="Warm-up"]')).toBeVisible()
    await expect(page.locator('main [data-preparation-guide="Cooldown"]')).toBeVisible()
    // The accepted target as accepted that day — never today's 35.
    expect(await targetRow(page, ROW.name)).toEqual({ prescription: '3 × 8–12 reps', load: '25 lb per hand' })
    await expect(page.locator('main')).not.toContainText('35 lb')
    const rowSets = await setTable(page, ROW.name)
    expect(rowSets.headers).toEqual(['Set', 'Weight', 'Reps', 'Effort'])
    expect(rowSets.rows[0].slice(0, 2)).toEqual(['30 lb', '10 reps'])
    await expect(rowSets.table.getByRole('img', { name: 'Effort: about right' })).toBeVisible()
    // The range is guidance in the target slot; the weight lifted is the set's own.
    expect(await targetRow(page, THRUSTER.name)).toEqual({ prescription: '1 × 8 reps', load: '20–25 lb per hand' })
    const thrusterSets = await setTable(page, THRUSTER.name)
    expect(thrusterSets.rows[0].slice(0, 2)).toEqual(['30 lb', '8 reps'])
    await expect(thrusterSets.table.getByRole('img', { name: 'Effort: too hard' })).toBeVisible()
    expect(thrusterSets.rows[0].join(' ')).not.toMatch(/20|25|22\.5/)
    // The bodyweight movement states its own guidance, never a number.
    expect((await targetRow(page, 'burpees'))?.load ?? '').not.toMatch(WEIGHT)
    await attachScreen(page, 'history-v4-detail-phone-390')
    await checkA11y()

    // ── Repeat the V4 favorite from Home's favorites ───────────────────────
    const v4Favorite = favorites.find((row) => row.title === V4_TITLE)!
    await visit('/?tab=favorites')
    const favoriteLine = page.locator('main li').filter({ hasText: V4_TITLE })
    await expect(favoriteLine).toBeVisible({ timeout: 30_000 })
    const read = preparedRead(page)
    await favoriteLine.getByRole('button', { name: 'Start', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/review', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(V4_TITLE)
    expect((await read).ok(), 'Review read the prepared records').toBe(true)
    await expect(page.getByText('Reading load history')).toHaveCount(0)
    // The original prescription, guides and range included; today's target is
    // the adapted part, offered in the row as a suggestion.
    await expect(page.locator('main [data-preparation-guide="Warm-up"]')).toBeVisible()
    expect(await targetRow(page, THRUSTER.name)).toEqual({ prescription: '8 reps', load: '20–25 lb per hand' })
    expect(await targetRow(page, ROW.name)).toEqual({ prescription: '3 × 8–12 reps', load: '35 lb per hand' })
    await expect(page.getByRole('button', { name: /^Suggested 35 lb per hand/ })).toBeVisible()
    await attachScreen(page, 'review-v4-favorite-adapted-phone-390')
    await checkA11y()

    // Start saves the adapted repeat as a new accepted prescription.
    await page.getByRole('button', { name: 'Start workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/workout', { timeout: 30_000 })
    const repeatId = await latestSessionId()
    expect(repeatId).not.toBe(v4Id)
    const repeat = await rpc('session_snapshot', { p_session_id: repeatId }) as SessionSnapshot
    const repeatRow = savedExercise(repeat, ROW.exerciseId)
    expect(repeatRow.exercise).toMatchObject({ load_type: 'absolute', load_value: 35 })
    expect((repeatRow.exercise.load_recommendation as { decision: { kind: string } }).decision.kind).toBe('increase')
    expect(repeatRow.set_logs).toEqual([])
    expect(savedExercise(repeat, THRUSTER.exerciseId).exercise.load_range).toMatchObject({ lower: 20, upper: 25, unit: 'lb', per_hand: true })

    // The original session and the favorite are exactly as they were.
    const original = await rpc('session_as_performed', { p_session_id: v4Id }) as SessionSnapshot
    const originalRow = savedExercise(original, ROW.exerciseId)
    expect(originalRow.exercise).toMatchObject({ load_type: 'absolute', load_value: 25 })
    expect(originalRow.set_logs.map((set) => [set.weight, set.effort])).toEqual([[30, 'about_right']])
    const kept = await favoriteNow(v4Favorite.id)
    expect(kept.workout_snapshot).toEqual(v4Favorite.workout_snapshot)
    expect(JSON.stringify(kept.workout_snapshot)).not.toContain('"load_value":35')

    expect(app.unexpected, 'Every request has an explicit disposition').toEqual([])
    expect(app.guard.blockedGenerations(), 'No generation reached the model route').toBe(0)
    expect(app.lane.providerCalls()).toHaveLength(0)
  })

  test('recovery phone-320: the legacy distance workout repeats exactly, and its favorite changes only explicitly — never converted, never a false best', async ({ page, visit, checkA11y }) => {
    test.setTimeout(300_000)
    await page.setViewportSize({ width: 320, height: 568 })
    const { app, rpc, legacyId, favorites, latestSessionId, favoriteNow } = await setUp(page, {
      replies: [completion(sectionReply(legacyChangedConditioning()))],
      contexts: () => [],
    })
    const legacyFavorite = favorites.find((row) => row.title === LEGACY_TITLE)!
    const note = page.locator('main [data-legacy-distance]')

    // ── Exact: Restart from the record's details ───────────────────────────
    await visit(`/history/${legacyId}`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(LEGACY_TITLE, { timeout: 30_000 })
    await page.getByRole('button', { name: 'Restart', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/review', { timeout: 30_000 })
    expect(await targetRow(page, ROWER.name)).toEqual({ prescription: '1 × 500 m', load: null })
    expect(await targetRow(page, 'rdl')).toEqual({ prescription: '3 × 5 reps', load: '60 lb' })
    await expect(note).toHaveText('Kept exactly: rowing machine 500 m stays a distance target. New work uses reps or time — regenerate Conditioning for a reps-or-time version.')
    await attachScreen(page, 'review-legacy-restart-exact-phone-320')
    await checkA11y()

    // The swap says why there is no replacement, and names the changed version.
    await page.getByRole('button', { name: `Swap ${ROWER.name}`, exact: true }).tap()
    const dialog = page.getByRole('dialog', { name: `Swap ${ROWER.name}` })
    await expect(dialog).toContainText('Kept exactly', { timeout: 30_000 })
    await expect(dialog).toContainText('a replacement can’t take a distance')
    await expect(dialog.getByRole('list', { name: 'Alternatives' })).toHaveCount(0)
    await expect(dialog).not.toContainText('Everything this location can do here')
    await attachScreen(page, 'review-legacy-swap-kept-phone-320')
    await dialog.getByRole('button', { name: `Keep ${ROWER.name}` }).tap()
    await expect(dialog).toHaveCount(0)

    // Start saves it exactly: metres, never seconds or reps.
    await page.getByRole('button', { name: 'Start workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/workout', { timeout: 30_000 })
    const exactId = await latestSessionId()
    expect(exactId).not.toBe(legacyId)
    const exact = await rpc('session_snapshot', { p_session_id: exactId }) as SessionSnapshot
    expect(savedExercise(exact, ROWER.exerciseId).exercise).toMatchObject({
      modality: 'distance', target_value: 500, distance_unit: 'm', target_kind: 'fixed',
    })
    expect(savedExercise(exact, 'rdl').exercise).toMatchObject({ load_type: 'absolute', load_value: 60 })
    // Finished, so the favorite's repeat below opens without an active session in the way.
    await rpc('complete_session', { p_session_id: exactId, p_actual_duration_mins: 40 })

    // ── The favorite: the original AMRAP's best, then the explicit changed version ─
    await visit('/?tab=favorites')
    const favoriteLine = page.locator('main li').filter({ hasText: LEGACY_TITLE })
    await expect(favoriteLine).toBeVisible({ timeout: 30_000 })
    await favoriteLine.getByRole('button', { name: 'Start', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/review', { timeout: 30_000 })
    await expect(note).toBeVisible()
    // Repeating the same AMRAP, its recorded best is stated as before.
    const progression = page.locator('main .clr-card').filter({ has: page.getByRole('heading', { name: 'Last time' }) }).first()
    await expect(progression).toContainText('Beat your best', { timeout: 30_000 })
    await expect(progression).toContainText(`${LEGACY_AMRAP_ROUNDS} rounds`)

    // The explicit compatible changed version: the section regenerated.
    await page.getByRole('button', { name: 'Regenerate Conditioning', exact: true }).tap()
    await expect(page.locator('[data-clear-toast-host]')).toContainText('Regenerated Conditioning.', { timeout: 30_000 })
    await page.locator('[data-clear-toast-host]').getByRole('button', { name: 'Dismiss' }).tap()
    expect(app.sections).toHaveLength(1)
    expect(await targetRow(page, ROWER.name)).toBeNull()
    expect(await targetRow(page, 'farmers carry')).toMatchObject({ prescription: '40 sec' })
    await expect(note).toHaveCount(0)
    // The changed AMRAP is no longer what is performed: no best is claimed for it.
    await expect(progression).not.toContainText('Beat your best')
    await expect(progression).toContainText('Completions')
    // Everything else is the favorite as saved.
    expect(await targetRow(page, 'rdl')).toEqual({ prescription: '3 × 5 reps', load: '60 lb' })
    await attachScreen(page, 'review-legacy-favorite-changed-phone-320')
    await checkA11y()

    await page.getByRole('button', { name: 'Start workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/workout', { timeout: 30_000 })
    const changedId = await latestSessionId()
    const changed = await rpc('session_snapshot', { p_session_id: changedId }) as SessionSnapshot
    const conditioningRows = changed.sections.find((section) => section.section.section_type === 'conditioning')!
      .blocks.flatMap((block) => block.exercises.map((entry) => entry.exercise))
    expect(conditioningRows.every((row) => row.modality === 'reps' || row.modality === 'time')).toBe(true)
    expect(conditioningRows.some((row) => row.exercise_id === ROWER.exerciseId)).toBe(false)
    expect(savedExercise(changed, 'rdl').exercise).toMatchObject({ load_type: 'absolute', load_value: 60 })

    // The favorite and the original session keep the 500 m row and its record.
    const kept = await favoriteNow(legacyFavorite.id)
    expect(kept.workout_snapshot).toEqual(legacyFavorite.workout_snapshot)
    expect(JSON.stringify(kept.workout_snapshot)).toContain('"distance_unit":"m"')
    const original = await rpc('session_as_performed', { p_session_id: legacyId }) as SessionSnapshot
    expect(savedExercise(original, ROWER.exerciseId).exercise).toMatchObject({ modality: 'distance', target_value: 500 })
    expect(savedExercise(original, ROWER.exerciseId).set_logs.map((set) => [set.actual_distance, set.actual_distance_unit])).toEqual([[500, 'm']])
    expect(savedExercise(original, 'rdl').set_logs.map((set) => set.rpe)).toEqual([8, 8.5])
    // Never relabelled: no seconds or reps were made of the metres.
    expect(savedExercise(original, ROWER.exerciseId).set_logs.map((set) => [set.actual_duration_seconds, set.actual_reps])).toEqual([[null, null]])

    expect(app.unexpected, 'Every request has an explicit disposition').toEqual([])
    expect(app.guard.blockedGenerations(), 'No generation reached the model route').toBe(0)
    expect(app.lane.providerOverruns()).toBe(0)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Synthetic favorites: what the disposable backend answers live
// ─────────────────────────────────────────────────────────────────────────────

/** A `saved_workouts` row as `save_favorite` writes it: the original session counted once. */
function savedFavorite(owner: string, draft: SavedWorkoutDraft, completedAt: string): SavedWorkoutRow {
  return savedWorkoutRowSchema.parse({
    id: randomUUID(),
    user_id: owner,
    original_session_id: draft.original_session_id,
    workout_snapshot: draft.workout_snapshot,
    snapshot_contract_version: draft.snapshot_contract_version,
    title: draft.title,
    session_focus: draft.session_focus,
    intensity: draft.intensity,
    duration_mins: draft.duration_mins,
    times_completed: 1,
    last_completed_at: completedAt,
    created_at: completedAt,
    updated_at: completedAt,
  })
}

/**
 * Synthetic only: the favorites read, the attempts read FAV-02 draws on, and
 * the attempt Review's Start writes — answered from the rows saved above.
 * Registered after the harness, so these answer first.
 */
async function serveFavorites(
  page: Page,
  favorites: readonly SavedWorkoutRow[],
  attempts: { id: string; saved_workout_id: string; session_id: string; started_at: string; completed_at: string | null }[],
) {
  await page.route('**/rest/v1/saved_workouts**', async (route: Route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    if (request.method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, headers: CORS, json: [...favorites].reverse() })
  })
  await page.route('**/rest/v1/saved_workout_completions**', async (route: Route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    if (request.method() === 'POST') {
      const posted = request.postDataJSON() as { saved_workout_id: string; session_id: string }
      const row = { id: randomUUID(), ...posted, started_at: new Date().toISOString(), completed_at: null }
      attempts.push(row)
      return route.fulfill({ status: 201, headers: CORS, json: [row] })
    }
    const wanted = new URL(request.url()).searchParams.get('saved_workout_id')?.replace(/^eq\./, '') ?? ''
    return route.fulfill({ status: 200, headers: CORS, json: attempts.filter((row) => row.saved_workout_id === wanted) })
  })
}
