/**
 * Workout V4 TASK-019 (#783), REQ-019 — the real, disposable end-to-end proof of
 * the adaptive loop, completion owner of JOURNEY-012 (ENTRY-018, `/workout`):
 *
 *   /workout logging with Effort → clear and correct → Finish → the in-call
 *   refresh (TASK-012), with the tab closed right after the save and the save
 *   replayed → the bounded lookup (TASK-013) → /generate → /review's one
 *   supported recommendation (TASK-014) → acceptance and Start → the target
 *   stable through reload and separate from a newly logged explicit actual.
 *
 * Everything is the real thing on the disposable backend except the model:
 * a representative non-personal athlete (A, `src/test/v4-adaptive-loop-fixtures.ts`)
 * and a second one (B), namespaced throwaway users created here and deleted
 * afterwards. History is written through the product's own writers
 * (`createWorkoutClients`: `persist_session`, `start_session`,
 * `mutate_set_observation`, `block_results`, `complete_session_with_context`
 * with the app's own refresh), the browser drives the shipped routes against
 * the same database, and every record read is RLS-scoped as the athlete. The
 * provider call is the offline recorded-response path (`composition-lane.ts`:
 * the shipped `generate-workout` pipeline with a recorded reply), so nothing is
 * metered; its prepared-context lookup reads the disposable backend as the
 * athlete (`liveContextLookup`). Numbers are code-owned throughout.
 *
 * JOURNEY-012's ENTRY-018 says "Finish, correct one set". Migration 28 accepts
 * a correction or a clear only while the workout is active, so the supported
 * path is used: the athlete clears and corrects in /workout, then finishes,
 * and the completion's refresh reads the final revisions. A correction sent
 * after Finish is shown to be refused and to change nothing; a correction that
 * lands under the refresh's computation invalidates (the late-correction case).
 *
 * Without the backend the journey half skips, saying why, and only the
 * offline half below runs — that is not proof of the loop.
 */
import { execSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import type { BrowserContext, Locator, Page, Request, Response as PageResponse } from '@playwright/test'

import { emailForSlot, isHarnessEmail, namespaceId } from '../../scripts/e2e/namespace.mjs'
import type { AuthSession } from '../../src/data/auth'
import type { Enums } from '../../src/data/database.types'
import { createObservationReader } from '../../src/data/v4-observation-reader'
import { createPreparedContextClient, WINDOW_TREE } from '../../src/data/v4-prepared-context'
import { createWorkoutClients } from '../../src/data/workout'
import { ok, type Result } from '../../src/state/errors'
import { NO_OVERRIDES } from '../../src/state/load-suggestions'
import { EQUIPMENT_BY_TIER } from '../../src/state/onboarding'
import {
  GENERATION_V4_ACCEPT,
  SESSION_SUMMARY_CONTEXT_KEY,
  V4_SETUP_DEFAULTS,
  type AdvisoryDecision,
  type LoadRecommendation,
  type PerformedEvidence,
  type SessionSnapshot,
  type TrainingContextRow,
} from '../../src/state/schemas'
import type { SetObservationMutation } from '../../src/state/set-observation-mutation'
import { acceptTargets, preparedTargets } from '../../src/state/v4-accepted-target'
import { preparedContextRecords, preparedMovementGuidance, type AttendanceRow } from '../../src/state/v4-prepared-context'
import { ADVISORY_POLICY_VERSION, PREPARED_GUIDANCE_VERSION } from '../../src/state/v4-prepared-versions'
import { completion, createCompositionLane } from '../../src/test/generation-reliability/composition-lane'
import { retryingAdminFetch } from '../../src/test/retrying-admin-fetch'
import {
  BENCH,
  CONDITIONING_MOVEMENTS,
  daysBefore,
  GOBLET,
  isolationSession,
  loopAcceptance,
  loopActiveSession,
  loopHistory,
  loopPerformed,
  PARTNER,
  S5_FINAL_ROW,
  S5_FIRST_ROW,
  setValues,
  utcToday,
  type PlannedSession,
} from '../../src/test/v4-adaptive-loop-fixtures'
import { GUIDE_DATE, GUIDE_LANE, guideRequest } from '../../src/test/v4-guide-fixtures'
import { evidenceFrom } from '../../src/test/v4-prepared-context-fixtures'
import {
  PRESS,
  ROW,
  rowPayload,
  rowDecision,
  TARGETS_MINUTES,
  TARGETS_TITLE,
  targetContextRow,
  targetWorkout,
} from '../../src/test/v4-target-fixtures'
import { expect } from '../fixtures'
import { backend } from '../support/backend'
import { routeEntrySettled } from '../support/route-entry'
import { installOfflineApp, liveContextLookup, offlineGenerationTest, type LiveLookup } from '../support/v4-offline-generation'

const test = offlineGenerationTest('v4-task-019-adaptive-loop')
const LIVE = backend.available
const REPO_ROOT = resolve(import.meta.dirname, '..', '..')
const SESSION_STORAGE_KEY = 'clear.auth.session'
const WEIGHT = /\b\d+(\.\d+)?\s*(lb|kg)\b/
const ANCHOR_NAME = 'rdl'

// The journey runs on the athlete's own training day, in UTC: the fixture's
// dates, the browser's today and the generation request's date agree.
test.use({ timezoneId: 'UTC' })

// ─────────────────────────────────────────────────────────────────────────────
// Readings (TASK-014's, unchanged in meaning)
// ─────────────────────────────────────────────────────────────────────────────

/** One movement's target row: the shared `MovementIdentity`'s prescription and load slot. */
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

/** Review's read of the prepared movement records; awaited before any target row is read. */
function preparedRead(page: Page) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url())
    return response.request().method() === 'GET' && url.pathname.endsWith('/rest/v1/training_contexts') &&
      url.searchParams.get('kind') === 'eq.movement'
  }, { timeout: 60_000 })
}

async function expectPreparedReadSettled(page: Page, read: Promise<PageResponse>) {
  expect((await read).ok(), 'Review read the prepared records').toBe(true)
  await expect(page.getByText('Reading load history')).toHaveCount(0)
  await expect(page.getByText('Suggested weights didn’t load')).toHaveCount(0)
}

function movementCard(page: Page, name: string): Locator {
  return page.locator('main section').filter({ has: page.getByRole('heading', { name, exact: true }) }).last()
}

const logDialog = (page: Page) => page.locator('dialog.clr-logging-overlay[open]')
const confirmationOf = (page: Page) =>
  logDialog(page).locator('[role="status"].clr-set-sheet__saved, .clr-set-sheet__frame > [role="status"]')

async function jumpTo(page: Page, label: RegExp) {
  await page.getByRole('button', { name: 'All sections' }).tap()
  await page.getByRole('button', { name: label }).tap()
}

/**
 * The logged-set table on `/history/:id`: one row of cells per set. A cell
 * reads as its text, preceded by the accessible name of any image it holds —
 * V4 TASK-018's Effort column draws a set's category as the effort owner's
 * face (`Effort: about right`), which has a name but no text.
 */
async function historySets(page: Page, name: string): Promise<string[][]> {
  const table = page.getByRole('table', { name: `Sets logged for ${name}` })
  await expect(table).toBeVisible({ timeout: 30_000 })
  return table.locator('tbody tr').evaluateAll((rows) =>
    rows.map((row) => [...row.children].map((cell) => {
      const named = [...cell.querySelectorAll('[role="img"][aria-label]')].map((image) => image.getAttribute('aria-label') ?? '')
      return [...named, (cell.textContent ?? '').replace(/\s+/g, ' ').trim()].filter((part) => part !== '').join(' ')
    })))
}

