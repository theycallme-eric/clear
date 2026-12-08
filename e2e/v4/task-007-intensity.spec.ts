/**
 * Workout V4 TASK-007 (#771) — REQ-007 on the actual `/generate` → `/review`
 * routes. JOURNEY-006, completion owner:
 *
 *   ENTRY-010  a returning athlete with identical place, time and focus
 *              generates once at Intensity 3 and once at Intensity 9;
 *   outcome    both Reviews show identical lifting sets, reps, load guidance
 *              and rest; only conditioning demand differs, within the same
 *              session budget;
 *   recovery   when conditioning is omitted, Intensity leaves lifting
 *              unchanged, the saved session records no applied conditioning
 *              effect, and the workout carries no Intensity label.
 *
 *   AC-V4-007-01  the two Reviews' anchor and accessory rows — sets × reps,
 *                 load guidance (the suggested weight from the athlete's
 *                 prepared records since V4 TASK-014, "2 RIR") and rest — are
 *                 identical; the Conditioning groups differ; Duration is the
 *                 same 45 minutes.
 *   AC-V4-007-03  (recovery path) the omitted-conditioning Review has no
 *                 Intensity reading and the same lifting; Start saves the
 *                 session with its conditioning-only meaning and no
 *                 conditioning section; once finished, that workout carries no
 *                 Intensity on /history, Home's recent list or its favorites
 *                 line, while a V4 session with conditioning and legacy
 *                 sessions keep theirs.
 *   AC-V4-007-04  what composition received differs only in the slider value
 *                 and its versioned conditioning directive.
 *
 * Synthetic and contained. Generation is answered by the offline generation test
 * double — the shipped `generate-workout` pipeline mounted by
 * `src/test/generation-reliability/composition-lane.ts`, given the browser's
 * own Accept, playing recorded model replies over the committed seed — so no
 * model is called and nothing is metered. Start's `persist_session` and
 * `start_session` are answered by the transcribed session functions
 * (`src/test/session-double.ts`); every other read is answered here and nothing
 * is forwarded. This is UI and contract proof, not hosted persistence.
 */
import { spawn } from 'node:child_process'
import { createServer, type AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import type { Page, Route } from '@playwright/test'

import { readE2eEnv } from '../../scripts/e2e/env.mjs'
import { intensityEffectOf } from '../../src/state/conditioning-intensity'
import { favoriteDraft } from '../../src/state/favorites'
import {
  GENERATION_SINGLE_ATTEMPT_ACCEPT,
  GENERATION_V4_ACCEPT,
  generationRequestSchema,
  sessionReconstructionSchema,
  type GenerationRequest,
  type SavedWorkoutRow,
  type WorkoutSessionRow,
} from '../../src/state/schemas'
import { makeSessionRow } from '../../src/test/factories'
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
  INTENSITY_LANE,
  INTENSITY_TITLE,
  higherDemandWorkout,
  intensityAnchors,
  intensityContexts,
  intensityEvidence,
  lowerDemandWorkout,
  omittedConditioningWorkout,
} from '../../src/test/v4-intensity-fixtures'
import { installDeterministicCapture } from '../design-0143/fixtures'
import { expect, test as scanned } from '../fixtures'
import { routeEntrySettled } from '../support/route-entry'

const OWNER = LANE_USER_ID
const PLACE = LANE_LOCATION_ID
const TOKEN = 'synthetic-v4-task-007-session'
const STORE = 'https://synthetic-v4-task-007.store.invalid'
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
    if (code !== null) throw new Error(`Synthetic TASK-007 server exited (${code}) before ${origin} was ready`)
    try {
      if ((await fetch(origin)).ok && (await fetch(own)).ok) return
    } catch {
      // Not listening yet.
    }
    await new Promise((settle) => setTimeout(settle, 250))
  }
  throw new Error(`Synthetic TASK-007 origin ${origin} did not start`)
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
          VITE_SUPABASE_URL: 'https://synthetic-v4-task-007.supabase.invalid',
          VITE_SUPABASE_ANON_KEY: 'synthetic-v4-task-007-public-placeholder',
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

// ─────────────────────────────────────────────────────────────────────────────
// A returning athlete: full body is the stalest focus, at a Home gym
// ─────────────────────────────────────────────────────────────────────────────

