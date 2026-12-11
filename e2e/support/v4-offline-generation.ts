/**
 * Workout V4 TASK-016 — the offline generation test double on the actual routes.
 *
 * `generate-workout` and `generate-section` are answered in the page by the
 * shipped pipelines mounted in `src/test/generation-reliability/composition-lane.ts`
 * (recorded model replies over the committed seed, given the browser's own
 * Accept), so no model is called and nothing is metered.
 *
 * Everything else is either:
 *
 *   * **the disposable backend** (`live`), when `scripts/e2e/env.mjs` finds one:
 *     auth, the profile, the place, candidates, `persist_session`, the reload,
 *     History and the repeat are the real database's, as the athlete. Only the
 *     two functions are answered here; the place id generation composed for is
 *     the lane's own and is translated at that boundary, nothing else. With
 *     `liveContexts` (V4 TASK-019), generation's prepared-context lookup also
 *     reads the real `training_contexts` as the athlete (`liveContextLookup`); or
 *   * **synthetic** (no backend): every read answered in the page, and the
 *     session functions by the transcribed ones (`session-double.ts`), the
 *     candidate reads by the committed seed (`candidates-double.ts`). That is
 *     UI and contract proof, never persistence proof.
 */
import { spawn } from 'node:child_process'
import { createServer, type AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import type { Page, Route } from '@playwright/test'

import { readE2eEnv } from '../../scripts/e2e/env.mjs'
import {
  GENERATION_SINGLE_ATTEMPT_ACCEPT,
  exerciseSetLogRowSchema,
  generationRequestSchema,
  type GenerationRequest,
  type TrainingContextRow,
} from '../../src/state/schemas'
import {
  isSetObservationMutation,
  type SetObservationAck,
  type SetObservationHead,
} from '../../src/state/set-observation-mutation'
import { createCandidatesDouble } from '../../src/test/candidates-double'
import {
  LANE_LOCATION_ID,
  LANE_USER_ID,
  createCompositionLane,
  type LaneConfiguration,
  type ProviderReply,
} from '../../src/test/generation-reliability/composition-lane'
import { seededCatalog } from '../../src/test/seed-catalog'
import { createSessionDouble } from '../../src/test/session-double'
import { fixtureLocation, onboardedProfile } from '../../src/test/user-data-double'
import { installDeterministicCapture } from '../design-0143/fixtures'
import { test as scanned } from '../fixtures'

const e2e = readE2eEnv()
const REPO_ROOT = resolve(import.meta.dirname, '..', '..')

/**
 * V4 TASK-014 (repair 1): how long the synthetic `training_contexts` read
 * takes to answer. The hosted read lands a network round trip after Review
 * has drawn its composition (~370 ms observed on the disposable backend), so
 * the row shows the composed load until it does; answering at once let a
 * spec read the row before the read landed and still pass offline. Longer
 * than the hosted figure, so a spec that does not wait for the read fails
 * here as it would live.
 */
export const SYNTHETIC_CONTEXTS_LATENCY_MS = 1_000

/** A local run with no public Supabase values: the spec serves its own origin. */
export const SYNTHETIC_ORIGIN_NEEDED = !e2e.usesExternalTarget && (e2e.url === null || e2e.anonKey === null)

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, HEAD, POST, PATCH, DELETE, OPTIONS',
  'access-control-expose-headers': 'x-request-id',
}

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
    if (code !== null) throw new Error(`Synthetic V4 server exited (${code}) before ${origin} was ready`)
    try {
      if ((await fetch(origin)).ok && (await fetch(own)).ok) return
    } catch {
      // Not listening yet.
    }
    await new Promise((settle) => setTimeout(settle, 250))
  }
  throw new Error(`Synthetic V4 origin ${origin} did not start`)
}

/**
 * The suite's `test`, on its own Vite origin with placeholder public values when
 * no Supabase is configured (as TASK-007's route proof does), and on the
 * configured origin otherwise.
 */