/** Navigate a tab that is not the fixture's page, and scan it as `visit` does. */
async function visitIn(tab: Page, path: string) {
  await tab.goto(path)
  await expect(tab.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(tab.getByRole('heading', { level: 1 })).toHaveAccessibleName(/\S/)
  await scan(tab)
}

async function scan(tab: Page) {
  await routeEntrySettled(tab)
  const results = await new AxeBuilder({ page: tab }).analyze()
  expect(results.violations.map((violation) => ({ id: violation.id, nodes: violation.nodes.map((node) => node.target.join(' ')) }))).toEqual([])
}

/** The PREPARED CONTEXT block of the user message the provider double was sent. */
function preparedBlock(user: string): string {
  const start = user.indexOf('PREPARED CONTEXT')
  expect(start, 'the request states its prepared context').toBeGreaterThanOrEqual(0)
  const rest = user.slice(start)
  const end = rest.search(/\n\n|\n[A-Z][A-Z ]+\n/)
  return end === -1 ? rest : rest.slice(0, end)
}

/** One line `generate-workout` logged, by message: TASK-013's measurement fields included. */
function logged(lines: readonly { line: string }[], message: string): Record<string, unknown> {
  const entry = lines.map((line) => JSON.parse(line.line) as Record<string, unknown>).find((line) => line.msg === message)
  expect(entry, `generate-workout logged "${message}"`).toBeDefined()
  return entry as Record<string, unknown>
}

const isRpc = (request: Request, name: string) =>
  request.method() === 'POST' && new URL(request.url()).pathname.endsWith(`/rest/v1/rpc/${name}`)
const isWindowRead = (request: Request) => {
  const url = new URL(request.url())
  return request.method() === 'GET' && url.pathname.endsWith('/rest/v1/workout_sessions') && url.searchParams.get('select') === WINDOW_TREE
}

/** Today's movement rows as the request states them (TASK-013's format). */
const movementLine = (exerciseId: string, equipment: string, reps: string, decision: string) =>
  `${exerciseId} | ${equipment} | accessory | ${reps} | ${decision}`

function commit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Offline: what the live proof relies on, with no database (always runs)
// ─────────────────────────────────────────────────────────────────────────────

test.describe('V4 TASK-019 adaptive loop — offline groundwork (no database; not proof of the loop)', () => {
  test('the fixture history decides what the live proof expects: TASK-008 derivation and TASK-011 engine over the same plan', async () => {
    const today = '2026-12-07'
    const decide = async (extra: readonly PerformedEvidence[]) => {
      const all = [...loopHistory().map((plan) => loopPerformed(plan, today)), ...extra].reverse()
      const computed = await preparedContextRecords({
        evidence: evidenceFrom(all), savingSessionId: all[0].session.id, sessions: all.map((entry) => entry.session), hasMore: false, stored: [],
      })
      const decisions = Object.fromEntries(computed.computed.filter((record) => record.kind === 'movement').map((record) => {
        const payload = record.payload as { decision: AdvisoryDecision; increase_valid_through?: string | null }
        return [record.context_key, { kind: payload.decision.kind, suggested: payload.decision.suggested, through: payload.increase_valid_through ?? null }]
      }))
      const summary = computed.computed.find((record) => record.kind === 'session_summary')?.payload as { sessions: { date: string; conditioning_share: number | null }[] }
      return { decisions, summary, keys: computed.computed.map((record) => record.context_key) }
    }
    const s5 = loopActiveSession()
    const asLogged = (rows: readonly (readonly [number, (typeof S5_FINAL_ROW)[number]])[]) => loopPerformed(s5, today, { [ROW.exerciseId]: rows })

    // After S4: the row holds 25 lb per hand; the kettlebell goblet squat moves to
    // the next kettlebell (35, not 31); the kg bench holds a 40 kg total; the
    // superset partner and the press (partial, zero, unmeasured) have no number;
    // the conditioning circuit has no record and informs only the summary.
    const before = await decide([])
    expect(before.decisions).toEqual({
      [ROW.contextKey]: { kind: 'hold', suggested: { value: 25, unit: 'lb', per_hand: true }, through: null },
      [GOBLET.contextKey]: { kind: 'increase', suggested: { value: 35, unit: 'lb', per_hand: true }, through: daysBefore(today, 8 - 14) },
      [BENCH.contextKey]: { kind: 'hold', suggested: { value: 40, unit: 'kg', per_hand: false }, through: null },
      [PARTNER.contextKey]: { kind: 'none', suggested: null, through: null },
      [`movement|${PRESS.exerciseId}|dumbbells|accessory|standard|lb|range:8-12`]: { kind: 'none', suggested: null, through: null },
    })
    expect(before.keys.some((key) => CONDITIONING_MOVEMENTS.some((movement) => key.includes(movement)))).toBe(false)
    expect(before.summary.sessions.find((session) => session.date === daysBefore(today, 4))?.conditioning_share).toBe(0.6667)

    // S5 as finished: the third upper-target date at 25 → the dumbbell step, 30 lb per hand.
    const finished = await decide([asLogged(S5_FINAL_ROW.map((set, index) => [index + 1, set] as const))])
    expect(finished.decisions[ROW.contextKey]).toEqual({ kind: 'increase', suggested: { value: 30, unit: 'lb', per_hand: true }, through: daysBefore(today, 1 - 14) })
    // Only because the clear and the correction are read: either one missing holds 25.
    const { set1, relogged1, set2, set3 } = S5_FIRST_ROW
    const hold25 = { kind: 'hold', suggested: { value: 25, unit: 'lb', per_hand: true }, through: null }
    expect((await decide([asLogged([[1, set1], [1, relogged1], [2, set2], [3, set3]])])).decisions[ROW.contextKey]).toEqual(hold25)
    expect((await decide([asLogged([[1, relogged1], [2, set2], [3, set3]])])).decisions[ROW.contextKey]).toEqual(hold25)
    expect((await decide([asLogged([[1, set1], [1, relogged1], [2, relogged1], [3, set3]])])).decisions[ROW.contextKey]).toEqual(hold25)
  })

  test('the lane’s prepared-context lookup reads the backend as the athlete: the same query under the athlete’s id and token, only own rows translated', async () => {
    const owner = randomUUID()
    const stranger = randomUUID()
    const increase = targetContextRow(owner, {
      payload: rowPayload({ decision: rowDecision('increase', 30), increase_valid_through: '2099-12-31' }),
    })
    const foreign = targetContextRow(stranger, { context_key: GOBLET.contextKey, exercise_id: GOBLET.exerciseId, equipment_used: GOBLET.equipment })
    const sent: { url: string; authorization: string | null; apikey: string | null }[] = []
    const lookups: LiveLookup[] = []
    const transport: typeof globalThis.fetch = async (input, init) => {
      const headers = new Headers(init?.headers)
      sent.push({ url: String(input), authorization: headers.get('Authorization'), apikey: headers.get('apikey') })
      return new Response(JSON.stringify([increase, foreign]), { status: 200 })
    }
    const lane = createCompositionLane(GUIDE_LANE, [completion(targetWorkout())], {
      trainingContexts: liveContextLookup({ url: 'https://disposable.invalid', anonKey: 'anon-key', owner, token: 'athlete-token' }, (lookup) => lookups.push(lookup), transport),
    })
    const answer = await lane.generate(guideRequest(TARGETS_MINUTES, { request_id: 'req_task019_lookup', focus: 'full_body' }), undefined, GENERATION_V4_ACCEPT)
    expect(answer.status).toBe(200)

    // One read, to the backend's own table, as the athlete — the shipped query otherwise intact.
    expect(sent).toHaveLength(1)
    const url = new URL(sent[0].url)
    expect(`${url.origin}${url.pathname}`).toBe('https://disposable.invalid/rest/v1/training_contexts')
    expect(url.searchParams.get('user_id')).toBe(`eq.${owner}`)
    expect(url.searchParams.get('limit')).toBe('40')
    expect(url.searchParams.get('or')).toContain(ROW.exerciseId)
    expect(sent[0]).toMatchObject({ authorization: 'Bearer athlete-token', apikey: 'anon-key' })
    expect(lookups).toEqual([expect.objectContaining({ status: 200, rows: 2, foreignRows: 1 })])
    // The athlete's own increase reaches the request; the other user's row is dropped by the lookup itself.
    const block = preparedBlock(lane.providerCalls()[0].user)
    expect(block).toContain(movementLine(ROW.exerciseId, ROW.equipment, '8-12', 'increase'))
    expect(block).not.toContain(GOBLET.exerciseId)
    expect(lane.databaseRequests().filter((request) => request.path === '/training_contexts')).toHaveLength(1)
    // Unwired, the lane reads no records at all, as before.
    const plain = createCompositionLane(GUIDE_LANE, [completion(targetWorkout())])
    await plain.generate(guideRequest(TARGETS_MINUTES, { request_id: 'req_task019_plain', focus: 'full_body' }), undefined, GENERATION_V4_ACCEPT)
    expect(preparedBlock(plain.providerCalls()[0].user)).toBe('PREPARED CONTEXT\nnone')
  })

  test('the request block the live proof expects: the plan’s own records through the shipped lookup, bound and serializer', async () => {
    const today = GUIDE_DATE
    const owner = randomUUID()
    const all = [
      ...loopHistory().map((plan) => loopPerformed(plan, today)),
      loopPerformed(loopActiveSession(), today, { [ROW.exerciseId]: S5_FINAL_ROW.map((set, index) => [index + 1, set] as const) }),
    ].reverse()
    const { computed } = await preparedContextRecords({
      evidence: evidenceFrom(all), savingSessionId: all[0].session.id, sessions: all.map((entry) => entry.session), hasMore: false, stored: [],
    })
    // As the table holds them after S5's save: ready, revision 1, owned by the athlete.
    const rows = computed.map((record, index) => targetContextRow(owner, {
      id: randomUUID(),
      kind: record.kind,
      context_key: record.context_key,
      exercise_id: record.exercise_id,
      equipment_used: record.equipment_used,
      policy_version: record.policy_version,
      evidence_digest: record.evidence_digest,
      payload: record.payload,
      source_revision: 1,
      updated_at: `2026-12-07T10:00:${String(index).padStart(2, '0')}.000Z`,
    }))
    const lane = createCompositionLane(GUIDE_LANE, [completion(targetWorkout())], {
      trainingContexts: liveContextLookup({ url: 'https://disposable.invalid', anonKey: 'anon-key', owner, token: 'athlete-token' }, () => undefined,
        async () => new Response(JSON.stringify(rows), { status: 200 })),
    })
    expect((await lane.generate(guideRequest(TARGETS_MINUTES, { request_id: 'req_task019_block', focus: 'full_body' }), undefined, GENERATION_V4_ACCEPT)).status).toBe(200)
    const block = preparedBlock(lane.providerCalls()[0].user)
    // The row's increase is never cut by the 600-byte bound or the three-row cap,
    // S4's measured share is stated, and no load, unit or number of weight is.
    expect(block).toContain(movementLine(ROW.exerciseId, ROW.equipment, '8-12', 'increase'))
    expect(block).toContain(`${daysBefore(today, 4)} | full_body | yes | 66.7% substantial |`)
    expect(block).not.toMatch(/\b\d+(\.\d+)?\s*(lb|kg)\b/)
    expect(block).not.toContain(BENCH.exerciseId)
    expect(block).not.toContain(PRESS.exerciseId)
    process.stdout.write(`TASK-019 offline request block (${Buffer.byteLength(block)} bytes):\n${block}\n`)
  })

  test('no dedicated report screen: the router serves exactly the routes it served before this proof', () => {
    const router = readFileSync(resolve(REPO_ROOT, 'src/app/router.tsx'), 'utf8')
    const paths = [...router.matchAll(/path: '([^']+)'/g)].map((match) => match[1])
    expect(paths).toEqual([
      'dev/gallery/*', '/', '/workout', '/generate', '/review', '/history', '/history/:id', '/welcome', '/summary',
      '/login', '/settings', '/settings/locations', '*',
    ])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Against the disposable backend
// ─────────────────────────────────────────────────────────────────────────────

interface Athlete {
  readonly slot: 'a' | 'b'
  readonly id: string
  readonly email: string
  readonly token: string
  readonly refreshToken: string
  readonly place: string
}

/** Unix milliseconds encoded in the access token. */
function expiryOf(accessToken: string): number {
  const payload = accessToken.split('.')[1] ?? ''
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as { exp?: number }
  return typeof claims.exp === 'number' ? claims.exp * 1000 : Date.now() + 60 * 60 * 1000
}

/** A fixed live session for the athlete, as `auth.ts` hands one out. */
function authFor(athlete: Athlete) {
  return {
    getSession: (): Promise<Result<AuthSession | null>> =>
      Promise.resolve(ok({ accessToken: athlete.token, refreshToken: athlete.refreshToken, expiresAt: Date.now() + 3_600_000, user: { id: athlete.id, email: null } })),
  }
}

const must = <T,>(result: Result<T>, what: string): T => {
  if (!result.ok) throw new Error(`${what} failed: ${JSON.stringify(result.error)}`)
  return result.value
}

/** The exact insert the durable set path sends. */
function insertOf(exerciseId: string, setNumber: number, values: ReturnType<typeof setValues>): SetObservationMutation {
  const id = randomUUID()
  return {
    observation_id: id, mutation_id: id, revision: 1, expected_revision: 0, operation: 'insert',
    exercise_id: exerciseId, set_number: setNumber, values: { ...values, is_warmup_set: false, rpe: null },
  }
}

/** What one record is, for "did anything change": every column a consumer reads. */
const stateOf = (row: TrainingContextRow | undefined) =>
  row === undefined
    ? null
    : { status: row.status, policy_version: row.policy_version, source_revision: row.source_revision, evidence_digest: row.evidence_digest, payload: row.payload, error_code: row.error_code, updated_at: row.updated_at }
const statesOf = (records: ReadonlyMap<string, TrainingContextRow>) =>
  Object.fromEntries([...records.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([key, row]) => [key, stateOf(row)]))

/** A stored payload without the revision the database stamps into its decision. */
function unstamped(payload: unknown): unknown {
  const copy = structuredClone(payload) as { decision?: { evidence?: Record<string, unknown> } | null }
  if (copy?.decision?.evidence !== undefined) delete copy.decision.evidence.source_revision
  return copy
}

const decisionOf = (row: TrainingContextRow | undefined) =>
  (row?.payload as { decision?: AdvisoryDecision | null } | null | undefined)?.decision ?? null

test.describe('V4 TASK-019 JOURNEY-012 on the disposable backend', () => {
  test.describe.configure({ mode: 'serial' })
  test.skip(!LIVE, backend.reason)

  const today = utcToday()
  const namespace = `${namespaceId()}-v4t019-${randomUUID().slice(0, 8)}`
  const athletes: Partial<Record<'a' | 'b', Athlete>> = {}
  /** Session ids by the fixture's labels (S1 … S7, B1). */
  const sessions: Record<string, string> = {}
  /** What later cases read back from earlier ones. */
  const carried: {
    completionBody?: Record<string, unknown>
    correctionBody?: Record<string, unknown>
    clearedObservation?: string
    performedBefore?: Record<string, unknown>
    increase?: AdvisoryDecision
  } = {}
  /** AC-V4-019-04: refresh, lookup and generation time, each on its own. */
  const timings: Record<string, unknown> = { commit: commit(), today }

  // Reads retried through a cancelled statement, as the backend integration tests do; writes go once.
  const admin = () => backend.client({ fetch: retryingAdminFetch(['session_snapshot']) })
  const athlete = (slot: 'a' | 'b'): Athlete => {
    const found = athletes[slot]
    if (found === undefined) throw new Error(`precondition: athlete ${slot} was not provisioned`)
    return found
  }
  const clientsFor = (who: Athlete) => {
    const auth = authFor(who)
    const supabase = backend.publicProject()
    const prepared = createPreparedContextClient({ auth, supabase })
    return { prepared, workout: createWorkoutClients({ auth, supabase, preparedContext: prepared }), reader: createObservationReader({ auth, supabase }) }
  }
  /** The athlete's stored prepared records, as RLS shows them to the athlete. */
  const recordsOf = async (who: Athlete): Promise<Map<string, TrainingContextRow>> => {
    const rows = must(await clientsFor(who).prepared.records(who.id), `read ${who.slot}'s records`)
    return new Map(rows.map((row) => [row.context_key, row]))
  }
  const rpc = async (who: Athlete, name: string, args: Record<string, unknown>) => {
    const answer = await admin().rpcAs(name, args, who.token)
    return answer as { ok: boolean; status: number; body: Record<string, unknown> | null }
  }
  const okRpc = async (who: Athlete, name: string, args: Record<string, unknown>) => {
    const answer = await rpc(who, name, args)
    expect(answer.ok, `${name} as ${who.slot} (status ${answer.status}: ${JSON.stringify(answer.body)})`).toBe(true)
    return answer.body
  }
  const snapshotOf = async (who: Athlete, sessionId: string) =>
    (await okRpc(who, 'session_snapshot', { p_session_id: sessionId })) as unknown as SessionSnapshot
  const performedOf = async (who: Athlete, sessionId: string) => okRpc(who, 'session_as_performed', { p_session_id: sessionId })
  const latestSessionId = async (who: Athlete): Promise<string> => {
    const rows = await admin().selectAs('workout_sessions', { select: 'id', order: 'created_at.desc', limit: '1' }, who.token)
    expect(rows.ok).toBe(true)
    return (rows.body as { id: string }[])[0].id
  }
  const savedExercise = (snapshot: SessionSnapshot, exerciseId: string) =>
    snapshot.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))
      .find((entry) => entry.exercise.exercise_id === exerciseId)!

  /**
   * One set through the durable set writer. The same request is sent again
   * (up to three times) if the busy test backend refuses or drops it — the
   * durable queue's own behaviour: an exact replay is answered as a replay,
   * never a second set.
   */
  const confirmSet = async (workout: ReturnType<typeof clientsFor>['workout'], mutation: SetObservationMutation, what: string) => {
    for (let attempt = 1; ; attempt += 1) {
      const ack = await workout.setLogs.mutate(mutation)
      if (ack.ok) {
        expect(['applied', 'replayed'], what).toContain(ack.value.outcome)
        return ack.value
      }
      if (attempt === 3) throw new Error(`${what} failed: ${JSON.stringify(ack.error)}`)
      await new Promise((settle) => setTimeout(settle, 1_000 * attempt))
    }
  }

  /** A planned session through the product's own writers; completed with its refresh unless `active`. */
  const seed = async (who: Athlete, plan: PlannedSession, options: { readonly active?: boolean; readonly acceptance?: ReturnType<typeof loopAcceptance> } = {}) => {
    const { workout } = clientsFor(who)
    const accepted = must(await workout.sessions.accept(who.id, options.acceptance ?? loopAcceptance(plan, today)), `accept ${plan.label}`)
    sessions[plan.label] = accepted.session.id
    must(await workout.sessions.start(accepted.session.id), `start ${plan.label}`)
    for (const [sectionIndex, section] of plan.sections.entries()) {
      for (const [blockIndex, block] of section.blocks.entries()) {
        const saved = accepted.sections[sectionIndex].blocks[blockIndex]
        for (const [movementIndex, movement] of block.movements.entries()) {
          const prescription = saved.exercises[movementIndex].exercise
          expect(prescription.exercise_id).toBe(movement.prescription.exercise_id)
          for (const [index, set] of movement.sets.entries()) {
            if (set === null) continue
            await confirmSet(workout, insertOf(prescription.id, index + 1, setValues(set)), `${plan.label} ${prescription.exercise_id} set ${index + 1}`)
          }
        }
        if (block.result !== undefined) {
          must(await workout.blockResults.record({ blockId: saved.block.id, outcome: { roundsCompleted: block.result.roundsCompleted, elapsedSeconds: block.result.elapsedSeconds }, perceivedEffort: null }), `${plan.label} block result`)
        }
      }
    }
    if (options.active === true) return { accepted, refresh: null }
    const done = must(await workout.sessions.complete(accepted.session.id, plan.minutes - 2), `complete ${plan.label}`)
    return { accepted, refresh: done.trainingContext ?? null }
  }

  async function provision(slot: 'a' | 'b'): Promise<Athlete> {
    const client = admin()
    const email = emailForSlot(slot, namespace)
    expect(isHarnessEmail(email)).toBe(true)
    const prior = await client.findUserByEmail(email)
    if (prior) await client.deleteUser(prior.id)
    const created = await client.ensureConfirmedUser(email)
    const session = await client.mintSession(email)
    const setup = await client.rpcAs('complete_setup', {
      p_location_name: `V4 loop gym ${slot}`,
      p_location_tier: 'home',
      p_equipment: [...EQUIPMENT_BY_TIER.home],
      p_goal_preset: V4_SETUP_DEFAULTS.goal_preset,
      p_sections: [...V4_SETUP_DEFAULTS.enabled_sections],
      p_defaults_version: V4_SETUP_DEFAULTS.defaults_version,
    }, session.accessToken)
    expect(setup.ok, `setting up athlete ${slot} (status ${setup.status})`).toBe(true)
    const places = await client.selectAs('locations', { select: 'id', user_id: `eq.${created.id}` }, session.accessToken)
    expect(places.ok).toBe(true)
    const [place] = places.body as { id: string }[]
    return { slot, id: created.id, email, token: session.accessToken, refreshToken: session.refreshToken, place: place.id }
  }

  /** The athlete's session in every tab of `context`, before any app script runs. */
  async function signIn(context: BrowserContext, who: Athlete) {
    const value = JSON.stringify({ accessToken: who.token, refreshToken: who.refreshToken, expiresAt: expiryOf(who.token), user: { id: who.id, email: who.email } })
    await context.addInitScript(({ key, stored }) => {
      if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, stored)
    }, { key: SESSION_STORAGE_KEY, stored: value })
  }

  /** Returning athlete: Focus → Full body (the recorded composition's), 45 minutes, Generate → Review. */
  async function generateFullBody(tab: Page, returning: boolean) {
    const main = tab.locator('main')
    if (returning) {
      const focus = main.getByRole('button', { name: /, change focus$/ })
      await expect(focus).toBeVisible({ timeout: 30_000 })
      // textContent, not innerText: the value is drawn in capitals by CSS.
      if ((await focus.textContent())?.trim() !== 'Full body') {
        await focus.tap()
        await tab.getByRole('dialog', { name: 'Focus', exact: true }).getByRole('radio', { name: 'Full body' }).tap()
        await expect(tab.getByRole('dialog')).toHaveCount(0)
      }
      await expect(focus).toHaveText(/^Full body/)
    } else {
      await main.getByRole('group', { name: 'Anchor' }).getByRole('button', { name: /^Full body/ }).tap()
    }
    await main.getByLabel('Time available', { exact: true }).fill(String(TARGETS_MINUTES))
    const tapped = performance.now()
    await tab.getByRole('button', { name: 'Generate workout', exact: true }).tap()
    await expect(tab).toHaveURL((url) => url.pathname === '/review', { timeout: 60_000 })
    await expect(tab.getByRole('heading', { level: 1 })).toHaveAccessibleName(TARGETS_TITLE, { timeout: 30_000 })
    return Math.round(performance.now() - tapped)
  }

  // eslint-disable-next-line no-empty-pattern
  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(240_000)
    athletes.a = await provision('a')
    athletes.b = await provision('b')
  })

  // eslint-disable-next-line no-empty-pattern
  test.afterAll(async ({}, testInfo) => {
    testInfo.setTimeout(120_000)
    const client = admin()
    for (const slot of ['a', 'b'] as const) {
      const email = emailForSlot(slot, namespace)
      const user = await client.findUserByEmail(email)
      if (user) await client.deleteUser(user.id)
      expect(await client.findUserByEmail(email), `athlete ${slot} outlived the run`).toBeNull()
    }
  })

  test('ENTRY-018 phone-390: logged sets with Effort, a clear and a correction, Finish with the tab closed after the save, one current decision, its replay, then Generate → Review → Start keeps 30 lb per hand through reload beside a new 35 lb actual', async ({ page, visit, checkA11y }) => {
    test.setTimeout(1_200_000)
    const A = athlete('a')
    await page.setViewportSize({ width: 390, height: 844 })

    // ── The fixture history, through the product's own writers ────────────
    const [s1, s2, s3, s4] = loopHistory()
    for (const plan of [s1, s2, s3]) {
      const { refresh } = await seed(A, plan)
      expect(refresh, `${plan.label}'s completion stored its refresh`).toMatchObject({ status: 'refreshed' })
    }
    const beforeConditioning = await recordsOf(A)
    const { refresh: conditioningRefresh } = await seed(A, s4)
    const afterConditioning = await recordsOf(A)

    // The prepared decisions the history supports (the offline case's, now stored).
    const decided = (records: ReadonlyMap<string, TrainingContextRow>, key: string) => ({ status: records.get(key)?.status, decision: decisionOf(records.get(key))?.kind, suggested: decisionOf(records.get(key))?.suggested ?? null })
    const pressKey = `movement|${PRESS.exerciseId}|dumbbells|accessory|standard|lb|range:8-12`
    // Date gap: S1's 35 lb success is 28 days before the return, so the return at 25
    // reassesses the reference — a hold at 25, never the undecayed 35.
    expect(decided(afterConditioning, ROW.contextKey)).toEqual({ status: 'ready', decision: 'hold', suggested: { value: 25, unit: 'lb', per_hand: true } })
    expect((afterConditioning.get(ROW.contextKey)?.payload as { reference: { load: { value: number }; date: string } }).reference)
      .toMatchObject({ load: { value: 25 }, date: daysBefore(today, 8) })
    // Equipment steps: the next kettlebell (26 → 35 lb per hand), not a fixed increment.
    expect(decided(afterConditioning, GOBLET.contextKey)).toEqual({ status: 'ready', decision: 'increase', suggested: { value: 35, unit: 'lb', per_hand: true } })
    // Units: the travel gym's kg barbell context is its own, a total, never converted.
    expect(decided(afterConditioning, BENCH.contextKey)).toEqual({ status: 'ready', decision: 'hold', suggested: { value: 40, unit: 'kg', per_hand: false } })
    // Superset partner: its own too-hard sets and omitted round, its own record — no number, and the bench unaffected by it.
    expect(decided(afterConditioning, PARTNER.contextKey)).toEqual({ status: 'ready', decision: 'none', suggested: null })
    // Null, zero, partial and unmeasured sets: never a number.
    expect(decided(afterConditioning, pressKey)).toEqual({ status: 'ready', decision: 'none', suggested: null })
    // The incomparable conditioning result: no record of its own, and the save that
    // carried it rewrote only the summary — every lifting record is byte-for-byte as it was.
    expect([...afterConditioning.values()].filter((row) => CONDITIONING_MOVEMENTS.some((movement) => row.exercise_id === movement))).toEqual([])
    expect(conditioningRefresh).toMatchObject({ status: 'refreshed', written: 1, unchanged: 0 })
    for (const [key, row] of beforeConditioning) {
      if (key !== SESSION_SUMMARY_CONTEXT_KEY) expect(stateOf(afterConditioning.get(key)), key).toEqual(stateOf(row))
    }
    // …while it still informs the session context: S4's measured share is in the summary.
    const summary = afterConditioning.get(SESSION_SUMMARY_CONTEXT_KEY)?.payload as { sessions: { date: string; session_focus: string; conditioning_share: number | null }[] }
    expect(summary.sessions.find((entry) => entry.date === daysBefore(today, 4))).toMatchObject({ session_focus: 'full_body', conditioning_share: 0.6667 })

    // Historical actuals, as the reconstruction reader returns them before the loop runs.
    const performedBefore: Record<string, unknown> = {}
    for (const label of ['S1', 'S2', 'S3', 'S4']) performedBefore[label] = await performedOf(A, sessions[label])

    // ── The accepted active session (ENTRY-018's guard), accepted as Review accepts ──
    const s5Plan = loopActiveSession()
    const composed = loopAcceptance(s5Plan, today)
    const accepted5 = acceptTargets(composed, preparedTargets({ acceptance: composed, contexts: [...afterConditioning.values()], weightUnit: 'lb' }), NO_OVERRIDES)
    await seed(A, s5Plan, { active: true, acceptance: accepted5 })
    const s5Saved = savedExercise(await snapshotOf(A, sessions.S5), ROW.exerciseId).exercise
    expect(s5Saved).toMatchObject({ load_type: 'absolute', load_value: 25 })
    expect((s5Saved.load_recommendation as LoadRecommendation | null)?.accepted).toEqual({ source: 'suggestion', load: { value: 25, unit: 'lb', per_hand: true } })

    // ── /workout: log with Effort, clear, log again, correct ───────────────
    await signIn(page.context(), A)
    await installOfflineApp(page, { lane: GUIDE_LANE, replies: [], owner: A.id, place: A.place, live: true })
    const setRequests: Record<string, unknown>[] = []
    page.on('request', (request) => {
      if (isRpc(request, 'mutate_set_observation')) setRequests.push(request.postDataJSON() as Record<string, unknown>)
    })
    await visit('/workout')
    const card = movementCard(page, ROW.name)
    await expect(card).toBeVisible({ timeout: 30_000 })
    const rest = card.getByRole('button', { name: 'Rest', exact: true })
    const loggedRow = (setNumber: number) => card.getByRole('list', { name: 'Logged sets' }).getByRole('listitem').filter({ hasText: `Set ${setNumber} ·` })

    const logSet = async (setNumber: number, weight: number, reps: number, effort: 'About right' | 'Too hard') => {
      await rest.tap()
      const form = page.getByRole('form', { name: `Log set ${setNumber} of ${ROW.name}` })
      await expect(form).toBeVisible()
      await form.getByLabel('Weight').fill(String(weight))
      await form.getByLabel('Reps').fill(String(reps))
      await form.getByRole('radio', { name: effort }).check()
      await form.getByRole('button', { name: `Log set ${setNumber}`, exact: true }).tap()
      const dialog = logDialog(page)
      await expect(dialog.getByRole('heading', { name: `Set ${setNumber} logged`, exact: true })).toBeVisible()
      await expect(confirmationOf(page)).toContainText(`Set ${setNumber} · ${reps} reps · ${weight} lb`)
      await expect(confirmationOf(page)).toContainText('Saved', { timeout: 30_000 })
      await dialog.getByRole('region', { name: 'Rest', exact: true }).getByRole('button', { name: 'Skip rest' }).tap()
      await expect(logDialog(page)).toHaveCount(0)
    }

    // Set 1 entered at 45 lb by mistake, with Effort: saved…
    await logSet(1, S5_FIRST_ROW.set1.weight!, S5_FIRST_ROW.set1.reps!, 'About right')
    await checkA11y()
    // …then cleared, after the confirmation, and logged again at 25.
    await card.getByRole('button', { name: 'Edit set 1' }).tap()
    await expect(logDialog(page).getByRole('form', { name: `Edit set 1 of ${ROW.name}` })).toBeVisible()
    const clearAnswer = page.waitForResponse((response) => isRpc(response.request(), 'mutate_set_observation') &&
      (response.request().postDataJSON() as { p_operation?: string }).p_operation === 'clear', { timeout: 30_000 })
    await logDialog(page).getByRole('button', { name: 'Clear set 1' }).tap()
    const confirm = page.getByRole('dialog', { name: `Clear set 1 of ${ROW.name}?` })
    await expect(confirm.getByRole('button').first()).toHaveText('Keep set')
    await confirm.getByRole('button', { name: 'Clear set', exact: true }).tap()
    const cleared = await clearAnswer
    expect(cleared.ok()).toBe(true)
    expect(await cleared.json()).toMatchObject({ outcome: 'applied' })
    carried.clearedObservation = String((cleared.request().postDataJSON() as { p_observation_id: string }).p_observation_id)
    await expect(logDialog(page)).toHaveCount(0)
    await expect(card.getByRole('list', { name: 'Logged sets' })).toHaveCount(0)

    await logSet(1, S5_FIRST_ROW.relogged1.weight!, S5_FIRST_ROW.relogged1.reps!, 'About right')
    // Set 2 entered at 20 lb by mistake.
    await logSet(2, S5_FIRST_ROW.set2.weight!, S5_FIRST_ROW.set2.reps!, 'About right')
    await logSet(3, S5_FIRST_ROW.set3.weight!, S5_FIRST_ROW.set3.reps!, 'About right')

    // Corrected to 25. Its first send reaches the database but the answer is lost
    // (the connection drops); the durable queue retries the same request, which the
    // database answers as a replay — one correction, revision 2, never 3.
    let dropped = 0
    await page.route('**/rest/v1/rpc/mutate_set_observation', async (route) => {
      const body = route.request().postDataJSON() as { p_operation?: string }
      if (route.request().method() !== 'POST' || body.p_operation !== 'correct' || dropped > 0) return route.fallback()
      dropped += 1
      await route.fetch({ timeout: 60_000 })
      return route.abort('failed')
    })
    const replayed = page.waitForResponse(async (response) => isRpc(response.request(), 'mutate_set_observation') &&
      (response.request().postDataJSON() as { p_operation?: string }).p_operation === 'correct' && response.ok() &&
      ((await response.json().catch(() => ({}))) as { outcome?: string }).outcome === 'replayed', { timeout: 60_000 })
    await card.getByRole('button', { name: 'Edit set 2' }).tap()
    const edit = logDialog(page).getByRole('form', { name: `Edit set 2 of ${ROW.name}` })
    await expect(edit.getByLabel('Weight')).toHaveValue('20')
    await edit.getByLabel('Weight').fill('25')
    await edit.getByRole('button', { name: 'Save correction' }).tap()
    await expect.poll(() => dropped, { timeout: 30_000 }).toBe(1)
    // A standard movement's log stays open on its next entry after a correction: close it.
    if (await logDialog(page).count() > 0) await logDialog(page).getByRole('button', { name: 'Close log', exact: true }).tap()
    await expect(logDialog(page)).toHaveCount(0)
    await expect(loggedRow(2)).toContainText('Set 2 · 12 reps · 25 lb')
    // Held on this device until the connection is back — never said to be saved; then the same request again.
    await expect(loggedRow(2)).toContainText('On this device only', { timeout: 30_000 })
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await replayed
    expect(dropped).toBe(1)
    await expect(loggedRow(2)).toContainText('Saved', { timeout: 30_000 })
    for (const setNumber of [1, 3]) await expect(loggedRow(setNumber)).toContainText(`Set ${setNumber} · 12 reps · 25 lb`)
    await page.unroute('**/rest/v1/rpc/mutate_set_observation')
    carried.correctionBody = setRequests.find((body) => body.p_operation === 'correct')

    // ── Finish; the tab closes right after the save, before the app sees the answer ──
    let windowReadAt: number | null = null
    page.on('request', (request) => {
      if (windowReadAt === null && isWindowRead(request)) windowReadAt = performance.now()
    })
    let settle!: (value: { body: Record<string, unknown>; sentAt: number; answeredAt: number; status: number; answer: Record<string, unknown> }) => void
    const saved = new Promise<Parameters<typeof settle>[0]>((resolveSave) => { settle = resolveSave })
    await page.route('**/rest/v1/rpc/complete_session_with_context', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      const sentAt = performance.now()
      const body = route.request().postDataJSON() as Record<string, unknown>
      const response = await route.fetch({ timeout: 60_000 })
      settle({ body, sentAt, answeredAt: performance.now(), status: response.status(), answer: (await response.json()) as Record<string, unknown> })
      // Never fulfilled: the tab is gone before the app reads it.
    })
    const finishTapped = performance.now()
    await page.getByRole('button', { name: 'Finish workout', exact: true }).tap()
    const save = await saved
    await page.close()
    expect(save.status).toBe(200)
    expect(save.answer).toMatchObject({ outcome: 'completed', training_context: { status: 'refreshed' } })
    carried.completionBody = save.body
    expect(windowReadAt, 'the refresh read its window before the saving call').not.toBeNull()
    timings.refresh = {
      what: 'Finish → one complete_session_with_context carrying the refresh (TASK-012)',
      computeMs: Math.round(save.sentAt - (windowReadAt ?? finishTapped)),
      savingCallMs: Math.round(save.answeredAt - save.sentAt),
      finishToSavedMs: Math.round(save.answeredAt - finishTapped),
    }

    // ── After the refresh: exactly one current prepared decision (AC-01) ─
    const afterFinish = await recordsOf(A)
    // Nothing pending, failed or invalidated: the refresh landed whole, in the save.
    expect([...afterFinish.values()].filter((row) => row.status !== 'ready').map((row) => `${row.context_key} ${row.status} ${row.error_code}`)).toEqual([])
    const rowRecords = [...afterFinish.values()].filter((row) => row.exercise_id === ROW.exerciseId)
    expect(rowRecords.map((row) => row.context_key)).toEqual([ROW.contextKey])
    const rowRecord = rowRecords[0]
    expect(rowRecord).toMatchObject({ status: 'ready', policy_version: ADVISORY_POLICY_VERSION })
    expect(decisionOf(rowRecord)).toMatchObject({ rule_version: ADVISORY_POLICY_VERSION, kind: 'increase', suggested: { value: 30, unit: 'lb', per_hand: true } })
    expect((rowRecord.payload as { increase_valid_through: string }).increase_valid_through).toBe(daysBefore(today, 1 - 14))
    expect(preparedMovementGuidance(rowRecord, today)).toMatchObject({ kind: 'decision', decision: { kind: 'increase', suggested: { value: 30 } } })
    carried.increase = decisionOf(rowRecord)!

    // Duplicate replay of the exact save: nothing moves, nothing increments twice.
    const replay = await okRpc(A, 'complete_session_with_context', save.body)
    expect(replay).toMatchObject({ outcome: 'invalid_transition', state: 'completed', training_context: { status: 'refreshed', written: 0, marked: 0 } })
    expect(statesOf(await recordsOf(A))).toEqual(statesOf(afterFinish))
    // The correction's request replayed once more: still one correction.
    expect(await okRpc(A, 'mutate_set_observation', carried.correctionBody!)).toMatchObject({ outcome: 'replayed' })
    // "Finish, correct one set": a correction after Finish is refused (migration 28) and changes nothing.
    const performed5 = (await performedOf(A, sessions.S5)) as unknown as PerformedEvidence
    const rowLogs = performed5.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises))
      .find((entry) => entry.exercise.exercise_id === ROW.exerciseId)!.set_logs
    const set3 = rowLogs.find((set) => set.set_number === 3)!
    const late = await okRpc(A, 'mutate_set_observation', {
      p_observation_id: set3.id, p_mutation_id: randomUUID(), p_revision: 2, p_expected_revision: 1, p_operation: 'correct',
      p_exercise_id: set3.workout_exercise_id, p_set_number: 3, p_values: { ...setValues({ reps: 8, weight: 25, effort: 'too_hard' }) },
    })
    expect(late).toMatchObject({ outcome: 'invalid_transition' })
    expect(statesOf(await recordsOf(A))).toEqual(statesOf(afterFinish))
    // The confirmed actuals: final revisions, the cleared set gone, one correction.
    expect(rowLogs.map((set) => [set.set_number, set.actual_reps, set.weight, set.weight_unit, set.effort, set.mutation_revision])).toEqual([
      [1, 12, 25, 'lb', 'about_right', 1], [2, 12, 25, 'lb', 'about_right', 2], [3, 12, 25, 'lb', 'about_right', 1],
    ])
    expect(rowLogs.map((set) => set.id)).not.toContain(carried.clearedObservation)

    // ── AC-03: the same data and policy through the History/reconstruction readers ──
    const { reader } = clientsFor(A)
    const evidence = must(await reader.read(A.id), 'TASK-008 reader (history page + session_as_performed)')
    const attendance = await admin().selectAs('workout_sessions', {
      select: 'id,date,session_focus,started_at,completed_at,abandoned_at,requested_duration_mins', order: 'date.desc,created_at.desc', limit: '31',
    }, A.token)
    const patterns = await admin().selectAs('exercise_pattern_weights', { select: 'exercise_id,movement_pattern', is_primary: 'eq.true' }, A.token)
    expect(attendance.ok && patterns.ok).toBe(true)
    const primary = new Map((patterns.body as { exercise_id: string; movement_pattern: Enums<'movement_pattern'> }[]).map((row) => [row.exercise_id, row.movement_pattern]))
    const recomputed = await preparedContextRecords({
      evidence,
      savingSessionId: sessions.S5,
      sessions: attendance.body as AttendanceRow[],
      hasMore: evidence.window.hasMore,
      movementPatternOf: (exerciseId) => primary.get(exerciseId) ?? null,
      stored: [],
    })
    expect(recomputed.computed.map((record) => record.context_key).sort()).toEqual([...afterFinish.keys()].sort())
    for (const record of recomputed.computed) {
      const stored = afterFinish.get(record.context_key)
      expect({ policy: stored?.policy_version, digest: stored?.evidence_digest, payload: unstamped(stored?.payload) }, record.context_key)
        .toEqual({ policy: record.policy_version, digest: record.evidence_digest, payload: unstamped(record.payload) })
    }

    // ── A reopened tab: the refreshed context is there (the recovery path) ─
    const tab = await page.context().newPage()
    await tab.setViewportSize({ width: 390, height: 844 })
    const app = await installOfflineApp(tab, {
      lane: GUIDE_LANE, replies: [completion(targetWorkout())], owner: A.id, place: A.place, live: true, liveContexts: { token: A.token },
    })

    // History consumer: the corrected, final actuals; the accepted target beside them, unchanged.
    await visitIn(tab, `/history/${sessions.S5}`)
    // V4 TASK-018: each set's Effort as recorded (About right), under the Effort title — no RPE.
    expect(await historySets(tab, ROW.name)).toEqual([
      ['1', '25 lb', '12 reps', 'Effort: about right'],
      ['2', '25 lb', '12 reps', 'Effort: about right'],
      ['3', '25 lb', '12 reps', 'Effort: about right'],
    ])
    await expect(tab.getByRole('table', { name: `Sets logged for ${ROW.name}` }).getByRole('columnheader')).toHaveText(['Set', 'Weight', 'Reps', 'Effort'])
    expect(await targetRow(tab, ROW.name)).toEqual({ prescription: '3 × 8–12 reps', load: '25 lb per hand' })
    // Historical actuals stay historical: S1's pre-gap 35 lb sets as they were logged.
    await visitIn(tab, `/history/${sessions.S1}`)
    expect((await historySets(tab, ROW.name)).map((row) => row[1])).toEqual(['35 lb', '35 lb', '35 lb'])

    // ── /generate: the bounded lookup, then Review's one supported recommendation ──
    const read = preparedRead(tab)
    await visitIn(tab, '/generate')
    const generateToReviewMs = await generateFullBody(tab, true)
    expect(app.generations).toHaveLength(1)
    expect(app.generations[0].accept).toBe(GENERATION_V4_ACCEPT)
    expect(app.generations[0].body).toMatchObject({ date: today, focus: 'full_body', deload: false })
    // The lookup read A's own rows, as A, once.
    expect(app.lookups).toEqual([expect.objectContaining({ status: 200, foreignRows: 0 })])
    expect(app.lookups[0].query).toContain(`user_id=eq.${A.id}`)
    const block = preparedBlock(app.lane.providerCalls()[0].user)
    expect(block).toContain(movementLine(ROW.exerciseId, ROW.equipment, '8-12', 'increase'))
    // The session context the conditioning result informs: S4's line, measured and substantial.
    expect(block).toContain(`${daysBefore(today, 4)} | full_body | yes | 66.7% substantial |`)
    expect(block).not.toMatch(/\b\d+(\.\d+)?\s*(lb|kg)\b/)
    const generated = logged(app.lane.logs(), 'generation complete')
    const cost = generated.preparedContextCost as { lookupMs: number; addedBytes: number; movements: number }
    expect(cost.movements).toBeGreaterThanOrEqual(1)
    timings.lookup = { what: 'generate-workout prepared-context lookup (TASK-013), as A on the disposable backend', lookupMs: cost.lookupMs, roundTripMs: Math.round(app.lookups[0].ms), addedBytes: cost.addedBytes }
    timings.generation = { what: 'whole generation, offline recorded reply (no model inference)', pipelineElapsedMs: generated.elapsedMs, generateTapToReviewMs: generateToReviewMs }

    await expectPreparedReadSettled(tab, read)
    await expect.poll(() => targetRow(tab, ROW.name), { timeout: 15_000 }).toEqual({ prescription: '3 × 8–12 reps', load: '30 lb per hand' })
    await expect(tab.getByRole('button', { name: 'Suggested 30 lb per hand' })).toHaveCount(1)
    await expect(tab.locator('main').getByRole('button', { name: /^(Suggested|Your weight)/ })).toHaveCount(1)
    expect((await targetRow(tab, PRESS.name))?.load ?? '').not.toMatch(WEIGHT)
    expect((await targetRow(tab, ANCHOR_NAME))?.load ?? '').not.toMatch(WEIGHT)
    await scan(tab)

    // ── Accept and Start: the recommendation shown is the one saved ───────
    await tab.getByRole('button', { name: 'Start workout', exact: true }).tap()
    await expect(tab).toHaveURL((url) => url.pathname === '/workout', { timeout: 60_000 })
    await expect(tab.getByRole('navigation', { name: 'Workout sections' })).toBeVisible({ timeout: 30_000 })
    await jumpTo(tab, /^Accessory, /)
    await expect(movementCard(tab, ROW.name)).toBeVisible()
    sessions.S6 = await latestSessionId(A)
    const s6Row = savedExercise(await snapshotOf(A, sessions.S6), ROW.exerciseId).exercise
    expect(s6Row).toMatchObject({ load_type: 'absolute', load_value: 30 })
    expect(s6Row.load_recommendation).toEqual({ version: 1, decision: carried.increase, accepted: { source: 'suggestion', load: { value: 30, unit: 'lb', per_hand: true } } })
    expect(await targetRow(tab, ROW.name)).toEqual({ prescription: '3 × 8–12 reps', load: '30 lb per hand' })

    // Stable through reload.
    await tab.reload()
    await expect(movementCard(tab, ROW.name)).toBeVisible({ timeout: 30_000 })
    expect(await targetRow(tab, ROW.name)).toEqual({ prescription: '3 × 8–12 reps', load: '30 lb per hand' })

    // A newly logged explicit actual is its own: 35 lb × 10, the target still 30.
    const card6 = movementCard(tab, ROW.name)
    await card6.getByRole('button', { name: 'Rest', exact: true }).tap()
    const form = tab.getByRole('form', { name: `Log set 1 of ${ROW.name}` })
    await expect(form.getByLabel('Weight')).toHaveValue('30')
    await form.getByLabel('Weight').fill('35')
    await form.getByLabel('Reps').fill('10')
    await form.getByRole('radio', { name: 'About right' }).check()
    await form.getByRole('button', { name: 'Log set 1', exact: true }).tap()
    await expect(confirmationOf(tab)).toContainText('Set 1 · 10 reps · 35 lb')
    await expect(confirmationOf(tab)).toContainText('Saved', { timeout: 30_000 })
    await logDialog(tab).getByRole('region', { name: 'Rest', exact: true }).getByRole('button', { name: 'Skip rest' }).tap()
    expect(await targetRow(tab, ROW.name)).toEqual({ prescription: '3 × 8–12 reps', load: '30 lb per hand' })
    await expect(card6).toContainText('35 lb')
    await tab.reload()
    await expect(movementCard(tab, ROW.name)).toBeVisible({ timeout: 30_000 })
    expect(await targetRow(tab, ROW.name)).toEqual({ prescription: '3 × 8–12 reps', load: '30 lb per hand' })
    await expect(movementCard(tab, ROW.name)).toContainText('35 lb')
    const s6 = savedExercise(await snapshotOf(A, sessions.S6), ROW.exerciseId)
    expect(s6.exercise.load_value).toBe(30)
    expect(s6.exercise.load_recommendation).toEqual(s6Row.load_recommendation)
    expect(s6.set_logs.map((set) => [set.set_number, set.weight, set.weight_unit, set.actual_reps, set.effort])).toEqual([[1, 35, 'lb', 10, 'about_right']])

    // Historical actuals and the finished workout's accepted target are untouched by any of it.
    for (const label of ['S1', 'S2', 'S3', 'S4']) expect(await performedOf(A, sessions[label]), label).toEqual(performedBefore[label])
    expect(savedExercise(await snapshotOf(A, sessions.S5), ROW.exerciseId).exercise).toMatchObject({ load_value: 25, load_recommendation: s5Saved.load_recommendation })

    expect(app.unexpected).toEqual([])
    expect(app.guard.blockedGenerations(), 'no generation reached the model').toBe(0)
    expect(app.lane.providerOverruns()).toBe(0)
    process.stdout.write(`TASK-019 adaptive loop timings ${JSON.stringify(timings)}\n`)
    await test.info().attach('adaptive-loop-timings.json', { body: JSON.stringify(timings, null, 2), contentType: 'application/json' })
    await tab.close()
  })

  test('isolation phone-390: a second athlete reads none of A’s context, cannot change it, and B’s own refresh stays B’s', async ({ page, visit }) => {
    test.setTimeout(600_000)
    const A = athlete('a')
    const B = athlete('b')
    const before = statesOf(await recordsOf(A))
    expect(Object.keys(before).length).toBeGreaterThan(0)

    // B's own Generate → Review: B's lookup and B's Review read nothing of A's.
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page.context(), B)
    const app = await installOfflineApp(page, {
      lane: GUIDE_LANE, replies: [completion(targetWorkout())], owner: B.id, place: B.place, live: true, liveContexts: { token: B.token },
    })
    const read = preparedRead(page)
    await visit('/generate')
    await generateFullBody(page, false)
    expect(app.lookups).toEqual([expect.objectContaining({ status: 200, rows: 0, foreignRows: 0 })])
    expect(preparedBlock(app.lane.providerCalls()[0].user)).toBe('PREPARED CONTEXT\nnone')
    const reviewRead = await read
    expect(await reviewRead.json()).toEqual([])
    await expectPreparedReadSettled(page, Promise.resolve(reviewRead))
    for (const name of [ROW.name, PRESS.name, ANCHOR_NAME]) expect((await targetRow(page, name))?.load ?? '', name).not.toMatch(WEIGHT)
    await expect(page.locator('main').getByRole('button', { name: /^(Suggested|Your weight)/ })).toHaveCount(0)

    // B's own token, at the boundary: reads, writes and both saving calls.
    const client = admin()
    const rowId = (await recordsOf(A)).get(ROW.contextKey)!.id
    const denied = (response: { status: number; body: unknown }, what: string) => {
      if (response.status === 200 || response.status === 201) expect(response.body, what).toEqual([])
      else if (response.status !== 204) expect([401, 403, 404], `${what} (status ${response.status})`).toContain(response.status)
    }
    const readA = await client.selectAs('training_contexts', { user_id: `eq.${A.id}` }, B.token)
    expect(readA.status).toBe(200)
    expect(readA.body).toEqual([])
    denied(await client.updateAs('training_contexts', { id: `eq.${rowId}` }, { status: 'invalidated' }, B.token), 'B updates A’s record')
    denied(await client.deleteAs('training_contexts', { id: `eq.${rowId}` }, B.token), 'B deletes A’s record')
    const forged = await client.insertAs('training_contexts', { user_id: A.id, kind: 'movement', context_key: 'movement|forged', exercise_id: ROW.exerciseId, equipment_used: ROW.equipment, policy_version: ADVISORY_POLICY_VERSION, status: 'pending' }, B.token)
    expect(forged.ok, `B forges a record for A (status ${forged.status})`).toBe(false)
    expect(await okRpc(B, 'complete_session_with_context', carried.completionBody!)).toMatchObject({ outcome: 'not_found', training_context: { status: 'skipped' } })
    const s6Row = savedExercise(await snapshotOf(A, sessions.S6), ROW.exerciseId).exercise
    const intruder = insertOf(s6Row.id, 2, setValues({ reps: 12, weight: 30 }))
    expect(await okRpc(B, 'mutate_set_observation_with_context', {
      p_observation_id: intruder.observation_id, p_mutation_id: intruder.mutation_id, p_revision: 1, p_expected_revision: 0,
      p_operation: 'insert', p_exercise_id: s6Row.id, p_set_number: 2, p_values: intruder.values, p_training_context: null,
    })).toMatchObject({ outcome: 'not_found' })
    const alone = await rpc(B, 'apply_training_context_refresh', { p_session_id: sessions.S5, p_refresh: carried.completionBody!.p_training_context })
    expect(alone.ok, 'a refresh never runs on its own').toBe(false)

    // B's own history and refresh: the same context key, B's own record; A's untouched.
    const { refresh } = await seed(B, isolationSession())
    expect(refresh).toMatchObject({ status: 'refreshed' })
    const theirs = await recordsOf(B)
    expect(theirs.get(ROW.contextKey)).toMatchObject({ user_id: B.id, status: 'ready' })
    expect(decisionOf(theirs.get(ROW.contextKey))).toMatchObject({ kind: 'hold', suggested: { value: 20, unit: 'lb', per_hand: true } })
    expect([...theirs.values()].every((row) => row.user_id === B.id)).toBe(true)
    expect(statesOf(await recordsOf(A))).toEqual(before)
    expect(app.unexpected).toEqual([])
    expect(app.lane.providerOverruns()).toBe(0)
  })

  test('recovery phone-390: a failed refresh holds the still-valid 25 lb reference, a correction landing under the refresh leaves defaults — never a new increase', async ({ page, visit }) => {
    test.setTimeout(900_000)
    const A = athlete('a')
    const { prepared } = clientsFor(A)
    await page.setViewportSize({ width: 390, height: 844 })
    await signIn(page.context(), A)
    const app = await installOfflineApp(page, {
      lane: GUIDE_LANE, replies: [completion(targetWorkout()), completion(targetWorkout())], owner: A.id, place: A.place, live: true, liveContexts: { token: A.token },
    })

    // ── Failed: S6 finished while the refresh cannot read its window ──────
    let refused = 0
    const windowTable = (url: URL) => url.pathname.endsWith('/rest/v1/workout_sessions')
    await page.route(windowTable, async (route) => {
      if (!isWindowRead(route.request())) return route.fallback()
      refused += 1
      return route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, json: { message: 'Synthetic outage of the window read.' } })
    })
    await visit('/workout')
    await expect(page.getByRole('navigation', { name: 'Workout sections' })).toBeVisible({ timeout: 30_000 })
    await jumpTo(page, /^Cooldown, /)
    const finished = page.waitForResponse((response) => isRpc(response.request(), 'complete_session_with_context'), { timeout: 120_000 })
    await page.getByRole('button', { name: 'Finish workout', exact: true }).tap()
    const failedSave = await (await finished).json() as { outcome: string; training_context: { status: string; error_code: string } }
    expect(failedSave).toMatchObject({ outcome: 'completed', training_context: { status: 'failed' } })
    expect(failedSave.training_context.error_code).toMatch(/^window_read_failed_/)
    expect(refused, 'the window read was retried before giving up').toBeGreaterThanOrEqual(2)
    await expect(page).toHaveURL((url) => url.pathname === '/summary', { timeout: 30_000 })
    await page.unroute(windowTable)

    const afterFailure = await recordsOf(A)
    const failedRow = afterFailure.get(ROW.contextKey)!
    expect(failedRow).toMatchObject({ status: 'failed' })
    expect(failedRow.error_code).toMatch(/^window_read_failed_/)
    expect(decisionOf(failedRow)).toEqual(carried.increase)
    expect(afterFailure.get(SESSION_SUMMARY_CONTEXT_KEY)?.status).toBe('failed')
    expect(preparedMovementGuidance(failedRow, today)).toMatchObject({ kind: 'reference', reason: 'refresh_failed', load: { value: 25, unit: 'lb', per_hand: true } })

    const read = preparedRead(page)
    await visit('/generate')
    await generateFullBody(page, true)
    const failedBlock = preparedBlock(app.lane.providerCalls()[0].user)
    expect(failedBlock).toContain(movementLine(ROW.exerciseId, ROW.equipment, '8-12', 'hold'))
    expect(failedBlock).not.toContain(movementLine(ROW.exerciseId, ROW.equipment, '8-12', 'increase'))
    expect(failedBlock).not.toContain('multi-session summary')
    await expectPreparedReadSettled(page, read)
    await expect.poll(() => targetRow(page, ROW.name), { timeout: 15_000 }).toEqual({ prescription: '3 × 8–12 reps', load: '25 lb per hand' })
    await expect(page.getByRole('button', { name: 'Suggested 25 lb per hand' })).toHaveCount(1)
    await expect(page.getByRole('button', { name: /Suggested (30|35)/ })).toHaveCount(0)

    // Start: the held reference is accepted with the fallback's own provenance.
    await page.getByRole('button', { name: 'Start workout', exact: true }).tap()
    await expect(page).toHaveURL((url) => url.pathname === '/workout', { timeout: 60_000 })
    sessions.S7 = await latestSessionId(A)
    const s7 = await snapshotOf(A, sessions.S7)
    const s7Row = savedExercise(s7, ROW.exerciseId).exercise
    expect(s7Row).toMatchObject({ load_type: 'absolute', load_value: 25 })
    expect((s7Row.load_recommendation as LoadRecommendation | null)?.decision).toMatchObject({ rule_version: PREPARED_GUIDANCE_VERSION, kind: 'hold', suggested: { value: 25, unit: 'lb', per_hand: true }, evidence: { context_key: ROW.contextKey } })

    // ── Stale and pending: a correction lands under the refresh's computation ──
    const { workout } = clientsFor(A)
    const anchor = savedExercise(s7, 'rdl').exercise
    for (const setNumber of [1, 2, 3]) await confirmSet(workout, insertOf(anchor.id, setNumber, setValues({ reps: 5, weight: 50, effort: 'about_right' })), `S7 rdl set ${setNumber}`)
    const rowSet = insertOf(s7Row.id, 1, setValues({ reps: 12, weight: 25, effort: 'about_right' }))
    await confirmSet(workout, rowSet, 'S7 row set 1')
    const computedBefore = await prepared.forCompletion(sessions.S7)
    expect(computedBefore.status).toBe('computed')
    await confirmSet(workout, {
      ...rowSet, mutation_id: randomUUID(), revision: 2, expected_revision: 1, operation: 'correct',
      values: setValues({ reps: 9, weight: 25, effort: 'too_hard' }),
    }, 'S7 row set 1 corrected under the computation')
    const staleSave = await okRpc(A, 'complete_session_with_context', { p_session_id: sessions.S7, p_actual_duration_mins: 20, p_training_context: computedBefore })
    expect(staleSave).toMatchObject({ outcome: 'completed', training_context: { status: 'stale' } })
    const afterStale = await recordsOf(A)
    expect(afterStale.get(ROW.contextKey)?.status).toBe('invalidated')
    const anchorKey = 'movement|rdl|dumbbells|primary_lift|standard|lb|fixed:5'
    expect(afterStale.get(anchorKey)?.status).toBe('pending')
    expect(afterStale.get(SESSION_SUMMARY_CONTEXT_KEY)?.status).toBe('invalidated')
    expect(preparedMovementGuidance(afterStale.get(ROW.contextKey), today)).toEqual({ kind: 'defaults', reason: 'invalidated' })
    expect(preparedMovementGuidance(afterStale.get(anchorKey), today)).toEqual({ kind: 'defaults', reason: 'pending' })

    const staleRead = preparedRead(page)
    await visit('/generate')
    await generateFullBody(page, true)
    const staleBlock = preparedBlock(app.lane.providerCalls()[1].user)
    expect(staleBlock).not.toContain(`${ROW.exerciseId} |`)
    expect(staleBlock).not.toContain('rdl |')
    expect(staleBlock).not.toContain('multi-session summary')
    await expectPreparedReadSettled(page, staleRead)
    for (const name of [ROW.name, PRESS.name, ANCHOR_NAME]) expect((await targetRow(page, name))?.load ?? '', name).not.toMatch(WEIGHT)
    await expect(page.locator('main').getByRole('button', { name: /^(Suggested|Your weight)/ })).toHaveCount(0)

    expect(app.unexpected).toEqual([])
    expect(app.guard.blockedGenerations()).toBe(0)
    expect(app.lane.providerOverruns()).toBe(0)
  })
})