function daysAgo(days: number) {
  const now = new Date()
  now.setUTCDate(now.getUTCDate() - days)
  return now.toISOString().slice(0, 10)
}

/** Completed sessions whose stored intensities vary widely; none of them is read for today's. */
function completed(index: number, daysBack: number, focus: WorkoutSessionRow['session_focus'], intensity: number): WorkoutSessionRow {
  const date = daysAgo(daysBack)
  return makeSessionRow({
    id: `00000000-0000-4000-8000-00000000070${index}`,
    user_id: OWNER, location_id: PLACE, date,
    created_at: `${date}T09:00:00.000Z`, updated_at: `${date}T09:46:00.000Z`,
    started_at: `${date}T09:00:00.000Z`, completed_at: `${date}T09:46:00.000Z`,
    title: 'Synthetic completed session', session_focus: focus,
    goal_preset: 'balanced', requested_duration_mins: 45, actual_duration_mins: 46,
    requested_intensity: intensity, effective_intensity: intensity,
  })
}
const RETURNING = [
  completed(1, 1, 'upper_body', 10),
  completed(2, 2, 'lower_body', 9),
  completed(3, 3, 'power', 10),
  completed(4, 16, 'full_body', 8),
]

const READ_RPCS = new Set([
  'streak_sessions', 'constraints_in_force', 'conditioning_history', 'resume_session',
  'generation_refusal_diagnostics', 'generation_candidate_sets_for_goal', 'generation_candidate_sets',
  'generation_equipment', 'generation_candidates',
])
const SESSION_RPCS = new Set(['persist_session', 'start_session', 'session_snapshot', 'session_as_performed'])

async function syntheticApp(page: Page, replies: readonly ProviderReply[]) {
  const lane = createCompositionLane(INTENSITY_LANE, replies)
  const store = createSessionDouble({
    url: STORE, anonKey: 'anon', users: { [TOKEN]: OWNER },
    exerciseIds: seededCatalog().map((exercise) => exercise.id),
  })
  const names = new Map(seededCatalog().map((exercise) => [exercise.id, exercise.name]))
  const unexpected: string[] = []
  // Rows the history read serves beside the athlete's legacy history and what
  // Start saved, each with the section types PostgREST would embed for it.
  const extraHistory: { row: WorkoutSessionRow; sectionTypes: readonly string[] }[] = []
  const favorites: SavedWorkoutRow[] = []
  const historySelects: string[] = []
  const generations: { readonly body: GenerationRequest; readonly accept: string }[] = []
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
        // The offline generation test double, given the browser's own Accept:
        // the client names the 4.3.0 reader, so the shipped pipeline records
        // what the request meant.
        const body = generationRequestSchema.parse(request.postDataJSON())
        const accept = request.headers().accept ?? ''
        generations.push({ body, accept })
        const answer = await lane.generate(body, accept === GENERATION_SINGLE_ATTEMPT_ACCEPT ? 1 : undefined, accept)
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
      if (name === 'profiles') return reply([onboardedProfile({ id: OWNER, weight_unit: 'lb' })])
      if (name === 'locations') {
        return reply([fixtureLocation({ id: PLACE, user_id: OWNER, tier: 'home', name: 'Home gym', is_default: true })])
      }
      if (name === 'workout_sessions') {
        // HIST-01's read: the legacy history, what Start saved, and any extra
        // row; `workout_sections(section_type)` embedded when the select names
        // it, as PostgREST does through the session's foreign key.
        const select = url.searchParams.get('select') ?? '*'
        historySelects.push(select)
        const saved = store.store()
        const rows = [
          ...RETURNING.map((row) => ({ row, sectionTypes: ['warmup', 'primary_lift', 'cooldown'] })),
          ...saved.sessions.map((row) => ({
            row,
            sectionTypes: saved.sections.filter((section) => section.session_id === row.id).map((section) => section.section_type),
          })),
          ...extraHistory,
        ]
        const embeds = select.includes('workout_sections(section_type)')
        return reply(rows
          .sort((left, right) => right.row.date.localeCompare(left.row.date) || right.row.created_at.localeCompare(left.row.created_at))
          .map(({ row, sectionTypes }) => (embeds
            ? { ...row, workout_sections: sectionTypes.map((type) => ({ section_type: type })) }
            : row)))
      }
      if (name === 'saved_workouts') return reply(favorites)
      if (name === 'load_anchors') return reply(intensityAnchors())
      // V4 TASK-014: Review's suggested targets are the athlete's stored
      // prepared records — the anchor and the first accessory have one; the
      // second accessory has none and keeps its composed `2 RIR`.
      if (name === 'training_contexts') return reply(SUGGESTED_LIFTS)
      if (name === 'exercise_definitions') {
        const id = url.searchParams.get('id')?.replace(/^eq\./, '') ?? ''
        return reply(names.has(id)
          ? [{ id, name: names.get(id), coaching_cues: [], regression: null, progression: null }]
          : [])
      }
      // Every other read is an empty answer: no favorites, rest days or marks.
      return reply([])
    }
    if (request.method() === 'POST' && url.pathname.includes('/rpc/')) {
      if (name === 'anchor_evidence') return reply(intensityEvidence())
      if (name === 'resume_session') return reply(null)
      if (name === 'streak_sessions') {
        return reply(RETURNING.map((row) => ({
          session_id: row.id, completed_at: row.completed_at, counts_for_streak: row.counts_for_streak,
        })))
      }
      if (READ_RPCS.has(name)) return reply([])
      if (SESSION_RPCS.has(name)) {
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
    return reply({ code: 'PGRST000', message: 'Unexpected synthetic V4 TASK-007 request.' }, 503)
  }
  await page.route('**/rest/v1/**', handler)
  await page.route('**/auth/v1/**', handler)
  await page.route('**/functions/v1/**', handler)
  await page.addInitScript(({ owner, token }) => {
    localStorage.setItem('clear.auth.session', JSON.stringify({
      accessToken: token, refreshToken: 'synthetic-v4-task-007-refresh',
      expiresAt: Date.now() + 60 * 60 * 1000,
      user: { id: owner, email: 'synthetic-v4-task-007@example.invalid' },
    }))
  }, { owner: OWNER, token: TOKEN })

  return { lane, store, generations, sessionCalls, unexpected, guard, extraHistory, favorites, historySelects }
}