export function offlineGenerationTest(label: string) {
  return scanned.extend<object, { syntheticOrigin: string | null }>({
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
            VITE_SUPABASE_URL: `https://synthetic-${label}.supabase.invalid`,
            VITE_SUPABASE_ANON_KEY: `synthetic-${label}-public-placeholder`,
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
}

// ─────────────────────────────────────────────────────────────────────────────

export interface OfflineAppOptions {
  readonly lane: LaneConfiguration
  readonly replies: readonly ProviderReply[]
  /** The athlete. In synthetic mode, also the token's owner. */
  readonly owner: string
  /** The athlete's own place: the real one live, any id synthetically. */
  readonly place: string
  /** Synthetic mode: the token written into storage before any app script runs. */
  readonly token?: string
  /** True on the disposable backend: only the two functions are answered here. */
  readonly live: boolean
  /**
   * V4 TASK-014, synthetic only: the athlete's stored prepared movement
   * records, answered to the `training_contexts` read. The caller may change
   * the array between reads (a later refresh). Live, the real table answers.
   */
  readonly contexts?: TrainingContextRow[]
  /**
   * V4 TASK-019, live only: generation's prepared-context lookup (TASK-013)
   * reads the disposable backend's `training_contexts` as the athlete — the
   * athlete's own token and the anon key, so RLS is the authority — instead
   * of the lane's empty answer. See `liveContextLookup`.
   */
  readonly liveContexts?: { readonly token: string }
}

/** One prepared-context lookup the lane sent to the disposable backend (V4 TASK-019). */
export interface LiveLookup {
  /** The query as the backend received it (the athlete's own id). */
  readonly query: string
  readonly status: number
  /** Rows the backend answered. */
  readonly rows: number
  /** Rows answered for anybody but the athlete: RLS failed if this is ever non-zero. */
  readonly foreignRows: number
  /** The round trip to the backend, in milliseconds. */
  readonly ms: number
}

/**
 * V4 TASK-019: the transport the lane's prepared-context lookup is sent
 * through on the disposable backend.
 *
 * The lane composes as its own user (`LANE_USER_ID`, whose candidates are the
 * committed seed's), so the shipped lookup asks for that user's rows. This
 * sends the same query — the same filters, order, row bound and abort signal —
 * to the backend with the athlete's id, token and the anon key, and answers the
 * lane with the athlete's own rows under the lane's id. That one translation
 * at this one boundary (as the place id is translated for the acceptance) is
 * all that changes; any row the backend answers for somebody else is passed on
 * untranslated, so the lookup's own defence still drops it, and it is counted.
 */
export function liveContextLookup(
  target: { readonly url: string; readonly anonKey: string; readonly owner: string; readonly token: string },
  record: (lookup: LiveLookup) => void,
  transport: typeof globalThis.fetch = globalThis.fetch,
): typeof globalThis.fetch {
  return async (input, init) => {
    const asked = new URL(String(input instanceof Request ? input.url : input))
    const query = new URLSearchParams(asked.search)
    if (query.get('user_id') !== `eq.${LANE_USER_ID}`) {
      throw new Error(`the lane's lookup asked for ${String(query.get('user_id'))}, not its own user`)
    }
    query.set('user_id', `eq.${target.owner}`)
    const started = performance.now()
    const response = await transport(`${target.url.replace(/\/+$/, '')}/rest/v1/training_contexts?${query}`, {
      method: 'GET',
      headers: { apikey: target.anonKey, Authorization: `Bearer ${target.token}`, Accept: 'application/json' },
      signal: init?.signal,
    })
    const text = await response.text()
    const ms = performance.now() - started
    let body: unknown = text
    try {
      body = JSON.parse(text)
    } catch {
      // Not JSON: passed on as it came, and the lookup refuses it.
    }
    const rows = Array.isArray(body) ? body : []
    const own = (row: unknown) => typeof row === 'object' && row !== null && (row as { user_id?: unknown }).user_id === target.owner
    record({ query: query.toString(), status: response.status, rows: rows.length, foreignRows: rows.filter((row) => !own(row)).length, ms })
    const answer = Array.isArray(body)
      ? JSON.stringify(body.map((row) => (own(row) ? { ...(row as Record<string, unknown>), user_id: LANE_USER_ID } : row)))
      : text
    return new Response(answer, { status: response.status, headers: { 'Content-Type': 'application/json' } })
  }
}

export interface FunctionCall {
  readonly body: Record<string, unknown>
  readonly accept: string
  readonly status: number
}

/** The acceptance a function answered, with its place translated from the lane's to the athlete's. */
function translated(body: Record<string, unknown>, place: string): Record<string, unknown> {
  const acceptance = body.acceptance as Record<string, unknown> | undefined
  return acceptance === undefined ? body : { ...body, acceptance: { ...acceptance, location_id: place } }
}

export async function installOfflineApp(page: Page, options: OfflineAppOptions) {
  const lookups: LiveLookup[] = []
  if (options.liveContexts !== undefined && (!options.live || e2e.url === null || e2e.anonKey === null)) {
    throw new Error('liveContexts reads the disposable backend: it needs a live run')
  }
  const lane = createCompositionLane(
    options.lane,
    options.replies,
    options.liveContexts === undefined || e2e.url === null || e2e.anonKey === null
      ? {}
      : {
          trainingContexts: liveContextLookup(
            { url: e2e.url, anonKey: e2e.anonKey, owner: options.owner, token: options.liveContexts.token },
            (lookup) => lookups.push(lookup),
          ),
        },
  )
  const store = createSessionDouble({
    url: 'https://synthetic-v4.store.invalid',
    anonKey: 'anon',
    users: { [options.token ?? 'live']: options.owner },
    exerciseIds: seededCatalog().map((exercise) => exercise.id),
  })
  const generations: FunctionCall[] = []
  const sections: FunctionCall[] = []
  const unexpected: string[] = []
  const blockResults: unknown[] = []
  const guard = await installDeterministicCapture(page, { skin: 'clear', reducedMotion: true })

  // The two AI functions: the shipped pipelines, offline.
  await page.route('**/functions/v1/**', async (route: Route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    const name = new URL(request.url()).pathname.split('/').at(-1)
    const accept = request.headers().accept ?? ''
    if (request.method() === 'POST' && name === 'generate-workout') {
      const body = generationRequestSchema.parse(request.postDataJSON()) as GenerationRequest
      const answer = await lane.generate(
        { ...body, location_id: LANE_LOCATION_ID },
        accept === GENERATION_SINGLE_ATTEMPT_ACCEPT ? 1 : undefined,
        accept,
      )
      generations.push({ body, accept, status: answer.status })
      return route.fulfill({
        status: answer.status,
        headers: { ...CORS, 'x-request-id': body.request_id },
        json: translated(answer.body, options.place),
      }).catch(() => undefined)
    }
    if (request.method() === 'POST' && name === 'generate-section') {
      const body = request.postDataJSON() as Record<string, unknown>
      const acceptance = body.acceptance as Record<string, unknown> | undefined
      const answer = await lane.regenerateSection(
        acceptance === undefined ? body : { ...body, acceptance: { ...acceptance, location_id: LANE_LOCATION_ID } },
        accept,
      )
      sections.push({ body, accept, status: answer.status })
      return route.fulfill({
        status: answer.status,
        headers: { ...CORS, 'x-request-id': String(body.request_id ?? '') },
        json: translated(answer.body, options.place),
      }).catch(() => undefined)
    }
    unexpected.push(`${request.method()} ${new URL(request.url()).pathname}`)
    return route.abort('blockedbyclient')
  })

  const setMutations: SetObservationAck[] = []
  if (!options.live) await installSynthetic(page, options, store, unexpected, blockResults, setMutations)

  return { lane, store, generations, sections, unexpected, blockResults, setMutations, guard, lookups }
}

/** Everything the disposable backend answers live, answered in the page. */
async function installSynthetic(
  page: Page,
  options: OfflineAppOptions,
  store: ReturnType<typeof createSessionDouble>,
  unexpected: string[],
  blockResults: unknown[],
  setMutations: SetObservationAck[],
) {
  const token = options.token ?? 'synthetic-v4-session'
  // V4 TASK-014: each observation's current head, so a replay is answered as one.
  const heads = new Map<string, SetObservationHead>()
  const STORE = 'https://synthetic-v4.store.invalid'
  const names = new Map(seededCatalog().map((exercise) => [exercise.id, exercise.name]))
  const candidates = (goal: string | null) => createCandidatesDouble({
    url: STORE,
    anonKey: 'anon',
    users: { [token]: options.owner },
    profiles: {
      [options.owner]: {
        goalPreset: goal,
        enabledSections: options.lane.enabledSections,
        locations: [{ id: options.place, isDefault: true, equipment: options.lane.equipment }],
      },
    },
  })
  const forward = async (route: Route, fetchImpl: typeof fetch, path: string, body: string) => {
    const answer = await fetchImpl(`${STORE}/rest/v1${path}`, {
      method: 'POST',
      headers: { apikey: 'anon', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body,
    })
    return route.fulfill({ status: answer.status, headers: CORS, body: await answer.text(), contentType: 'application/json' })
      .catch(() => undefined)
  }

  const handler = async (route: Route) => {
    const request = route.request()
    const url = new URL(request.url())
    const name = url.pathname.split('/').at(-1) ?? ''
    const reply = (body: unknown, status = 200) =>
      route.fulfill({ status, headers: CORS, json: body }).catch(() => undefined)
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    if (request.method() === 'GET') {
      if (name === 'profiles') return reply([onboardedProfile({ id: options.owner, weight_unit: 'lb' })])
      if (name === 'locations') {
        return reply([fixtureLocation({ id: options.place, user_id: options.owner, tier: 'home', name: 'Home gym', is_default: true })])
      }
      if (name === 'workout_sessions') {
        const saved = store.store()
        const select = url.searchParams.get('select') ?? '*'
        const embeds = select.includes('workout_sections(section_type)')
        return reply(saved.sessions
          .filter((row) => row.completed_at !== null || row.abandoned_at !== null)
          .sort((left, right) => right.created_at.localeCompare(left.created_at))
          .map((row) => (embeds
            ? { ...row, workout_sections: saved.sections.filter((section) => section.session_id === row.id).map((section) => ({ section_type: section.section_type })) }
            : row)))
      }
      // V4 TASK-014: Review's read of the stored prepared movement records,
      // answered after a hosted-like round trip (see SYNTHETIC_CONTEXTS_LATENCY_MS).
      if (name === 'training_contexts') {
        await new Promise((settle) => setTimeout(settle, SYNTHETIC_CONTEXTS_LATENCY_MS))
        return reply(options.contexts ?? [])
      }
      if (name === 'exercise_definitions') {
        const id = url.searchParams.get('id')?.replace(/^eq\./, '') ?? ''
        return reply(names.has(id) ? [{ id, name: names.get(id), coaching_cues: [], regression: null, progression: null }] : [])
      }
      // Every other read is an empty answer: no favorites, anchors, rest days or marks.
      return reply([])
    }
    if (request.method() === 'POST' && name === 'block_results') {
      // The forward action's one write for a section of work; echoed as stored.
      const posted = request.postDataJSON() as Record<string, unknown> | Record<string, unknown>[]
      const rows = Array.isArray(posted) ? posted : [posted]
      return reply(rows.map((entry) => {
        blockResults.push(entry)
        const row = {
          id: `00000000-0000-4000-8000-${String(blockResults.length).padStart(12, '0')}`,
          elapsed_seconds: null, completed_under_cap: null, rounds_completed: null, partial_round_reps: null,
          minutes_completed: null, highest_rung: null, perceived_effort: null, notes: null, effort: null,
          created_at: new Date().toISOString(),
          ...entry,
        }
        // V4 TASK-017: kept in the transcribed store too, so the performed read a
        // reloaded workout makes finds the section saved, as the database would.
        store.recordBlockResult(row as Parameters<typeof store.recordBlockResult>[0])
        return row
      }), 201)
    }
    if (request.method() === 'POST' && url.pathname.includes('/rpc/')) {
      const body = request.postData() ?? '{}'
      if (name === 'generation_candidate_sets_for_goal') {
        const { p_goal: goal, ...args } = JSON.parse(body) as { p_goal: string } & Record<string, unknown>
        return forward(route, candidates(goal).fetch, '/rpc/generation_candidate_sets', JSON.stringify(args))
      }
      if (['generation_candidate_sets', 'generation_equipment', 'generation_candidates', 'generation_refusal_diagnostics'].includes(name)) {
        return forward(route, candidates(null).fetch, `/rpc/${name}`, body)
      }
      if (['persist_session', 'start_session', 'session_snapshot', 'session_as_performed', 'session_as_generated',
        'session_as_intended_at_start', 'complete_session', 'abandon_session', 'resume_session', 'streak_sessions'].includes(name)) {
        return forward(route, store.fetch, `/rpc/${name}`, body)
      }
      // V4 TASK-012: Finish completes through `complete_session_with_context`
      // (migration 32), which wraps the unchanged `complete_session`. The store
      // keeps no prepared context, so the session completes exactly as
      // `complete_session` completes it and the answer says nothing about the
      // refresh, as the design-0143 stubs answer. Its reads (`training_contexts`,
      // `exercise_pattern_weights`) are the empty reads above.
      if (name === 'complete_session_with_context') {
        const args = JSON.parse(body) as Record<string, unknown>
        delete args.p_training_context
        return forward(route, store.fetch, '/rpc/complete_session', JSON.stringify(args))
      }
      // V4 TASK-014: a logged set — migration 28's one writer, transcribed: the
      // observation stored as sent at its revision, a replay answered as one.
      if (name === 'mutate_set_observation') {
        const p = JSON.parse(body) as Record<string, unknown> & { p_values: Record<string, unknown> }
        const mutation = {
          observation_id: p.p_observation_id, mutation_id: p.p_mutation_id, revision: p.p_revision,
          expected_revision: p.p_expected_revision, operation: p.p_operation,
          exercise_id: p.p_exercise_id, set_number: p.p_set_number, values: p.p_values,
        }
        if (!isSetObservationMutation(mutation) || mutation.operation !== 'insert') {
          unexpected.push(`invalid ${name}`)
          return reply({ code: 'PGRST000', message: 'Unsupported synthetic set mutation.' }, 400)
        }
        const previous = heads.get(mutation.observation_id)
        if (previous?.mutation_id === mutation.mutation_id) return reply({ outcome: 'replayed', mutation, head: previous })
        const row = exerciseSetLogRowSchema.parse({
          id: mutation.observation_id, workout_exercise_id: mutation.exercise_id,
          prescription_revision_status: 'active', set_number: mutation.set_number,
          actual_reps: null, actual_duration_seconds: null, actual_distance: null,
          actual_distance_unit: null, weight: null, weight_unit: 'lb', rpe: null,
          is_warmup_set: false, created_at: new Date().toISOString(), effort: null,
          ...mutation.values,
          mutation_revision: mutation.revision, last_mutation_id: mutation.mutation_id,
        })
        store.logSet(row)
        const ack: SetObservationAck = { outcome: 'applied', mutation, head: { revision: mutation.revision, mutation_id: mutation.mutation_id, cleared: false, row } }
        heads.set(mutation.observation_id, ack.head)
        setMutations.push(ack)
        return reply(ack)
      }
      if (['anchor_evidence', 'constraints_in_force', 'conditioning_history'].includes(name)) return reply([])
      // Completion's own bookkeeping: no anchors to store, and no favorite to credit.
      if (name === 'set_load_anchors') return reply([])
      if (name === 'record_favorite_completion') return reply({ outcome: 'not_a_favorite', favorite: null })
    }
    unexpected.push(`${request.method()} ${url.pathname}`)
    return reply({ code: 'PGRST000', message: 'Unexpected synthetic V4 request.' }, 503)
  }
  await page.route('**/rest/v1/**', handler)
  await page.route('**/auth/v1/**', handler)
  await page.addInitScript(({ owner, value }) => {
    if (localStorage.getItem('clear.auth.session') !== null) return
    localStorage.setItem('clear.auth.session', JSON.stringify({
      accessToken: value, refreshToken: 'synthetic-v4-refresh',
      expiresAt: Date.now() + 60 * 60 * 1000,
      user: { id: owner, email: 'synthetic-v4@example.invalid' },
    }))
  }, { owner: options.owner, value: token })
}
