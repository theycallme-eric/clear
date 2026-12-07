/**
 * Workout V4 TASK-017 (#781), completion owner of JOURNEY-010 — REQ-017 on the
 * actual `/generate` → `/review` → `/workout` → `/summary` routes, against the
 * disposable backend when one is configured (gallery clear-workout-v4
 * `dbaacf3`, UI-D05: normal 5 / short 4 / more accessories / core 6).
 *
 *   ENTRY-016  an accepted normal, shorter or standalone-core session on
 *              /review: Start workout, move Next/Previous through the sections,
 *              reload, then Finish;
 *   outcome    Review lists exactly the included sections, Cooldown before
 *              Regenerate; the navigation's count, position, Previous/Next/
 *              Finish and progress match them, with no phantom section; Finish
 *              reaches /summary (AC-V4-017-01, -02, -03);
 *   recovery   reload restores the accepted order, position and progress, and
 *              the guide timer's expiry completes nothing (AC-V4-017-02, -03);
 *   AC-04      a second accessory grouping stays a block of the one accessory
 *              section; an accessory forced into core is refused by the
 *              existing candidate check and corrected.
 *
 * Generation is the offline generation test double — the shipped
 * `generate-workout` pipeline (`composition-lane.ts`) playing recorded replies
 * over the committed seed, given the browser's own Accept — so no model is
 * called and nothing is metered. With a backend, everything else is the real
 * database as a namespaced athlete created and deleted per case:
 * `complete_setup`, candidates, `persist_session`, `block_results`, the reload,
 * the completion (`complete_session_with_context` since TASK-012) and
 * `session_as_performed`. Without one, the same walk
 * runs synthetically (transcribed session functions) as UI and contract proof
 * only — never persistence proof.
 */
import type { Page, Request } from '@playwright/test'

import { namespaceId } from '../../scripts/e2e/namespace.mjs'
import { EQUIPMENT_BY_TIER } from '../../src/state/onboarding'
import {
  GENERATION_V4_ACCEPT,
  V4_SETUP_DEFAULTS,
  type SessionSnapshot,
} from '../../src/state/schemas'
import {
  LANE_LOCATION_ID,
  LANE_USER_ID,
  completion,
} from '../../src/test/generation-reliability/composition-lane'
import { GUIDE_LANE } from '../../src/test/v4-guide-fixtures'
import {
  FORCED_ACCESSORY,
  SECTION_CASES,
  SECTIONS_TITLE,
  type SectionCase,
} from '../../src/test/v4-section-fixtures'
import { expect } from '../fixtures'
import { backend } from '../support/backend'
import { routeEntrySettled } from '../support/route-entry'
import { installOfflineApp, offlineGenerationTest } from '../support/v4-offline-generation'

const test = offlineGenerationTest('v4-task-017-sections')
const LIVE = backend.available
const SESSION_STORAGE_KEY = 'clear.auth.session'
const SYNTHETIC_TOKEN = 'synthetic-v4-task-017-sections'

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
 * Review's included sections, in document order — one unit per section, a
 * guide by its `data-preparation-guide` and a block section by its
 * `data-review-section`: its title as the screen states it, `guide` or the
 * number of movement groups, and its movement names in order — and whether
 * every one of them precedes Regenerate.
 */