// ─────────────────────────────────────────────────────────────────────────────
// Readers
// ─────────────────────────────────────────────────────────────────────────────

/** The lifts with a prepared record (V4 TASK-014), and what their rows then state. */
const SUGGESTED_LIFTS = intensityContexts(['rdl', 'three-point-row'])

const GENERATE = 'Generate workout'
const LIFTING_TITLES = /^(Anchor|Primary lift|Accessories|Accessory)$/

async function attachScreen(page: Page, name: string) {
  await routeEntrySettled(page)
  await test.info().attach(`${name}.png`, { body: await page.screenshot({ caret: 'hide', fullPage: true }), contentType: 'image/png' })
}

/** Generate from the recommended Full body at a Home gym, 45 minutes, at one Intensity. */
async function generateAt(page: Page, visit: (path: string) => Promise<void>, intensity: number) {
  await visit('/generate')
  const main = page.locator('main')
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Generate')
  // Returning: the recommended Focus is collapsed into its value; no Anchor chips.
  await expect(main.locator('.clr-v4-focus-value')).toHaveText('Full body')
  await expect(main.getByRole('group', { name: 'Anchor' })).toHaveCount(0)
  await main.getByLabel('Time available', { exact: true }).fill('45')
  await expect(main.getByLabel('Place')).toHaveValue(PLACE)
  const slider = main.getByRole('slider', { name: /^Intensity/ })
  await slider.focus()
  await page.keyboard.press('Home')
  for (let step = 1; step < intensity; step += 1) await page.keyboard.press('ArrowRight')
  await expect(slider).toHaveValue(String(intensity))
  await expect(page.getByRole('button', { name: GENERATE, exact: true })).toBeEnabled()
  await page.getByRole('button', { name: GENERATE, exact: true }).tap()
  await expect(page).toHaveURL((url) => url.pathname === '/review', { timeout: 30_000 })
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(INTENSITY_TITLE)
  await routeEntrySettled(page)
}

