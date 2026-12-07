/**
 * Workout V4 TASK-016 (#780), completion owner of JOURNEY-009 — REQ-016 on the
 * actual `/review` → `/workout` → `/history/:id` routes, against the disposable
 * backend when one is configured.
 *
 *   ENTRY-015  a generated workout with Warm-up and Cooldown guides on /review:
 *              Accept (Start), the Warm-up guide timer started, paused,
 *              extended and run to its target, reload, finish, then the session
 *              opened from History and repeated;
 *   outcome    Warm-up and Cooldown show the title, the approximate duration and
 *              the movement names; the timer reaches its target-reached state
 *              without advancing or writing results; the guides persist after
 *              reload, in History and in the repeat (AC-V4-016-01/02/03/05);
 *   recovery   replacing the anchor updates its linked rehearsal before
 *              acceptance, and that is what is saved (AC-V4-016-02);
 *   recovery   a legacy session with a structured Warm-up still renders on
 *              /workout and /history/:id (AC-V4-016-02).
 *
 * Generation is the offline generation test double — the shipped
 * `generate-workout` pipeline (`composition-lane.ts`) playing a recorded reply
 * over the committed seed, given the browser's own Accept — so no model is
 * called and nothing is metered. With a backend, everything else is the real
 * database as a namespaced athlete created and deleted here: `complete_setup`,
 * candidates, `persist_session`, the reload, `complete_session`, History and
 * the repeat. Without one, the same walk runs synthetically (transcribed session
 * functions) as UI and contract proof only — never persistence proof.
 */
import type { Page } from '@playwright/test'

import { namespaceId } from '../../scripts/e2e/namespace.mjs'
import { EQUIPMENT_BY_TIER } from '../../src/state/onboarding'
import {
  GENERATION_ERROR_ACCEPT,
  GENERATION_V4_ACCEPT,
  V4_SETUP_DEFAULTS,
  sessionAcceptanceSchema,
  type SessionAcceptance,
  type SessionSnapshot,
} from '../../src/state/schemas'
import {
  LANE_LOCATION_ID,
  LANE_USER_ID,
  completion,
  createCompositionLane,
} from '../../src/test/generation-reliability/composition-lane'
import { GUIDE_LANE, GUIDE_TITLE, guideRequest, ordinaryWorkout } from '../../src/test/v4-guide-fixtures'
import { expect } from '../fixtures'
import { backend } from '../support/backend'
import { routeEntrySettled } from '../support/route-entry'
import { installOfflineApp, offlineGenerationTest } from '../support/v4-offline-generation'

const test = offlineGenerationTest('v4-task-016-guides')
const LIVE = backend.available
const SESSION_STORAGE_KEY = 'clear.auth.session'
const SYNTHETIC_TOKEN = 'synthetic-v4-task-016-guides'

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

const guide = (page: Page, title: 'Warm-up' | 'Cooldown') =>
  page.locator(`main [data-preparation-guide="${title}"]`)

/** A guide card's whole reading: `~N minutes|name|name…`. */
async function guideReading(page: Page, title: 'Warm-up' | 'Cooldown') {
  const card = guide(page, title).locator('.clr-card').first()
  await expect(card).toBeVisible()
  await expect(card.getByRole('heading', { name: title })).toBeVisible()
  const meta = ((await card.locator('span.label').first().textContent()) ?? '').trim()
  const names = await card.getByRole('list', { name: `${title} movements` }).getByRole('listitem').allTextContents()
  return [meta, ...names.map((name) => name.trim())].join('|')
}

/** The Primary lift's movement name on Review, as its row states it. */
async function anchorName(page: Page) {
  const group = page.locator('main .clr-movement-group').filter({
    has: page.locator('.clr-movement-group-header__title', { hasText: /^Primary lift$/ }),
  }).first()
  const name = group.locator('.clr-movement-identity__name > span:first-child').first()
  return ((await name.textContent()) ?? '').replace(/^\s*\d+\s*/, '').trim()
}

const timer = (page: Page) => page.getByRole('region', { name: 'Warm-up timer' })
const digits = async (page: Page) =>
  ((await timer(page).getByRole('timer').locator('[aria-hidden="true"]').first().textContent()) ?? '').trim()