async function reviewReading(page: Page) {
  await routeEntrySettled(page)
  return page.locator('main').evaluate((main) => {
    const text = (node: Element | null) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
    const nameOf = (identity: Element) => {
      const name = identity.querySelector('.clr-movement-identity__name > span:first-child')?.cloneNode(true) as Element | undefined
      name?.querySelector('.clr-movement-identity__ordinal')?.remove()
      return text(name ?? null).replace(/^([A-Z]\d+|\d+)\.?\s+/, '')
    }
    const units = [...main.querySelectorAll('[data-preparation-guide], [data-review-section]')]
    const regenerate = [...main.querySelectorAll('button')].find((button) => text(button) === 'Regenerate') ?? null
    return {
      units: units.map((unit) => {
        const guide = unit.getAttribute('data-preparation-guide')
        if (guide !== null) {
          return { title: guide, groups: 'guide' as const, names: [...unit.querySelectorAll('.clr-v4-guide-list li')].map(text) }
        }
        const headers = [...unit.querySelectorAll('.clr-movement-group-header__title')].map(text)
        return {
          title: headers[0] ?? '',
          groups: headers.length,
          names: [...unit.querySelectorAll('.clr-movement-identity')].map(nameOf),
          sameTitle: headers.every((header) => header === headers[0]),
        }
      }),
      // Every included section is read before the way out of the composition.
      allBeforeRegenerate: regenerate !== null &&
        units.every((unit) => (unit.compareDocumentPosition(regenerate) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0),
      afterRegenerate: regenerate === null ? -1 : units.filter((unit) =>
        (regenerate.compareDocumentPosition(unit) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).length,
    }
  })
}

/** The navigator: the bar's name and value, the visible position, and each jump chip's name. */
async function navigatorReading(page: Page) {
  const navigation = page.getByRole('navigation', { name: 'Workout sections' })
  const bar = navigation.getByRole('progressbar')
  const [label, now, max] = await Promise.all([
    bar.getAttribute('aria-label'), bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax'),
  ])
  const position = ((await page.locator('[data-section-position]').textContent()) ?? '').replace(/\s+/g, ' ').trim()
  const chips = await page.locator('[data-section-navigation] ol[aria-label="Sections"] button')
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label') ?? ''))
  return { bar: `${label} · ${now}/${max}`, position, chips }
}

const chipsFor = (labels: readonly string[], complete: readonly string[] = []) =>
  labels.map((label) => `${label}, ${complete.includes(label) ? 'complete' : 'not started'}`)

/** What the open section draws: a guide's names, or each group's title and its movements. */
async function openSection(page: Page) {
  return page.locator('main').evaluate((main) => {
    const text = (node: Element | null) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
    const guide = main.querySelector('[data-preparation-guide]')
    if (guide !== null) return [`${guide.getAttribute('data-preparation-guide')}: ${[...guide.querySelectorAll('.clr-v4-guide-list li')].map(text).join(', ')}`]
    return [...main.querySelectorAll('.clr-movement-group-header__title')].map(text)
      .concat([...main.querySelectorAll('.clr-movement-identity__name > span:first-child')].map((span) => {
        // The movement's name alone: not its position in the group (`A1`, `01`).
        const clone = span.cloneNode(true) as Element
        clone.querySelector('.clr-movement-identity__ordinal')?.remove()
        return text(clone).replace(/^([A-Z]\d+|\d+)\.?\s+/, '')
      }))
  })
}

const timer = (page: Page) => page.getByRole('region', { name: 'Warm-up timer' })
const digits = async (page: Page) =>
  ((await timer(page).getByRole('timer').locator('[aria-hidden="true"]').first().textContent()) ?? '').trim()

async function attachScreen(page: Page, name: string) {
  await routeEntrySettled(page)
  await test.info().attach(`${name}.png`, { body: await page.screenshot({ caret: 'hide', fullPage: true }), contentType: 'image/png' })
}

async function jumpTo(page: Page, label: RegExp) {
  await page.getByRole('button', { name: 'All sections' }).tap()
  await page.getByRole('button', { name: label }).tap()
}

/** A write the page made: a POST/PATCH/DELETE to the database or a function, read RPCs excluded. */
interface Write { readonly path: string; readonly body: unknown }
const READS = /\/rpc\/(resume_session|session_snapshot|session_as_\w+|streak_sessions|anchor_evidence|conditioning_history|constraints_in_force|generation_\w+)$/

function recordWrites(page: Page) {
  const writes: Write[] = []
  const record = (request: Request) => {
    const { pathname } = new URL(request.url())
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method()) || READS.test(pathname)) return
    if (!/\/(rest|functions)\/v1\//.test(pathname)) return
    let body: unknown
    try {
      body = request.postDataJSON()
    } catch {
      body = request.postData()
    }
    writes.push({ path: `${request.method()} ${pathname.replace(/^.*\/(rest|functions)\/v1/, '')}`, body })
  }
  page.on('request', record)
  return {
    writes,
    /** The writes since the last call. */
    take() {
      return writes.splice(0, writes.length)
    },
    stop: () => page.off('request', record),
  }
}

/** A `block_results` insert that states nothing measured: the section's explicit completion, no actuals. */
function expectBareCompletions(writes: readonly Write[], count: number) {
  expect(writes.map((write) => write.path)).toEqual(Array.from({ length: count }, () => 'POST /block_results'))
  for (const write of writes) {
    for (const row of Array.isArray(write.body) ? write.body : [write.body]) {
      const { block_id: blockId, ...rest } = row as Record<string, unknown>
      expect(typeof blockId).toBe('string')
      expect(Object.values(rest).every((value) => value === null), JSON.stringify(row)).toBe(true)
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────

test.describe('V4 TASK-017 JOURNEY-010 variable included sections navigate and count truthfully', () => {
  let athlete: Athlete | null = null
  let client: ReturnType<typeof backend.client> | null = null
  let email = ''

  test.beforeEach(async ({ page }, testInfo) => {
    athlete = null
    if (!LIVE) return
    // One athlete per case: each journey starts from a first workout.
    const caseId = testInfo.testId.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 16)
    email = `clear-e2e-${namespaceId()}-${testInfo.project.name}-v4-sections-${caseId}@example.com`
    client = backend.client()
    const prior = await client.findUserByEmail(email)
    if (prior) await client.deleteUser(prior.id)
    const created = await client.ensureConfirmedUser(email)
    const session = await client.mintSession(email)
    const setup = await client.rpcAs('complete_setup', {
      p_location_name: `V4 sections gym ${namespaceId()}`,
      p_location_tier: 'home',
      p_equipment: [...EQUIPMENT_BY_TIER.home],
      p_goal_preset: V4_SETUP_DEFAULTS.goal_preset,
      p_sections: [...V4_SETUP_DEFAULTS.enabled_sections],
      p_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
    }, session.accessToken)
    expect(setup.ok, `setting up the sections athlete (status ${setup.status})`).toBe(true)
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
    expect(await client.findUserByEmail(email), 'the sections athlete outlived the run').toBeNull()
  })

  /** The app with the case's replies, in whichever mode this run is, and the reads a check needs. */
  async function setUp(page: Page, entry: SectionCase) {
    const owner = athlete?.id ?? LANE_USER_ID
    const place = athlete?.place ?? LANE_LOCATION_ID
    const app = await installOfflineApp(page, {
      lane: GUIDE_LANE, replies: entry.replies.map(completion), owner, place, token: SYNTHETIC_TOKEN, live: LIVE,
    })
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
    return { app, rpc, latestSessionId }
  }

  /** A first workout: the Full body Anchor, the case's time, Generate → Review. */
  async function generate(page: Page, visit: (path: string) => Promise<void>, minutes: number) {
    await visit('/generate')
    const main = page.locator('main')
    await main.getByRole('group', { name: 'Anchor' }).getByRole('button', { name: /^Full body/ }).tap()
    await main.getByLabel('Time available', { exact: true }).fill(String(minutes))
    await page.getByRole('button', { name: 'Generate workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/review', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(SECTIONS_TITLE)
  }

  /** Review lists exactly the case's sections, every one before Regenerate. */
  async function expectReview(page: Page, entry: SectionCase) {
    const review = await reviewReading(page)
    expect(review.units.map((unit) => unit.title)).toEqual(entry.labels)
    expect(review.units.map((unit) => unit.groups)).toEqual(entry.blocks.map((count) => count === 0 ? 'guide' : count))
    // Each section's groups carry its own name: extra groupings stay in it.
    expect(review.units.every((unit) => !('sameTitle' in unit) || unit.sameTitle)).toBe(true)
    expect(review.allBeforeRegenerate, 'every included section, Cooldown included, precedes Regenerate').toBe(true)
    expect(review.afterRegenerate).toBe(0)
    expect(review.units.at(-1)?.title).toBe('Cooldown')
    // Rows are the shared movement identity, inside cards.
    const rows = page.locator('main [data-review-section] .clr-card .clr-movement-identity')
    expect(await rows.count()).toBe(review.units.reduce((total, unit) => total + (unit.groups === 'guide' ? 0 : unit.names.length), 0))
    return review
  }

  /** Start workout: /workout opens at Section 1 of N with every section listed, none complete. */
  async function start(page: Page, entry: SectionCase) {
    await page.getByRole('button', { name: 'Start workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/workout', { timeout: 30_000 })
    const total = entry.labels.length
    await expect.poll(() => navigatorReading(page), { timeout: 30_000 }).toEqual({
      bar: `Section 1 of ${total} · 0/${total}`, position: `1 / ${total}`, chips: chipsFor(entry.labels),
    })
    await expect(page.getByRole('button', { name: 'Previous', exact: true })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Next section', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Finish workout', exact: true })).toHaveCount(0)
  }

  /** The saved session holds the accepted sections, in order, each with content. */
  async function expectSaved(rpc: (name: string, args: Record<string, unknown>) => Promise<unknown>, sessionId: string, entry: SectionCase) {
    const stored = await rpc('session_snapshot', { p_session_id: sessionId }) as SessionSnapshot
    expect(stored.sections.map((section) => section.section.section_type)).toEqual(entry.types)
    expect(stored.sections.map((section) => section.blocks.length)).toEqual(entry.blocks)
    for (const section of stored.sections) {
      if (section.blocks.length === 0) expect(section.section.preparation_guide, section.section.section_type).not.toBeNull()
    }
    return stored
  }

  /** After Finish: the session completed, every block saved with nothing measured, no set logged. */
  async function expectFinished(rpc: (name: string, args: Record<string, unknown>) => Promise<unknown>, sessionId: string, entry: SectionCase) {
    const performed = await rpc('session_as_performed', { p_session_id: sessionId }) as {
      state: string
      sections: { section: { section_type: string }; blocks: { block_result: Record<string, unknown> | null; exercises: { set_logs: unknown[] }[] }[] }[]
    }
    expect(performed.state).toBe('completed')
    expect(performed.sections.map((section) => section.section.section_type)).toEqual(entry.types)
    const results = performed.sections.flatMap((section) => section.blocks.map((block) => block.block_result))
    expect(results.every((result) => result !== null)).toBe(true)
    for (const result of results) {
      const { elapsed_seconds, completed_under_cap, rounds_completed, partial_round_reps, minutes_completed, highest_rung, perceived_effort } = result!
      expect([elapsed_seconds, completed_under_cap, rounds_completed, partial_round_reps, minutes_completed, highest_rung, perceived_effort])
        .toEqual([null, null, null, null, null, null, null])
    }
    expect(performed.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises.flatMap((exercise) => exercise.set_logs))))
      .toEqual([])
  }

  test('ENTRY-016 normal phone-390: Review lists the five sections; Start, the guide timer to its target, Next, a jump and Previous, reload, Finish to /summary — count, position and progress truthful throughout', async ({ page, visit, checkA11y }) => {
    test.setTimeout(240_000)
    const entry = SECTION_CASES.normal
    await page.setViewportSize({ width: 390, height: 844 })
    await page.clock.install()
    const { app, rpc, latestSessionId } = await setUp(page, entry)

    await generate(page, visit, entry.minutes)
    expect(app.generations[0].accept).toBe(GENERATION_V4_ACCEPT)
    const review = await expectReview(page, entry)
    expect(review.units.map((unit) => unit.names)).toEqual([
      ['cat cow', 'leg swings', 'rdl rehearsal'], ['rdl'], ['three point row', 'db incline press'],
      ['farmers carry', 'mountain climbers', 'jump rope'], ['pigeon stretch', 'childs pose'],
    ])
    await expect(page.locator('main')).not.toContainText(/\bCore\b/)
    await attachScreen(page, 'review-normal-phone-390')
    await checkA11y()

    await start(page, entry)
    const sessionId = await latestSessionId()
    await expectSaved(rpc, sessionId, entry)
    const writes = recordWrites(page)

    // AC-V4-017-03: the guide timer run to its target completes nothing.
    await timer(page).getByRole('button', { name: 'Start', exact: true }).tap()
    await page.clock.fastForward(200_000)
    await expect.poll(() => digits(page)).toBe('00:00')
    await expect(timer(page).getByRole('button', { name: 'Time reached' })).toBeDisabled()
    expect(await navigatorReading(page)).toEqual({ bar: 'Section 1 of 5 · 0/5', position: '1 / 5', chips: chipsFor(entry.labels) })
    expect(writes.take(), 'the guide timer wrote nothing').toEqual([])

    // Next from the guide: passed, nothing written.
    await page.getByRole('button', { name: 'Next section', exact: true }).tap()
    await expect.poll(() => navigatorReading(page)).toEqual({
      bar: 'Section 2 of 5 · 1/5', position: '2 / 5', chips: chipsFor(entry.labels, ['Warm-up']),
    })
    expect(await openSection(page)).toEqual(['Primary lift', 'rdl'])
    expect(writes.take()).toEqual([])
    await expect(page.getByRole('button', { name: 'Previous', exact: true })).toBeEnabled()

    // Next from the Primary lift: the section's explicit save, nothing measured.
    await page.getByRole('button', { name: 'Next section', exact: true }).tap()
    await expect.poll(() => navigatorReading(page)).toEqual({
      bar: 'Section 3 of 5 · 2/5', position: '3 / 5', chips: chipsFor(entry.labels, ['Warm-up', 'Primary lift']),
    })
    expectBareCompletions(writes.take(), 1)

    // A jump to the last section offers Finish; Previous comes back. Neither
    // completes the Accessory section passed over, and neither writes.
    await jumpTo(page, /^Cooldown, /)
    await expect.poll(() => navigatorReading(page)).toEqual({
      bar: 'Section 5 of 5 · 2/5', position: '5 / 5', chips: chipsFor(entry.labels, ['Warm-up', 'Primary lift']),
    })
    await expect(page.getByRole('button', { name: 'Finish workout', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Next section', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Previous', exact: true }).tap()
    const beforeReload = { bar: 'Section 4 of 5 · 2/5', position: '4 / 5', chips: chipsFor(entry.labels, ['Warm-up', 'Primary lift']) }
    await expect.poll(() => navigatorReading(page)).toEqual(beforeReload)
    const conditioning = await openSection(page)
    expect(conditioning).toEqual(['Conditioning', 'farmers carry', 'mountain climbers', 'jump rope'])
    expect(writes.take()).toEqual([])

    // Reachable navigation that honours reduced motion: nothing animates on a
    // move under the setting, while the same elements do animate without it.
    const navigation = page.getByRole('navigation', { name: 'Workout sections' })
    await expect(navigation).toBeInViewport()
    await expect(page.getByRole('button', { name: 'Next section', exact: true })).toBeInViewport()
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
    const motion = () => page.evaluate(() => {
      const seconds = (value: string) => Math.max(...value.split(',').map((part) => (part.trim().endsWith('ms') ? parseFloat(part) / 1000 : parseFloat(part)) || 0))
      const elements = [...document.querySelectorAll('nav[aria-label="Workout sections"], nav[aria-label="Workout sections"] *, [data-section-navigation], [data-section-navigation] *, main .clr-card, main .clr-card *')]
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
    await attachScreen(page, 'workout-conditioning-4-of-5-phone-390')
    await checkA11y()

    // Recovery: reload restores the accepted order, the position and the progress.
    await page.reload()
    await expect(navigation).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => navigatorReading(page), { timeout: 30_000 }).toEqual(beforeReload)
    expect(await openSection(page)).toEqual(conditioning)
    await expectSaved(rpc, sessionId, entry)
    expect(writes.take(), 'a reload writes nothing').toEqual([])

    // Through the rest, then Finish through the existing completion path.
    await page.getByRole('button', { name: 'Previous', exact: true }).tap()
    await expect.poll(() => navigatorReading(page)).toEqual({
      bar: 'Section 3 of 5 · 2/5', position: '3 / 5', chips: chipsFor(entry.labels, ['Warm-up', 'Primary lift']),
    })
    expect(await openSection(page)).toEqual(['Accessory', 'three point row', 'db incline press'])
    await page.getByRole('button', { name: 'Next section', exact: true }).tap()
    await expect.poll(() => navigatorReading(page)).toEqual({
      bar: 'Section 4 of 5 · 3/5', position: '4 / 5', chips: chipsFor(entry.labels, ['Warm-up', 'Primary lift', 'Accessory']),
    })
    await page.getByRole('button', { name: 'Next section', exact: true }).tap()
    await expect.poll(() => navigatorReading(page)).toEqual({
      bar: 'Section 5 of 5 · 4/5', position: '5 / 5', chips: chipsFor(entry.labels, ['Warm-up', 'Primary lift', 'Accessory', 'Conditioning']),
    })
    expect(await openSection(page)).toEqual(['Cooldown: pigeon stretch, childs pose'])
    expectBareCompletions(writes.take(), 2)
    await page.getByRole('button', { name: 'Finish workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/summary', { timeout: 30_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Nice work')
    const finished = writes.take().map((write) => write.path)
    // The existing completion path: since TASK-012, `complete_session_with_context`
    // (which wraps `complete_session`), or `complete_session` on a database without it.
    expect(finished.filter((path) => /^POST \/rpc\/complete_session(_with_context)?$/.test(path))).toHaveLength(1)
    expect(finished.filter((path) => /block_results|exercise_set_logs/.test(path))).toEqual([])
    writes.stop()
    await expectFinished(rpc, sessionId, entry)
    await attachScreen(page, 'summary-normal-phone-390')

    expect(app.unexpected, 'Every request has an explicit disposition').toEqual([])
    expect(app.guard.blockedGenerations(), 'No generation reached the model route').toBe(0)
    expect(app.lane.providerOverruns()).toBe(0)
  })

  test('ENTRY-016 shorter phone-320: four sections with no Conditioning; Next to Finish, reload on the last, /summary', async ({ page, visit, checkA11y }) => {
    test.setTimeout(180_000)
    const entry = SECTION_CASES.short
    await page.setViewportSize({ width: 320, height: 568 })
    const { app, rpc, latestSessionId } = await setUp(page, entry)

    await generate(page, visit, entry.minutes)
    await expectReview(page, entry)
    await expect(page.locator('main')).not.toContainText(/\b(Conditioning|Core)\b/)
    await attachScreen(page, 'review-short-phone-320')
    await checkA11y()

    await start(page, entry)
    const sessionId = await latestSessionId()
    await expectSaved(rpc, sessionId, entry)
    const writes = recordWrites(page)
    // Reachable at the smallest phone.
    await expect(page.getByRole('navigation', { name: 'Workout sections' })).toBeInViewport()
    await expect(page.getByRole('button', { name: 'Next section', exact: true })).toBeInViewport()

    const done: string[] = []
    for (let step = 1; step < entry.labels.length; step += 1) {
      done.push(entry.labels[step - 1])
      await page.getByRole('button', { name: 'Next section', exact: true }).tap()
      await expect.poll(() => navigatorReading(page)).toEqual({
        bar: `Section ${step + 1} of 4 · ${step}/4`, position: `${step + 1} / 4`, chips: chipsFor(entry.labels, done),
      })
    }
    await expect(page.getByRole('button', { name: 'Finish workout', exact: true })).toBeInViewport()
    await expect(page.getByRole('button', { name: 'Next section', exact: true })).toHaveCount(0)
    expectBareCompletions(writes.take(), 2)
    await attachScreen(page, 'workout-cooldown-4-of-4-phone-320')
    await checkA11y()

    await page.reload()
    await expect.poll(() => navigatorReading(page), { timeout: 30_000 }).toEqual({
      bar: 'Section 4 of 4 · 3/4', position: '4 / 4', chips: chipsFor(entry.labels, done),
    })
    expect(await openSection(page)).toEqual(['Cooldown: pigeon stretch, childs pose'])

    await page.getByRole('button', { name: 'Finish workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/summary', { timeout: 30_000 })
    expect(writes.take().map((write) => write.path).filter((path) => /block_results|exercise_set_logs/.test(path))).toEqual([])
    writes.stop()
    await expectFinished(rpc, sessionId, entry)

    expect(app.unexpected, 'Every request has an explicit disposition').toEqual([])
    expect(app.lane.providerOverruns()).toBe(0)
  })

  test('ENTRY-016 standalone core phone-390: an accessory forced into core is corrected; six sections with both accessory groupings in the one Accessory section; reload; /summary (AC-V4-017-04)', async ({ page, visit, checkA11y }) => {
    test.setTimeout(240_000)
    const entry = SECTION_CASES.core
    await page.setViewportSize({ width: 390, height: 844 })
    const { app, rpc, latestSessionId } = await setUp(page, entry)

    await generate(page, visit, entry.minutes)
    // The existing candidate check refused the core section's accessory, once.
    const calls = app.lane.providerCalls()
    expect(calls).toHaveLength(2)
    expect(calls[1].user).toContain(`'${FORCED_ACCESSORY}' is not in the core candidate set`)

    const review = await expectReview(page, entry)
    const byTitle = new Map(review.units.map((unit) => [unit.title, unit]))
    expect(byTitle.get('Accessory')?.names).toEqual(['three point row', 'db incline press', 'goblet reverse lunges', 'arnold press'])
    expect(byTitle.get('Core')?.names).toEqual(['dead bugs'])
    await expect(page.locator('main')).not.toContainText(/lateral raises/i)
    await attachScreen(page, 'review-core-phone-390')
    await checkA11y()

    await start(page, entry)
    const sessionId = await latestSessionId()
    const stored = await expectSaved(rpc, sessionId, entry)
    const accessory = stored.sections.find((section) => section.section.section_type === 'accessory')!
    expect(accessory.blocks.map((block) => block.exercises.map((exercise) => exercise.exercise.exercise_id)))
      .toEqual([['three-point-row', 'db-incline-press'], ['goblet-reverse-lunges', 'arnold-press']])
    const writes = recordWrites(page)

    // Past the Warm-up guide, then a reload before anything else has started:
    // the same position and progress — the guide still reads passed, though no
    // row says so (a guide has none), and nothing was written for it.
    await page.getByRole('button', { name: 'Next section', exact: true }).tap()
    const pastGuide = { bar: 'Section 2 of 6 · 1/6', position: '2 / 6', chips: chipsFor(entry.labels, ['Warm-up']) }
    await expect.poll(() => navigatorReading(page)).toEqual(pastGuide)
    await page.reload()
    await expect.poll(() => navigatorReading(page), { timeout: 30_000 }).toEqual(pastGuide)
    expect(await openSection(page)).toEqual(['Primary lift', 'rdl'])
    expect(writes.take()).toEqual([])

    // Primary lift → Accessory: both groupings, one section.
    await page.getByRole('button', { name: 'Next section', exact: true }).tap()
    const atAccessory = { bar: 'Section 3 of 6 · 2/6', position: '3 / 6', chips: chipsFor(entry.labels, ['Warm-up', 'Primary lift']) }
    await expect.poll(() => navigatorReading(page)).toEqual(atAccessory)
    const groupings = await openSection(page)
    expect(groupings).toEqual(['Accessory', 'Accessory', 'three point row', 'db incline press', 'goblet reverse lunges', 'arnold press'])
    expectBareCompletions(writes.take(), 1)
    await attachScreen(page, 'workout-accessory-groupings-phone-390')
    await checkA11y()

    await page.reload()
    await expect.poll(() => navigatorReading(page), { timeout: 30_000 }).toEqual(atAccessory)
    expect(await openSection(page)).toEqual(groupings)

    const done = ['Warm-up', 'Primary lift']
    for (let step = 3; step < 6; step += 1) {
      done.push(entry.labels[step - 1])
      await page.getByRole('button', { name: 'Next section', exact: true }).tap()
      await expect.poll(() => navigatorReading(page)).toEqual({
        bar: `Section ${step + 1} of 6 · ${step}/6`, position: `${step + 1} / 6`, chips: chipsFor(entry.labels, done),
      })
      if (entry.labels[step] === 'Core') expect(await openSection(page)).toEqual(['Core', 'dead bugs'])
    }
    // Accessory's two blocks, Conditioning's one and Core's one.
    expectBareCompletions(writes.take(), 4)
    await page.getByRole('button', { name: 'Finish workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/summary', { timeout: 30_000 })
    writes.stop()
    await expectFinished(rpc, sessionId, entry)

    expect(app.unexpected, 'Every request has an explicit disposition').toEqual([])
    expect(app.lane.providerOverruns()).toBe(0)
  })

  test('ENTRY-016 more accessories phone-320: the second grouping stays inside the one Accessory section on Review and /workout — five sections, not six', async ({ page, visit, checkA11y }) => {
    test.setTimeout(150_000)
    const entry = SECTION_CASES.accessories
    await page.setViewportSize({ width: 320, height: 568 })
    const { app } = await setUp(page, entry)

    await generate(page, visit, entry.minutes)
    const review = await expectReview(page, entry)
    expect(review.units.filter((unit) => unit.title === 'Accessory')).toHaveLength(1)
    expect(review.units[2].names).toEqual(['three point row', 'db incline press', 'goblet reverse lunges', 'arnold press'])
    await attachScreen(page, 'review-more-accessories-phone-320')
    await checkA11y()

    await start(page, entry)
    await jumpTo(page, /^Accessory, /)
    await expect.poll(() => navigatorReading(page)).toEqual({
      bar: 'Section 3 of 5 · 0/5', position: '3 / 5', chips: chipsFor(entry.labels),
    })
    expect(await openSection(page)).toEqual(['Accessory', 'Accessory', 'three point row', 'db incline press', 'goblet reverse lunges', 'arnold press'])
    await expect(page.getByRole('navigation', { name: 'Workout sections' })).toBeInViewport()
    await checkA11y()

    expect(app.unexpected, 'Every request has an explicit disposition').toEqual([])
    expect(app.lane.providerOverruns()).toBe(0)
  })
})