const facts = (page: Page) => page.locator('main dl[aria-label="Workout facts"]')

/** The Overview's readings as `term value` pairs, terms kept for assistive technology included. */
async function factReadings(page: Page) {
  return facts(page).locator('dt').evaluateAll((terms) =>
    terms.map((term) => `${term.textContent?.trim()} ${term.nextElementSibling?.textContent?.trim()}`))
}

/**
 * Every movement group on Review, by its header title, with each row's text and
 * the group's whole text. `textContent`, so a reading never depends on where an
 * entrance transition happens to be.
 */
async function groups(page: Page) {
  // Load suggestions arrive with the prepared-record read: one per lift with a
  // record (V4 TASK-014; the anchors no longer reach Review).
  await expect(page.locator('main').getByRole('button', { name: /^Suggested \d/ })).toHaveCount(SUGGESTED_LIFTS.length)
  await routeEntrySettled(page)
  return page.locator('main .clr-movement-group').evaluateAll((elements) => {
    const text = (node: Element | null) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
    return elements.map((element) => ({
      title: text(element.querySelector('.clr-movement-group-header__title')),
      rows: [...element.querySelectorAll('.clr-movement-identity')].map(text),
      text: text(element),
    }))
  })
}

const lifting = (all: Awaited<ReturnType<typeof groups>>) => all.filter((group) => LIFTING_TITLES.test(group.title))
const conditioning = (all: Awaited<ReturnType<typeof groups>>) => all.filter((group) => group.title === 'Conditioning')

/** The user message with the request id and the two intensity lines set aside. */
const withoutIntensity = (user: string) => user
  .replace(/^request_id: .*$/m, 'request_id: <id>')
  .replace(/^requested_intensity: \d+$/m, 'requested_intensity: <n>')
  .replace(/^conditioning_directive: .*$/m, 'conditioning_directive: <directive>')