const seconds = (reading: string) => {
  const [minutes, rest] = reading.split(':').map(Number)
  return minutes * 60 + rest
}
const sessionSeconds = async (page: Page) => {
  const text = (await page.getByRole('timer', { name: /^Session time/ }).textContent()) ?? ''
  const match = /(\d+):(\d{2})(?::(\d{2}))?/.exec(text)
  if (match === null) return Number.NaN
  return match[3] === undefined ? Number(match[1]) * 60 + Number(match[2]) : Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
}

async function attachScreen(page: Page, name: string) {
  await routeEntrySettled(page)
  await test.info().attach(`${name}.png`, { body: await page.screenshot({ caret: 'hide', fullPage: true }), contentType: 'image/png' })
}

async function jumpTo(page: Page, label: RegExp) {
  await page.getByRole('button', { name: 'All sections' }).tap()
  await page.getByRole('button', { name: label }).tap()
}

test.describe('V4 TASK-016 JOURNEY-009 versioned guides persist and the guide timer never advances the workout', () => {
  test.describe.configure({ mode: 'serial' })

  let athlete: Athlete | null = null
  let client: ReturnType<typeof backend.client> | null = null
  let email = ''

  test.beforeAll(async ({ browserName }, testInfo) => {
    void browserName
    if (!LIVE) return
    email = `clear-e2e-${namespaceId()}-${testInfo.project.name}-v4-guides@example.com`
    client = backend.client()
    const prior = await client.findUserByEmail(email)
    if (prior) await client.deleteUser(prior.id)
    const created = await client.ensureConfirmedUser(email)
    const session = await client.mintSession(email)
    const setup = await client.rpcAs('complete_setup', {
      p_location_name: `V4 guides gym ${namespaceId()}`,
      p_location_tier: 'home',
      p_equipment: [...EQUIPMENT_BY_TIER.home],
      p_goal_preset: V4_SETUP_DEFAULTS.goal_preset,
      p_sections: [...V4_SETUP_DEFAULTS.enabled_sections],
      p_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
    }, session.accessToken)
    expect(setup.ok, `setting up the guides athlete (status ${setup.status})`).toBe(true)
    const places = await client.selectAs('locations', { select: 'id', user_id: `eq.${created.id}` }, session.accessToken)
    expect(places.ok).toBe(true)
    const [place] = places.body as { id: string }[]
    athlete = { id: created.id, email, token: session.accessToken, refreshToken: session.refreshToken, place: place.id }
  })

  test.afterAll(async () => {
    if (client === null) return
    const provisioned = await client.findUserByEmail(email)
    if (provisioned) await client.deleteUser(provisioned.id)
    expect(await client.findUserByEmail(email), 'the guides athlete outlived the run').toBeNull()
  })

  test.beforeEach(async ({ page }) => {
    if (!LIVE) return
    if (athlete === null) throw new Error('the guides athlete was not provisioned')
    await page.addInitScript(({ key, value }) => {
      if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value)
    }, {
      key: SESSION_STORAGE_KEY,
      value: JSON.stringify({
        accessToken: athlete.token, refreshToken: athlete.refreshToken, expiresAt: expiryOf(athlete.token),
        user: { id: athlete.id, email: athlete.email },
      }),
    })
  })

  /** The athlete, the app and the two reads a check needs, in whichever mode this run is. */
  async function setUp(page: Page, replies: Parameters<typeof completion>[0][]) {
    const owner = athlete?.id ?? LANE_USER_ID
    const place = athlete?.place ?? LANE_LOCATION_ID
    const app = await installOfflineApp(page, {
      lane: GUIDE_LANE, replies: replies.map(completion), owner, place, token: SYNTHETIC_TOKEN, live: LIVE,
    })
    /** One of the session functions, as the athlete: the real one live, the transcribed one otherwise. */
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
    return { app, owner, place, rpc, latestSessionId }
  }

  test('ENTRY-015 phone-390: Accept, Start, the Warm-up guide timer to its target, reload, History and repeat — the guides persist and the timer never advances or writes', async ({ page, visit, checkA11y }) => {
    test.setTimeout(240_000)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.clock.install()
    const { app, rpc, latestSessionId } = await setUp(page, [ordinaryWorkout()])

    // /generate → /review: the first workout's Anchor, 45 minutes.
    await visit('/generate')
    const main = page.locator('main')
    await main.getByRole('group', { name: 'Anchor' }).getByRole('button', { name: /^Full body/ }).tap()
    await main.getByLabel('Time available', { exact: true }).fill('45')
    await page.getByRole('button', { name: 'Generate workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/review', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(GUIDE_TITLE)
    expect(app.generations[0].accept).toBe(GENERATION_V4_ACCEPT)

    // AC-V4-016-01: title, approximate total time, names on separate lines.
    expect(await guideReading(page, 'Warm-up')).toBe('~3 minutes|cat cow|leg swings|rdl rehearsal')
    expect(await guideReading(page, 'Cooldown')).toBe('~3 minutes|pigeon stretch|childs pose')
    await expect(main).not.toContainText('Prepare to hinge')
    await expect(main).not.toContainText('A paragraph the guide never shows.')
    await expect(guide(page, 'Warm-up').getByRole('timer')).toHaveCount(0)
    await attachScreen(page, 'review-guides-phone-390')
    await checkA11y()

    // Recovery: replacing the anchor moves its linked rehearsal before acceptance.
    await main.getByRole('button', { name: 'Swap rdl', exact: true }).tap()
    const dialog = page.getByRole('dialog', { name: 'Swap rdl' })
    const option = dialog.getByRole('list', { name: 'Alternatives' }).getByRole('button').first()
    await expect(option).toBeVisible({ timeout: 30_000 })
    await option.tap()
    await expect(dialog).toHaveCount(0)
    const anchor = await anchorName(page)
    expect(anchor).not.toBe('rdl')
    expect(await guideReading(page, 'Warm-up')).toBe(`~3 minutes|cat cow|leg swings|${anchor} rehearsal`)
    await attachScreen(page, 'review-anchor-replaced-phone-390')
    // The swap's confirmation toast sits over the footer until dismissed.
    const toast = page.locator('[data-clear-toast-host]')
    await toast.getByRole('button', { name: 'Dismiss' }).tap()
    await expect(toast).toHaveCount(0)

    // Accept: Start persists the composition and opens the workout at the Warm-up.
    await page.getByRole('button', { name: 'Start workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/workout', { timeout: 30_000 })
    const navigation = page.getByRole('navigation', { name: 'Workout sections' })
    await expect(navigation).toContainText(/1\D+5/)
    expect(await guideReading(page, 'Warm-up')).toBe(`~3 minutes|cat cow|leg swings|${anchor} rehearsal`)
    await expect(page.locator('main .clr-movement-group')).toHaveCount(0)

    // Saved as the versioned guide, with no block, its rehearsal the new anchor.
    const sessionId = await latestSessionId()
    const stored = await rpc('session_snapshot', { p_session_id: sessionId }) as SessionSnapshot
    const types = stored.sections.map((entry) => [entry.section.section_type, entry.blocks.length])
    expect(types).toEqual([['warmup', 0], ['primary_lift', 1], ['accessory', 1], ['conditioning', 1], ['cooldown', 0]])
    const warmGuide = stored.sections[0].section.preparation_guide as { version: number; anchor_rehearsal: { exercise_id: string; equipment: string } }
    const anchorRow = stored.sections[1].blocks[0].exercises.find((entry) => entry.exercise.revision_status === 'active')!.exercise
    expect(warmGuide.version).toBe(1)
    expect(warmGuide.anchor_rehearsal).toEqual({ exercise_id: anchorRow.exercise_id, equipment: anchorRow.equipment_used })
    expect(anchorRow.exercise_id).not.toBe('rdl')
    expect((stored.sections[4].section.preparation_guide as { anchor_rehearsal: unknown }).anchor_rehearsal).toBeNull()
    await attachScreen(page, 'workout-warmup-guide-phone-390')
    await checkA11y()

    // AC-V4-016-03: the timer. Nothing it does writes anything.
    const writes: string[] = []
    // A read RPC is a POST too; only a write is counted.
    const READS = /\/rpc\/(resume_session|session_snapshot|session_as_\w+|streak_sessions|anchor_evidence|conditioning_history|constraints_in_force|generation_\w+)$/
    const record = (request: { method(): string; url(): string }) => {
      const { pathname } = new URL(request.url())
      if (['GET', 'HEAD', 'OPTIONS'].includes(request.method()) || READS.test(pathname)) return
      if (/\/(rest|functions)\/v1\//.test(pathname)) writes.push(`${request.method()} ${pathname}`)
    }
    page.on('request', record)
    const total = seconds(await digits(page))
    expect(total).toBe(180)
    await expect(timer(page).getByRole('button')).toHaveText(['Start', 'Add 30 sec'])
    await expect(timer(page).getByRole('button', { name: /Dismiss|Hide|Skip|Close/ })).toHaveCount(0)
    await page.clock.fastForward(5_000)
    expect(seconds(await digits(page))).toBe(total)

    const sessionBefore = await sessionSeconds(page)
    await timer(page).getByRole('button', { name: 'Start', exact: true }).tap()
    await page.clock.fastForward(20_000)
    await expect.poll(async () => seconds(await digits(page))).toBe(total - 20)
    // The session clock counted those seconds once; no rest started.
    const sessionAfter = await sessionSeconds(page)
    expect(sessionAfter - sessionBefore).toBeGreaterThanOrEqual(19)
    expect(sessionAfter - sessionBefore).toBeLessThanOrEqual(25)
    await expect(page.getByRole('region', { name: 'Rest' })).toHaveCount(0)

    await timer(page).getByRole('button', { name: 'Pause', exact: true }).tap()
    await page.clock.fastForward(30_000)
    expect(seconds(await digits(page))).toBe(total - 20)
    await timer(page).getByRole('button', { name: 'Add 30 sec', exact: true }).tap()
    await expect.poll(async () => seconds(await digits(page))).toBe(total + 10)
    await timer(page).getByRole('button', { name: 'Start', exact: true }).tap()

    // Leave the section while it runs and come back: the same clock, still counting.
    await jumpTo(page, /^Primary lift, /)
    await expect(guide(page, 'Warm-up')).toHaveCount(0)
    await page.clock.fastForward(10_000)
    await jumpTo(page, /^Warm-up, /)
    await expect(timer(page)).toBeVisible()
    await expect.poll(async () => seconds(await digits(page))).toBeLessThanOrEqual(total)
    await expect(timer(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible()

    // The shared warning from ten seconds left.
    const left = seconds(await digits(page))
    await page.clock.fastForward((left - 8) * 1000)
    await expect(timer(page)).toHaveAttribute('data-urgent', 'true')
    await expect(timer(page).getByRole('status')).toHaveText('Final 10 seconds')
    await attachScreen(page, 'workout-guide-timer-warning-phone-390')

    // Target reached: 00:00 with the guide still drawn — no forced finish, no
    // advance, no performance write.
    await page.clock.fastForward(12_000)
    await expect.poll(() => digits(page)).toBe('00:00')
    await expect(timer(page).getByRole('button', { name: 'Time reached' })).toBeDisabled()
    expect(await guideReading(page, 'Warm-up')).toBe(`~3 minutes|cat cow|leg swings|${anchor} rehearsal`)
    await expect(navigation).toContainText(/1\D+5/)
    await expect(page).toHaveURL((url) => url.pathname === '/workout')
    await attachScreen(page, 'workout-guide-target-reached-phone-390')
    await checkA11y()
    page.off('request', record)
    expect(writes, 'the guide timer wrote nothing').toEqual([])

    // Reload: the saved guide reads back on the open section.
    await page.reload()
    await expect(navigation).toBeVisible({ timeout: 30_000 })
    await expect(navigation).toContainText(/1\D+5/)
    expect(await guideReading(page, 'Warm-up')).toBe(`~3 minutes|cat cow|leg swings|${anchor} rehearsal`)

    // Through the workout: a guide's forward action writes nothing for it.
    for (let step = 0; step < 4; step += 1) {
      await page.getByRole('button', { name: 'Next section', exact: true }).tap()
      await expect(navigation).toContainText(new RegExp(`${step + 2}\\D+5`))
    }
    expect(await guideReading(page, 'Cooldown')).toBe('~3 minutes|pigeon stretch|childs pose')
    await page.getByRole('button', { name: 'Finish workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/summary', { timeout: 30_000 })

    // History: the record's guides, read from the database.
    await visit('/history')
    await expect(page.locator('main li').filter({ hasText: GUIDE_TITLE }).first()).toBeVisible({ timeout: 30_000 })
    await visit(`/history/${sessionId}`)
    expect(await guideReading(page, 'Warm-up')).toBe(`~3 minutes|cat cow|leg swings|${anchor} rehearsal`)
    expect(await guideReading(page, 'Cooldown')).toBe('~3 minutes|pigeon stretch|childs pose')
    await expect(guide(page, 'Warm-up').getByRole('timer')).toHaveCount(0)
    await attachScreen(page, 'history-guides-phone-390')
    await checkA11y()

    // Repeat: Restart hands the stored workout, guides included, to Review.
    await page.getByRole('button', { name: 'Restart', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/review', { timeout: 30_000 })
    expect(await guideReading(page, 'Warm-up')).toBe(`~3 minutes|cat cow|leg swings|${anchor} rehearsal`)
    expect(await guideReading(page, 'Cooldown')).toBe('~3 minutes|pigeon stretch|childs pose')
    await attachScreen(page, 'review-repeat-guides-phone-390')

    expect(app.unexpected, 'Every request has an explicit disposition').toEqual([])
    expect(app.guard.blockedGenerations(), 'No generation reached the model route').toBe(0)
    expect(app.lane.providerOverruns()).toBe(0)
  })

  test('recovery phone-320: a legacy session with a structured Warm-up still renders on /workout and /history/:id', async ({ page, visit, checkA11y }) => {
    test.setTimeout(150_000)
    await page.setViewportSize({ width: 320, height: 568 })
    const { owner, place, rpc } = await setUp(page, [])

    // A workout composed for a 4.2.0 reader: structured Warm-up and Cooldown rows.
    const legacyLane = createCompositionLane(GUIDE_LANE, [completion(ordinaryWorkout())])
    const composed = await legacyLane.generate(guideRequest(45), undefined, GENERATION_ERROR_ACCEPT)
    const legacy = sessionAcceptanceSchema.parse({ ...(composed.body.acceptance as SessionAcceptance), location_id: place })
    expect(legacy.workout.sections[0].preparation_guide ?? null).toBeNull()
    expect(legacy.workout.sections[0].blocks).toHaveLength(1)
    const saved = await rpc('persist_session', { p_user_id: owner, p_session: legacy }) as SessionSnapshot
    await rpc('start_session', { p_session_id: saved.session.id })

    await visit('/workout')
    await expect(page.getByRole('navigation', { name: 'Workout sections' })).toBeVisible({ timeout: 30_000 })
    expect(await guideReading(page, 'Warm-up')).toMatch(/^~\d+ minutes?\|cat cow\|leg swings$/)
    await expect(timer(page)).toBeVisible()
    await expect(page.locator('main .clr-movement-group')).toHaveCount(0)
    await attachScreen(page, 'workout-legacy-warmup-phone-320')
    await checkA11y()

    await rpc('complete_session', { p_session_id: saved.session.id, p_actual_duration_mins: 30 })
    await visit(`/history/${saved.session.id}`)
    expect(await guideReading(page, 'Warm-up')).toMatch(/^~\d+ minutes?\|cat cow\|leg swings$/)
    expect(await guideReading(page, 'Cooldown')).toMatch(/^~\d+ minutes?\|pigeon stretch\|childs pose$/)
    await expect(guide(page, 'Warm-up').getByRole('timer')).toHaveCount(0)
    await attachScreen(page, 'history-legacy-warmup-phone-320')
  })
})