test.describe('V4 TASK-007 Intensity changes conditioning demand only, /generate → /review', () => {
  test('JOURNEY-006 ENTRY-010 phone-390: Intensity 3 and 9 reach Reviews with identical lifting, different conditioning, one budget', async ({ page, visit, checkA11y }) => {
    test.setTimeout(150_000)
    await page.setViewportSize({ width: 390, height: 844 })
    const app = await syntheticApp(page, [completion(lowerDemandWorkout()), completion(higherDemandWorkout())])

    await generateAt(page, visit, 3)
    const lower = await groups(page)
    const lowerFacts = await factReadings(page)
    expect(lowerFacts).toContain('Intensity 3')
    await attachScreen(page, 'review-intensity-3-phone-390')
    await checkA11y()

    await generateAt(page, visit, 9)
    const higher = await groups(page)
    const higherFacts = await factReadings(page)
    expect(higherFacts).toContain('Intensity 9')
    await attachScreen(page, 'review-intensity-9-phone-390')
    await checkA11y()

    // The same request but for the slider, sent by the V4 client.
    expect(app.generations).toHaveLength(2)
    const [first, second] = app.generations
    expect(first.accept).toBe(GENERATION_V4_ACCEPT)
    expect(first.body).toMatchObject({ goal: 'balanced', focus: 'full_body', requested_duration_mins: 45, location_id: PLACE, requested_intensity: 3 })
    expect({ ...second.body, request_id: '', requested_intensity: 0 }).toEqual({ ...first.body, request_id: '', requested_intensity: 0 })
    expect(second.body.requested_intensity).toBe(9)
    // Composition was told the same thing but the slider value and its directive.
    const [toLower, toHigher] = app.lane.providerCalls()
    expect(toLower.user).toMatch(/^conditioning_directive: v1 intensity 3 lower demand$/m)
    expect(toHigher.user).toMatch(/^conditioning_directive: v1 intensity 9 higher demand$/m)
    expect(withoutIntensity(toHigher.user)).toBe(withoutIntensity(toLower.user))

    // Anchor and accessories: identical sets × reps, load guidance and rest.
    expect(lifting(lower).length).toBeGreaterThanOrEqual(2)
    expect(lifting(higher)).toEqual(lifting(lower))
    const anchorRows = lifting(lower)[0].rows
    expect(anchorRows.join(' ')).toMatch(/3 × 5 reps/)
    // The suggested weight is the anchor row's own target (V4 TASK-014), and its action says so.
    expect(lifting(lower)[0].rows.join(' ')).toMatch(/3 × 5 reps ?50 lb per hand/)
    expect(lifting(lower)[0].text).toMatch(/Suggested/)
    expect(lifting(lower).map((group) => group.text).join(' ')).toMatch(/2 RIR/)
    expect(lifting(lower).map((group) => group.text).join(' ')).toMatch(/Rest/)
    // Only conditioning demand differs: a swing in the circuit, a denser ladder.
    expect(conditioning(lower)).toHaveLength(2)
    expect(conditioning(higher)).toHaveLength(2)
    expect(conditioning(higher)).not.toEqual(conditioning(lower))
    expect(conditioning(higher)[0].text).toMatch(/swing/i)
    expect(conditioning(lower)[1].text).toContain('1-2-3-4-5 reps')
    expect(conditioning(higher)[1].text).toContain('3-4-5-6-7 reps')
    // The same session budget: the Overview's Duration and everything but Intensity.
    const without = (readings: string[]) => readings.filter((reading) => !reading.startsWith('Intensity'))
    expect(without(higherFacts)).toEqual(without(lowerFacts))
    expect(lowerFacts.find((reading) => reading.startsWith('Duration'))).toMatch(/45/)

    expect(app.unexpected, 'Every request has an explicit synthetic disposition').toEqual([])
    expect(app.guard.blockedGenerations(), 'No generation reached the model route').toBe(0)
    expect(app.lane.providerOverruns()).toBe(0)
  })

  test('JOURNEY-006 recovery phone-320: conditioning omitted at Intensity 9 leaves lifting unchanged, shows no Intensity, and is saved with no applied conditioning effect', async ({ page, visit, checkA11y }) => {
    test.setTimeout(150_000)
    await page.setViewportSize({ width: 320, height: 568 })
    const app = await syntheticApp(page, [completion(lowerDemandWorkout()), completion(omittedConditioningWorkout())])

    await generateAt(page, visit, 3)
    const reference = await groups(page)

    await generateAt(page, visit, 9)
    const omitted = await groups(page)
    // Conditioning was eligible and offered, and the composition omitted it.
    expect(app.lane.providerCalls()[1].user).toContain('CANDIDATES — conditioning')
    expect(conditioning(omitted)).toEqual([])
    // Intensity left the lifting unchanged.
    expect(lifting(omitted)).toEqual(lifting(reference))
    // No exertion label: the workout carries no Intensity reading.
    expect((await factReadings(page)).some((reading) => reading.startsWith('Intensity'))).toBe(false)
    await expect(facts(page)).not.toContainText('Intensity')
    await attachScreen(page, 'review-conditioning-omitted-phone-320')
    await checkA11y()

    // Start saves what was reviewed: the session records what the request
    // meant, and its composition holds no conditioning.
    await page.getByRole('button', { name: 'Start workout', exact: true }).click()
    await expect(page).toHaveURL((url) => url.pathname === '/workout', { timeout: 30_000 })
    expect(app.sessionCalls).toEqual(expect.arrayContaining(['persist_session', 'start_session']))
    const saved = app.store.store()
    expect(saved.sessions).toHaveLength(1)
    const session = saved.sessions[0]
    expect(session.requested_intensity).toBe(9)
    expect(session.request_meaning).toMatchObject({ version: 1, program: 'balanced', recovery: false, intensity_meaning: 'conditioning_demand' })
    const sectionTypes = saved.sections.map((section) => section.section_type)
    expect(sectionTypes).not.toContain('conditioning')
    expect(intensityEffectOf({ request_meaning: session.request_meaning, effective_intensity: session.effective_intensity, sectionTypes }))
      .toEqual({ kind: 'none', reason: 'no_conditioning' })
    await routeEntrySettled(page)
    await attachScreen(page, 'workout-after-omitted-phone-320')

    // The athlete finishes it. Beside it the history holds a V4 session whose
    // composition held conditioning (Intensity 7) and the legacy sessions.
    const call = async (fn: string, args: Record<string, unknown>) => (await app.store.fetch(`${STORE}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: 'anon', Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    })).json() as Promise<unknown>
    expect(await call('complete_session', { p_session_id: session.id, p_actual_duration_mins: 38 }))
      .toMatchObject({ outcome: 'completed' })
    const today = daysAgo(0)
    app.extraHistory.push({
      row: makeSessionRow({
        id: '00000000-0000-4000-8000-0000000007c1', user_id: OWNER, location_id: PLACE, date: today,
        created_at: `${today}T06:00:00.000Z`, updated_at: `${today}T06:46:00.000Z`,
        started_at: `${today}T06:00:00.000Z`, completed_at: `${today}T06:46:00.000Z`,
        title: 'Synthetic V4 conditioning session', session_focus: 'upper_body', goal_preset: 'balanced',
        requested_duration_mins: 45, actual_duration_mins: 46, requested_intensity: 7, effective_intensity: 7,
        request_meaning: session.request_meaning,
      }),
      sectionTypes: ['warmup', 'primary_lift', 'accessory', 'conditioning', 'cooldown'],
    })
    // Its favorite, saved from the record as Home's Save does, and one saved before V4.
    const reconstruction = sessionReconstructionSchema.parse(await call('session_as_generated', { p_session_id: session.id }))
    const draft = favoriteDraft(reconstruction)
    if (!draft.ok) throw new Error('the favorite draft was refused')
    const favorite = (id: string, title: string, snapshot: unknown, version: string): SavedWorkoutRow => ({
      ...draft.value, id, user_id: OWNER, title, workout_snapshot: snapshot, snapshot_contract_version: version,
      times_completed: 1, last_completed_at: `${today}T08:00:00.000Z`,
      created_at: `${today}T08:00:00.000Z`, updated_at: `${today}T08:00:00.000Z`,
    })
    // A pre-V4 snapshot: the same workout with no meaning recorded.
    const legacySnapshot = { ...(draft.value.workout_snapshot as Record<string, unknown>), request_meaning: undefined }
    app.favorites.push(
      favorite('00000000-0000-4000-8000-0000000007d1', INTENSITY_TITLE, draft.value.workout_snapshot, draft.value.snapshot_contract_version),
      favorite('00000000-0000-4000-8000-0000000007d2', 'Synthetic legacy favorite', legacySnapshot, '4.2.0'),
    )

    // /history: the omitted workout states no Intensity; the others keep theirs.
    const row = (title: string) => page.locator('main li').filter({ hasText: title })
    await visit('/history')
    await expect(row(INTENSITY_TITLE)).toHaveCount(1)
    await expect(row(INTENSITY_TITLE)).not.toContainText('Intensity')
    await expect(row('Synthetic V4 conditioning session')).toContainText('Intensity 7/10')
    await expect(row('Synthetic completed session').first()).toContainText('Intensity 10/10')
    expect(app.historySelects.at(-1)).toBe('*,workout_sections(section_type)')
    await attachScreen(page, 'history-omitted-phone-320')

    // Home's recent list, from the same read.
    await visit('/')
    const recent = page.locator('main li').filter({ hasText: INTENSITY_TITLE })
    await expect(recent).toHaveCount(1)
    await expect(recent).not.toContainText('Intensity')
    // Home's recent titles drop a trailing "session".
    await expect(page.locator('main li').filter({ hasText: 'Synthetic V4 conditioning' })).toContainText('Intensity 7/10')
    await expect(page.locator('main li').filter({ hasText: 'Synthetic completed' }).first()).toContainText('Intensity 10/10')
    await attachScreen(page, 'home-recent-omitted-phone-320')

    // The favorites line.
    await visit('/?tab=favorites')
    const favoriteLine = page.locator('main li').filter({ hasText: INTENSITY_TITLE })
    await expect(favoriteLine).toContainText('Full body · 45 min')
    await expect(favoriteLine).not.toContainText('Intensity')
    await expect(page.locator('main li').filter({ hasText: 'Synthetic legacy favorite' })).toContainText('Full body · 45 min · Intensity 9/10')
    await attachScreen(page, 'home-favorites-omitted-phone-320')

    expect(app.unexpected, 'Every request has an explicit synthetic disposition').toEqual([])
    expect(app.guard.blockedGenerations(), 'No generation reached the model route').toBe(0)
  })
})
