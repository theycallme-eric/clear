/**
 * Workout V4 TASK-020 (#784) — AC-V4-020-01: the compatible fallback set,
 * rehearsed offline. The task's second check.
 *
 *   A documented compatible fallback set (then-current prompt, request/output
 *   contract and readers, client, policy and schema compatibility) is
 *   rehearsed offline: additive readers are applied before new shapes are
 *   emitted, unsupported clients are gated, disabling new composition and
 *   derivations restores the compatible baseline, and old and newly accepted
 *   workouts remain readable on rollback; V1/V3 historical files alone are not
 *   claimed to be that set.
 *
 * The set is `docs/specs/V4_FALLBACK_SET.md` / `src/state/v4-fallback-set.ts`:
 * the schema kept, the then-current functions (the V4 base commit, prompt
 * 5.4.0) redeployed, and this build's client with every reader kept and its
 * release switch set to `fallback`.
 *
 * How it is rehearsed: the then-current release is not described, it is run.
 * `v4-then-current-release.ts` reads the V4 base commit out of git and this
 * file imports its own functions, schemas, readers, schema reader and
 * composition lane. The V4 side is the shipped code: `composition-lane.ts`
 * (the `generate-workout` pipeline with recorded model replies over the
 * committed seed), the real clients built by `releaseClients`, and the
 * transcribed `persist_session` / reconstruction of migration 31
 * (`session-double.ts`). A global `fetch` guard fails the file if anything
 * reaches a network: no provider, backend or deployed function is called, and
 * nothing is metered.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { GenerationInput } from './generation'
import { releaseClients } from '../app/auth-client'
import { createEdgeFunction, type VerifyToken } from '../../supabase/functions/_shared/envelope.ts'
import { OUTPUT_CONTRACT } from '../../supabase/functions/_shared/prompt.ts'
import { readSchema } from '../../scripts/gen-types/schema.mjs'
import { ErrorCode, createError, err, ok } from '../state/errors'
import { favoriteDraft, restore } from '../state/favorites'
import { persistedPreparationGuide } from '../state/preparation-guide'
import { sessionDetail } from '../state/session-detail'
import {
  CONTRACT_VERSION,
  GENERATION_SINGLE_ATTEMPT_ACCEPT,
  GENERATION_V4_ACCEPT,
  GENERATION_V4_SINGLE_ATTEMPT_ACCEPT,
  V4_CONTRACT_VERSION,
  generationAccept,
  generationRequestSchema,
  generationSuccessSchema,
  v4ShapesIn,
  type GenerationRequest,
  type SavedWorkoutRow,
  type SessionAcceptance,
  type SessionSnapshot,
} from '../state/schemas'
import { acceptTargets, NO_TARGETS, preparedTargets } from '../state/v4-accepted-target'
import { readPreparationGuide, readRequestMeaning, requestMeaningOf } from '../state/v4-contracts'
import {
  RETAINED_MIGRATIONS,
  THEN_CURRENT_RELEASE,
  V4_CLIENT_RELEASE,
  v4ClientWiring,
} from '../state/v4-fallback-set'
import { LOAD_RANGE_RULE } from '../state/v4-load-range'
import { createFakeAuthClient, fakeSession } from '../test/auth-double'
import {
  LANE_USER_ID,
  completion,
  createCompositionLane,
} from '../test/generation-reliability/composition-lane'
import { seededCatalog } from '../test/seed-catalog'
import { createSessionDouble, type SessionDouble } from '../test/session-double'
import {
  INTENSITY_DATE,
  INTENSITY_LANE,
  higherDemandWorkout,
  intensityContexts,
  intensityRequest,
} from '../test/v4-intensity-fixtures'
import { RANGE } from '../test/v4-range-fixtures'
import {
  REPO_ROOT,
  checkoutThenCurrentRelease,
  git,
  gitShow,
  type ThenCurrentRelease,
} from '../test/v4-then-current-release'

// ─────────────────────────────────────────────────────────────────────────────
// Offline, and the then-current release on disk
// ─────────────────────────────────────────────────────────────────────────────

const realFetch = globalThis.fetch
const reachedNetwork: string[] = []

/** The then-current modules this file runs, typed by the V4 modules they share a shape with. */
interface ThenCurrent {
  readonly release: ThenCurrentRelease
  readonly schemas: typeof import('../state/schemas')
  readonly prompt: typeof import('../../supabase/functions/_shared/prompt.ts')
  readonly envelope: typeof import('../../supabase/functions/_shared/envelope.ts')
  readonly generate: typeof import('../../supabase/functions/_shared/generate.ts')
  readonly lane: typeof import('../test/generation-reliability/composition-lane')
  readonly preparation: typeof import('../state/preparation-guide')
  readonly review: typeof import('../state/review')
  readonly favorites: typeof import('../state/favorites')
  readonly schemaReader: typeof import('../../scripts/gen-types/schema.mjs')
}

let then: ThenCurrent

beforeAll(async () => {
  globalThis.fetch = (async (input: unknown) => {
    reachedNetwork.push(String(input))
    throw new Error(`V4 TASK-020's offline rehearsal reached the network: ${String(input)}`)
  }) as typeof globalThis.fetch

  const release = checkoutThenCurrentRelease()
  then = {
    release,
    schemas: await release.load('src/state/schemas.ts'),
    prompt: await release.load('supabase/functions/_shared/prompt.ts'),
    envelope: await release.load('supabase/functions/_shared/envelope.ts'),
    generate: await release.load('supabase/functions/_shared/generate.ts'),
    lane: await release.load('src/test/generation-reliability/composition-lane.ts'),
    preparation: await release.load('src/state/preparation-guide.ts'),
    review: await release.load('src/state/review.ts'),
    favorites: await release.load('src/state/favorites.ts'),
    schemaReader: await release.load('scripts/gen-types/schema.mjs'),
  }
}, 60_000)

afterAll(() => {
  then?.release.dispose()
  globalThis.fetch = realFetch
  // Nothing in this file may have tried the network, caught or not.
  expect(reachedNetwork).toEqual([])
})

const read = (path: string) => readFileSync(resolve(REPO_ROOT, path), 'utf8')
const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')

// ─────────────────────────────────────────────────────────────────────────────
// The fallback client, the V4 client and the functions behind them
// ─────────────────────────────────────────────────────────────────────────────

const PROJECT = 'https://clear.test'
const ACCESS_TOKEN = 'lane-access-token'

const json = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })

type FunctionHandler = (request: Request) => Promise<Response>

interface Seen {
  readonly method: string
  readonly path: string
  readonly accept: string | null
}

/** The athlete's signed-in session, as `AuthProvider` holds it. */
const athlete = () =>
  createFakeAuthClient({
    settled: {
      type: 'INITIAL_SESSION',
      session: fakeSession({ accessToken: ACCESS_TOKEN, user: { id: LANE_USER_ID, email: 'fallback@example.test' } }),
    },
  })

/** The retained schema's saving and reading functions (migration 31's `persist_session`, transcribed). */
const retainedSchema = () =>
  createSessionDouble({
    url: PROJECT,
    anonKey: 'anon',
    users: { [ACCESS_TOKEN]: LANE_USER_ID },
    exerciseIds: seededCatalog().map((exercise) => exercise.id),
  })

/**
 * The app's transport for one rehearsal: the two AI functions are whatever
 * the rehearsal deploys; PostgREST is the retained schema. Every request is
 * recorded with the reader it named.
 */
function transport(sessions: SessionDouble, functions: Record<string, FunctionHandler>) {
  const seen: Seen[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    seen.push({ method: request.method, path: url.pathname, accept: request.headers.get('accept') })
    const fn = /^\/functions\/v1\/([a-z-]+)$/.exec(url.pathname)
    if (fn !== null) {
      const handler = functions[fn[1]]
      if (handler === undefined) throw new Error(`no ${fn[1]} is deployed in this rehearsal`)
      return handler(request)
    }
    if (url.pathname.startsWith('/rest/v1/')) return sessions.fetch(input, init)
    throw new Error(`the rehearsal's transport was asked for ${request.url}`)
  }) as typeof globalThis.fetch
  return { fetch, seen }
}

/** The clients a release wires, over the rehearsal's transport. */
function clientsFor(release: 'v4' | 'fallback', fetch: typeof globalThis.fetch) {
  return releaseClients(release, athlete(), { url: PROJECT, anonKey: 'anon', fetch })
}

const REQUEST_ID = 'req_task020_fallback'

/** Generate as the app does: the client mints the id and the day. */
function generationInput(request: GenerationRequest): GenerationInput {
  return Object.fromEntries(
    Object.entries(request).filter(([key]) => key !== 'request_id' && key !== 'date'),
  ) as GenerationInput
}

/**
 * The then-current `generate-workout`: the base commit's own pipeline, with a
 * recorded reply, answering the request the client actually sent. The base lane
 * names its caller's capability itself, so the client must have named one the
 * then-current function knows — anything else fails here.
 */
function thenCurrentGenerate(lane: ReturnType<ThenCurrent['lane']['createCompositionLane']>): FunctionHandler {
  return async (request) => {
    const accept = request.headers.get('accept')
    expect([then.schemas.GENERATION_ERROR_ACCEPT, then.schemas.GENERATION_SINGLE_ATTEMPT_ACCEPT]).toContain(accept)
    const body = (await request.json()) as GenerationRequest
    const answer = await lane.generate(body, accept === then.schemas.GENERATION_SINGLE_ATTEMPT_ACCEPT ? 1 : undefined)
    return json(answer.body, answer.status)
  }
}

/** The V4 `generate-workout` (shipped pipeline), forwarding the reader the client named. */
function v4Generate(lane: ReturnType<typeof createCompositionLane>): FunctionHandler {
  return async (request) => {
    const accept = request.headers.get('accept') ?? undefined
    const body = (await request.json()) as GenerationRequest
    const singleAttempt = accept === GENERATION_SINGLE_ATTEMPT_ACCEPT || accept === GENERATION_V4_SINGLE_ATTEMPT_ACCEPT
    const answer = await lane.generate(body, singleAttempt ? 1 : undefined, accept)
    return json(answer.body, answer.status)
  }
}

/** The configuration the V4 setup defaults leave: Balanced's six pools, a Home gym. */
const thenCurrentConfiguration = () => ({
  enabledSections: ['warmup', 'primary_lift', 'accessory', 'core', 'conditioning', 'cooldown'],
  equipment: INTENSITY_LANE.equipment,
})

/** One Generate by the fallback client (`releaseClients('fallback')`) on the then-current functions. */
async function thenCurrentGeneration() {
  const lane = then.lane.createCompositionLane(thenCurrentConfiguration(), [then.lane.completion(higherDemandWorkout())])
  const sessions = retainedSchema()
  const app = transport(sessions, { 'generate-workout': thenCurrentGenerate(lane) })
  const clients = clientsFor('fallback', app.fetch)
  const generated = await clients.generation.generate(generationInput(intensityRequest(9)))
  if (!generated.ok) throw new Error(`then-current generation failed: ${JSON.stringify(generated.error)}`)
  return { lane, sessions, app, clients, acceptance: generated.value.acceptance }
}

/** One Generate on the V4 functions with the reader `accept` names. */
async function v4Generation(accept: string, attemptLimit?: 1) {
  const lane = createCompositionLane(INTENSITY_LANE, [completion(higherDemandWorkout())])
  const answer = await lane.generate(intensityRequest(9), attemptLimit, accept)
  expect(answer.status, JSON.stringify(answer.body).slice(0, 400)).toBe(200)
  return { lane, body: answer.body, acceptance: generationSuccessSchema.parse(answer.body).acceptance }
}

const allowAll: VerifyToken = async () => ok({ id: LANE_USER_ID })

/** The then-current envelope mounted around a handler, as its `index.ts` mounts it. */
function thenCurrentEnvelope(route: 'generate-workout' | 'generate-section', schema: unknown, handle: () => unknown) {
  return then.envelope.createEdgeFunction({
    route,
    schema: schema as never,
    verifyToken: allowAll as never,
    sink: { write() {} },
    handle: handle as never,
  }) as FunctionHandler
}

// ─────────────────────────────────────────────────────────────────────────────
// The documented set
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-020-01 the documented set names the then-current release, not V1/V3 historical files', () => {
  it('identifies the then-current functions by the V4 base commit, prompt 5.4.0 and contract 4.2.0', () => {
    const baseline = JSON.parse(read('scripts/v4/v4-baseline.json')) as {
      base: { commit: string }
      generateWorkoutContract: { versions: { promptVersion: string; contractVersion: string } }
    }
    expect(THEN_CURRENT_RELEASE.commit).toBe(baseline.base.commit)
    expect(THEN_CURRENT_RELEASE.promptVersion).toBe(baseline.generateWorkoutContract.versions.promptVersion)
    expect(THEN_CURRENT_RELEASE.contractVersion).toBe(baseline.generateWorkoutContract.versions.contractVersion)
    // The commit this build was built on, byte for byte.
    expect(() => git('merge-base', '--is-ancestor', THEN_CURRENT_RELEASE.commit, 'HEAD')).not.toThrow()
    expect(then.prompt.PROMPT_VERSION).toBe('5.4.0')
    expect(then.schemas.CONTRACT_VERSION).toBe('4.2.0')
    expect(sha256(gitShow(THEN_CURRENT_RELEASE.commit, 'supabase/functions/_shared/prompt.ts'))).toBe(
      THEN_CURRENT_RELEASE.promptSourceSha256,
    )
    for (const fn of THEN_CURRENT_RELEASE.functions) {
      expect(gitShow(THEN_CURRENT_RELEASE.commit, `supabase/functions/${fn}/index.ts`).toString('utf8')).toContain(
        `route: '${fn}'`,
      )
    }
    // This build ships V4; the set's client is the same build with the switch set to `fallback`.
    expect(V4_CLIENT_RELEASE).toBe('v4')
    expect(read('src/app/auth-client.ts')).toContain('...releaseClients(V4_CLIENT_RELEASE, auth, config.value)')
  })

  it('documents every component, the procedure and the release order, and claims no V1/V3 file as the set', () => {
    const doc = read('docs/specs/V4_FALLBACK_SET.md')
    for (const heading of [
      '## 2. Schema',
      '## 3. Prompt and composition policy',
      '## 4. Request/output contract',
      '## 5. Readers and client',
      '## 6. Derived policy',
      '## 7. Release order',
      '## 8. Rollback procedure',
      '## 9. Offline rehearsal',
    ]) expect(doc, heading).toContain(heading)
    for (const fact of [
      THEN_CURRENT_RELEASE.commit,
      THEN_CURRENT_RELEASE.promptSourceSha256,
      '5.4.0',
      '4.2.0',
      ...RETAINED_MIGRATIONS,
      "V4_CLIENT_RELEASE = 'fallback'",
      'src/data/v4-fallback-set.test.ts',
    ]) expect(doc, fact).toContain(fact)
    expect(doc).toMatch(/V1\/V3 historical (prompt )?(files|sources)[^.]*are\s+not\s+(the|this)\s+(fallback\s+)?set/i)
    // No historical fallback copy is listed as a component.
    expect(doc).not.toMatch(/fallback-v1|fallback-current-2026-10-24|release-handoff/)
    // TASK-002's rollback note now points at the assembled set.
    expect(read('docs/specs/V4_ADDITIVE_CONTRACTS.md')).toContain('V4_FALLBACK_SET.md')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Schema compatibility
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-020-01 schema compatibility: migrations 31 and 32 stay, and everything the then-current release uses is unchanged', () => {
  it('appends the two retained V4 migrations then the HYROX catalog extension and edits no earlier one', () => {
    const base = git('ls-tree', '--name-only', `${THEN_CURRENT_RELEASE.commit}:supabase/migrations`).split('\n')
    const current = readdirSync(resolve(REPO_ROOT, 'supabase/migrations')).filter((file) => file.endsWith('.sql')).sort()
    expect(current).toEqual([
      ...base.filter((file) => file.endsWith('.sql')),
      ...RETAINED_MIGRATIONS,
      '20261222000033_hyrox_movements.sql',
      '20261222000034_hyrox_track.sql',
      '20261222000035_hyrox_activity.sql',
      '20261223000036_hyrox_summary.sql',
      '20261223000037_hyrox_strength.sql',
      '20261223000038_body_weights.sql',
    ])
    for (const file of base.filter((name) => name.endsWith('.sql'))) {
      expect(sha256(read(`supabase/migrations/${file}`)), file).toBe(
        sha256(gitShow(THEN_CURRENT_RELEASE.commit, `supabase/migrations/${file}`).toString('utf8')),
      )
    }
  })

  it('keeps every then-current enum value, table column, view and function signature; adds only nullable columns', () => {
    // The then-current schema reader, reading the then-current migrations.
    expect(then.schemaReader.MIGRATIONS_DIR.startsWith(then.release.root)).toBe(true)
    const before = then.schemaReader.readSchema()
    const after = readSchema()

    const byName = <T extends { readonly name: string }>(list: readonly T[]) => new Map(list.map((item) => [item.name, item]))
    const enums = byName(after.enums)
    for (const { name, values } of before.enums) {
      expect(enums.get(name)?.values, `enum ${name}`).toEqual(expect.arrayContaining(values))
    }
    const tables = byName(after.tables)
    const added: string[] = []
    for (const table of before.tables) {
      const columns = tables.get(table.name)?.columns ?? []
      for (const column of table.columns) {
        expect(columns.find((candidate) => candidate.name === column.name), `${table.name}.${column.name}`).toEqual(column)
      }
      for (const column of columns.filter((candidate) => !table.columns.some((old) => old.name === candidate.name))) {
        added.push(`${table.name}.${column.name}`)
        // Additive: a then-current writer that never names it stores NULL.
        expect(column, `${table.name}.${column.name}`).toMatchObject({ nullable: true, hasDefault: false })
      }
    }
    expect(added.sort()).toEqual([
      'profiles.program_defaults_version',
      'workout_exercises.load_range',
      'workout_exercises.load_recommendation',
      'workout_sections.preparation_guide',
      'workout_sessions.request_meaning',
    ])
    for (const view of before.views) expect(after.views, view).toContain(view)
    const functions = byName(after.functions)
    for (const fn of before.functions) expect(functions.get(fn.name), `function ${fn.name}`).toEqual(fn)
    const known = new Set(before.tables.map((table) => table.name))
    expect(after.tables.map((table) => table.name).filter((name) => !known.has(name))).toEqual([
      'body_weights', 'hyrox_activities', 'hyrox_activity_mutations', 'hyrox_tracks', 'training_contexts',
    ])
    const knownFunctions = new Set(before.functions.map((fn) => fn.name))
    expect(after.functions.map((fn) => fn.name).filter((name) => !knownFunctions.has(name)).sort()).toEqual([
      'apply_training_context_refresh',
      'complete_session_with_context',
      'complete_setup',
      'extract_hyrox_strength',
      'extract_hyrox_summary',
      'guard_hyrox_actual',
      'guard_hyrox_track',
      'mutate_hyrox_activity',
      'mutate_set_observation_with_context',
      'protect_hyrox_credits',
      'read_body_weights',
      'save_body_weight',
    ])
  })

  it('reads a V4 setup profile through the then-current generation reader as an unknown Experience, never a refusal', async () => {
    // `complete_setup` writes no Experience; the then-current function omits it.
    const db = then.generate.createGenerationDatabase({
      url: PROJECT,
      anonKey: 'anon',
      accessToken: ACCESS_TOKEN,
      fetch: (async () => json([{ experience_level: null }])) as typeof globalThis.fetch,
    }) as unknown as { experience(userId: string): Promise<{ ok: boolean; value?: unknown }> }
    expect(await db.experience(LANE_USER_ID)).toEqual({ ok: true, value: null })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Readers before shapes
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-020-01 additive readers are applied before new shapes are emitted', () => {
  it('emits a saved guide or a request meaning only to a client naming the 4.3.0 reader, and that reader reads each one', async () => {
    for (const [accept, limit] of [[GENERATION_V4_ACCEPT, undefined], [GENERATION_V4_SINGLE_ATTEMPT_ACCEPT, 1]] as const) {
      const { acceptance } = await v4Generation(accept, limit)
      expect(v4ShapesIn(acceptance), accept).toEqual(['preparation_guide', 'request_meaning'])
      expect(acceptance.contract_version).toBe(V4_CONTRACT_VERSION)
      const guides = acceptance.workout.sections.filter((section) => section.preparation_guide !== undefined)
      expect(guides.map((section) => section.section_type)).toEqual(['warmup', 'cooldown'])
      for (const section of guides) {
        expect(section.blocks).toEqual([])
        expect(readPreparationGuide(section.preparation_guide).status).toBe('ready')
      }
      expect(readRequestMeaning(acceptance.request_meaning).status).toBe('ready')
    }
  })

  it('sends every other reader the exact then-current 4.2.0 acceptance, which the then-current client parses strictly', async () => {
    for (const accept of [
      then.schemas.GENERATION_ERROR_ACCEPT,
      then.schemas.GENERATION_SINGLE_ATTEMPT_ACCEPT,
      'application/json',
    ]) {
      const { body, acceptance } = await v4Generation(accept, accept === then.schemas.GENERATION_SINGLE_ATTEMPT_ACCEPT ? 1 : undefined)
      expect(v4ShapesIn(acceptance), accept).toEqual([])
      expect(acceptance.contract_version).toBe(CONTRACT_VERSION)
      expect(then.schemas.generationSuccessSchema.safeParse(body).success, accept).toBe(true)
    }
  })

  it('unlocks them only with the 4.3.0 capability: the V4 client names it, the fallback client names exactly the then-current one', () => {
    expect(generationAccept(GENERATION_V4_ACCEPT).readerContract).toBe(V4_CONTRACT_VERSION)
    expect(v4ClientWiring('v4')).toEqual({ accept: GENERATION_V4_ACCEPT, refreshesPreparedContext: true, readsPreparedTargets: true })
    expect(v4ClientWiring('fallback')).toEqual({
      accept: then.schemas.GENERATION_ERROR_ACCEPT,
      refreshesPreparedContext: false,
      readsPreparedTargets: false,
    })
    expect(generationAccept(v4ClientWiring('fallback').accept).readerContract).toBe('4.2.0')
    // The release order that keeps readers first.
    expect(read('docs/specs/V4_FALLBACK_SET.md')).toMatch(/migrations 31 and 32 → (the )?functions → (the )?client/)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Unsupported clients
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-020-01 unsupported clients are gated', () => {
  it('refuses, with a typed error the then-current client reads, a V4 shape that slips through to it', async () => {
    const { acceptance } = await v4Generation(GENERATION_V4_ACCEPT)
    const slipped = createEdgeFunction({
      route: 'generate-workout',
      schema: generationRequestSchema,
      verifyToken: allowAll,
      sink: { write() {} },
      handle: () => ok({ acceptance }),
    })
    const post = (accept: string) =>
      slipped(new Request(`${PROJECT}/functions/v1/generate-workout`, {
        method: 'POST',
        headers: { Accept: accept, Authorization: `Bearer ${ACCESS_TOKEN}`, 'Content-Type': 'application/json', 'x-request-id': REQUEST_ID },
        body: JSON.stringify(intensityRequest(9)),
      }))

    const old = await post(then.schemas.GENERATION_ERROR_ACCEPT)
    const refusal = (await old.json()) as Record<string, unknown>
    expect(old.status).toBe(500)
    expect(refusal).toMatchObject({ code: ErrorCode.GENERATION_FAILED, requestId: REQUEST_ID })
    expect(refusal).not.toHaveProperty('acceptance')
    expect(then.schemas.errorResponseSchema.safeParse(refusal).success).toBe(true)
    expect(then.schemas.generationResponseSchema.safeParse(refusal).success).toBe(true)

    // The reader that reads it receives it.
    expect((await post(GENERATION_V4_ACCEPT)).status).toBe(200)
  })

  it('V4 functions send the fallback client (rolled back first) only the 4.2.0 acceptance', async () => {
    const lane = createCompositionLane(INTENSITY_LANE, [completion(higherDemandWorkout())])
    const app = transport(retainedSchema(), { 'generate-workout': v4Generate(lane) })
    const generated = await clientsFor('fallback', app.fetch).generation.generate(generationInput(intensityRequest(9)))
    if (!generated.ok) throw new Error(JSON.stringify(generated.error))
    expect(app.seen.map((entry) => entry.accept)).toEqual([then.schemas.GENERATION_ERROR_ACCEPT])
    expect(v4ShapesIn(generated.value.acceptance)).toEqual([])
    expect(generated.value.acceptance.contract_version).toBe(CONTRACT_VERSION)
    expect(then.schemas.generationSuccessSchema.safeParse(generated.value).success).toBe(true)
  })

  it('then-current functions read the V4 client as a 4.2.0 reader: a 4.2.0 workout and typed errors, both parsed', async () => {
    const { acceptance: baseline } = await thenCurrentGeneration()
    let answer: () => unknown = () => ok({ acceptance: baseline })
    const handler = thenCurrentEnvelope('generate-workout', then.schemas.generationRequestSchema, () => answer())
    const app = transport(retainedSchema(), { 'generate-workout': handler })
    const v4 = clientsFor('v4', app.fetch).generation

    const success = await v4.generate(generationInput(intensityRequest(9)))
    expect(app.seen.at(-1)?.accept).toBe(GENERATION_V4_ACCEPT)
    expect(success.ok && v4ShapesIn(success.value.acceptance)).toEqual([])
    expect(success.ok && success.value.acceptance.prompt_version).toBe('5.4.0')

    answer = () =>
      err(createError(ErrorCode.GENERATION_FAILED, {
        details: { generationCode: 'generation.upstream', retryable: false },
      }))
    const failure = await v4.generate(generationInput(intensityRequest(9)))
    expect(failure.ok).toBe(false)
    expect(!failure.ok && failure.error.code).toBe(ErrorCode.GENERATION_FAILED)

    // What the transitional window costs: the then-current function states the
    // terminal retry restriction only to its own capability; to the unknown V4
    // one a terminal upstream failure reads as exhausted, with no restriction.
    const refusalFor = async (accept: string) =>
      (await handler(new Request(`${PROJECT}/functions/v1/generate-workout`, {
        method: 'POST',
        headers: { Accept: accept, Authorization: `Bearer ${ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...intensityRequest(9), request_id: REQUEST_ID }),
      }))).json() as Promise<Record<string, unknown>>
    expect(await refusalFor(then.schemas.GENERATION_ERROR_ACCEPT)).toMatchObject({ failure: 'generation.upstream', retryable: false })
    const unknown = await refusalFor(GENERATION_V4_ACCEPT)
    expect(unknown).toMatchObject({ code: ErrorCode.GENERATION_FAILED, failure: 'generation.exhausted' })
    expect(unknown).not.toHaveProperty('retryable')
  })

  it('then-current generate-section refuses the V4 section regeneration at its request schema, before any model call', async () => {
    const { acceptance } = await v4Generation(GENERATION_V4_ACCEPT)
    let handled = 0
    const handler = thenCurrentEnvelope('generate-section', then.schemas.swapRequestSchema, () => {
      handled += 1
      return ok({})
    })
    const app = transport(retainedSchema(), { 'generate-section': handler })
    const regenerated = await clientsFor('v4', app.fetch).generation.regenerateSection({ acceptance, section_index: 2 })
    expect(regenerated.ok).toBe(false)
    expect(!regenerated.ok && regenerated.error.code).toBe(ErrorCode.VALIDATION_CONSTRAINT)
    expect(handled).toBe(0)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Disabling new composition and derivations
// ─────────────────────────────────────────────────────────────────────────────

describe('AC-V4-020-01 disabling new composition and derivations restores the compatible baseline', () => {
  it('composes under the then-current prompt and policy for the fallback client, with no V4 input or shape', async () => {
    const { lane, app, acceptance } = await thenCurrentGeneration()

    // The client named exactly the then-current reader; the request is the then-current request.
    const sent = app.seen.filter((entry) => entry.path === '/functions/v1/generate-workout')
    expect(sent.map((entry) => entry.accept)).toEqual([then.schemas.GENERATION_ERROR_ACCEPT])
    expect(Object.keys(then.schemas.generationRequestSchema.shape).sort()).toEqual(
      Object.keys(generationRequestSchema.shape).sort(),
    )
    expect(then.schemas.generationRequestSchema.safeParse({ ...intensityRequest(9), request_id: REQUEST_ID }).success).toBe(true)

    // Then-current composition: its prompt, none of V4's composition or context.
    const [call] = lane.providerCalls()
    expect(lane.providerCalls()).toHaveLength(1)
    expect(call.system).toBe(then.prompt.SYSTEM_PROMPT)
    for (const v4Only of ['BALANCED COMPOSITION', 'PREPARED CONTEXT', 'conditioning_directive']) {
      expect(call.system + call.user, v4Only).not.toContain(v4Only)
    }
    expect(lane.databaseRequests().map((request) => request.path)).not.toContain('/training_contexts')
    // The output contract the model answers is one shape on both sides: the
    // same keys in the same order, and every value V4's offers is one the
    // then-current contract offers. (It was the same bytes until prompt 5.10.0
    // narrowed V4's wording: modality reps|time; distance_unit, overview and
    // section_notes null.)
    const lines = (contract: string) =>
      [...contract.matchAll(/^\s*"(\w+)": "([^"]*)"/gm)].map(([, key, value]) => ({
        key,
        offered: value.split(' — ')[0].split('|').map((alternative) => alternative.trim()),
      }))
    const v4Lines = lines(OUTPUT_CONTRACT)
    const thenLines = lines(then.prompt.OUTPUT_CONTRACT)
    expect(v4Lines.map((line) => line.key)).toEqual(thenLines.map((line) => line.key))
    v4Lines.forEach(({ key, offered }, index) => {
      for (const value of offered) expect(thenLines[index].offered, key).toContain(value)
    })
    expect(then.prompt.CONTRACT_VERSION).toBe(CONTRACT_VERSION)

    expect(acceptance).toMatchObject({ prompt_version: '5.4.0', contract_version: '4.2.0' })
    expect(v4ShapesIn(acceptance)).toEqual([])
    expect(then.schemas.sessionAcceptanceSchema.safeParse(acceptance).success).toBe(true)
  })

  it('computes no prepared context and reads no prepared target in the fallback client; Start saves the 4.2.0 baseline', async () => {
    const { sessions, app, clients, acceptance } = await thenCurrentGeneration()

    // Review: no records read, so nothing is suggested and the acceptance is unchanged.
    const records = await clients.workout.trainingContexts.movements(LANE_USER_ID)
    expect(records).toEqual({ ok: true, value: [] })
    const targets = preparedTargets({ acceptance, contexts: records.ok ? records.value : [], weightUnit: 'lb' })
    expect(targets).toBe(NO_TARGETS)
    expect(acceptTargets(acceptance, targets, new Map())).toBe(acceptance)

    // Start, then Finish.
    const saved = await clients.workout.sessions.accept(LANE_USER_ID, acceptance)
    if (!saved.ok) throw new Error(JSON.stringify(saved.error))
    const id = saved.value.session.id
    expect((await clients.workout.sessions.start(id)).ok).toBe(true)
    expect((await clients.workout.sessions.complete(id)).ok).toBe(true)

    // Finish completes through the then-current function; the anchor and favorite follow-ups are as before.
    const fns = sessions.calls().map((call) => call.fn)
    expect(fns.slice(0, 3)).toEqual(['persist_session', 'start_session', 'complete_session'])
    expect(fns).not.toContain('complete_session_with_context')
    expect(app.seen.map((entry) => entry.path)).not.toContainEqual(expect.stringMatching(/training_contexts|_with_context/))
    const store = sessions.store()
    expect(store.sessions[0]).not.toHaveProperty('request_meaning')
    for (const section of store.sections) expect(section).not.toHaveProperty('preparation_guide')
    for (const exercise of store.exercises) {
      expect(exercise).not.toHaveProperty('load_range')
      expect(exercise).not.toHaveProperty('load_recommendation')
    }
    // Ranges stay switched off (owner decision 4) in every release.
    expect(LOAD_RANGE_RULE).toBeNull()
  })

  it('differs from the V4 client in exactly those derivations', async () => {
    const sessions = retainedSchema()
    const app = transport(sessions, {})
    const v4 = clientsFor('v4', app.fetch).workout
    const fallback = clientsFor('fallback', app.fetch).workout

    await v4.trainingContexts.movements(LANE_USER_ID)
    expect(app.seen.map((entry) => entry.path)).toContain('/rest/v1/training_contexts')
    app.seen.length = 0
    await fallback.trainingContexts.movements(LANE_USER_ID)
    expect(app.seen).toEqual([])
    // Every other client is the same object shape in both releases.
    expect(Object.keys(fallback).sort()).toEqual(Object.keys(v4).sort())
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Readable on rollback
// ─────────────────────────────────────────────────────────────────────────────

/** A workout accepted under V4: saved guides, request meaning, accepted targets and one range. */
async function v4Accepted(): Promise<SessionAcceptance> {
  const { acceptance } = await v4Generation(GENERATION_V4_ACCEPT)
  const targets = preparedTargets({ acceptance, contexts: intensityContexts(), weightUnit: 'lb' })
  const accepted = acceptTargets(acceptance, targets, new Map())
  // A conditioning range as TASK-002 stores it (no producer emits one while the rule is unset).
  const sections = accepted.workout.sections.map((section) =>
    section.section_type !== 'conditioning'
      ? section
      : {
          ...section,
          blocks: section.blocks.map((block) => ({
            ...block,
            exercises: block.exercises.map((exercise) =>
              exercise.exercise_id === 'farmers-carry' ? { ...exercise, load_type: 'none' as const, load_value: null, load_range: RANGE } : exercise,
            ),
          })),
        },
  )
  return { ...accepted, workout: { ...accepted.workout, sections } }
}

/** Both workouts saved into the retained schema, the then-current one by the fallback client. */
async function savedWorkouts() {
  const old = await thenCurrentGeneration()
  const sessions = retainedSchema()
  const app = transport(sessions, {})
  const fallback = clientsFor('fallback', app.fetch).workout
  const v4 = clientsFor('v4', app.fetch).workout

  const oldSaved = await fallback.sessions.accept(LANE_USER_ID, old.acceptance)
  if (!oldSaved.ok) throw new Error(JSON.stringify(oldSaved.error))
  // The V4 workout was accepted before the rollback, by the V4 client.
  const newSaved = await v4.sessions.accept(LANE_USER_ID, await v4Accepted())
  if (!newSaved.ok) throw new Error(JSON.stringify(newSaved.error))

  /** What the retained schema answers, before any client parses it. */
  const raw = async (fn: string, sessionId: string) =>
    (await sessions.fetch(`${PROJECT}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: 'anon', Authorization: `Bearer ${ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_session_id: sessionId }),
    })).json() as Promise<unknown>

  return { fallback, raw, oldId: oldSaved.value.session.id, newId: newSaved.value.session.id }
}

const sectionOf = (snapshot: SessionSnapshot, type: string) => {
  const entry = snapshot.sections.find((candidate) => candidate.section.section_type === type)
  if (entry === undefined) throw new Error(`no ${type} section`)
  return entry
}

const savedFavorite = (draft: ReturnType<typeof favoriteDraft>): SavedWorkoutRow => {
  if (!draft.ok) throw new Error(JSON.stringify(draft.error))
  return {
    ...draft.value,
    id: '00000000-0000-4000-8000-0000000f0001',
    user_id: LANE_USER_ID,
    created_at: '2026-12-07T18:00:00.000Z',
    updated_at: '2026-12-07T18:00:00.000Z',
    times_completed: 0,
    last_completed_at: null,
  }
}

describe('AC-V4-020-01 old and newly accepted workouts remain readable on rollback', () => {
  it('the fallback client reads the then-current workout and the V4 workout — guides, targets, range, meaning — as V4 does', async () => {
    const { fallback, oldId, newId } = await savedWorkouts()

    const fresh = await fallback.sessions.snapshot(newId)
    const generated = await fallback.sessions.asGenerated(newId)
    if (!fresh.ok || !generated.ok) throw new Error('the V4 workout did not read back')
    // The saved guides, with the anchor rehearsal last.
    const warmup = persistedPreparationGuide(sectionOf(fresh.value, 'warmup'))
    expect(warmup.ok && warmup.value?.movements.map((movement) => movement.name)).toEqual(['cat cow', 'leg swings', 'rdl rehearsal'])
    const cooldown = persistedPreparationGuide(sectionOf(fresh.value, 'cooldown'))
    expect(cooldown.ok && cooldown.value?.movementCount).toBe(2)
    // Accepted targets and the range, in the target row.
    const detail = sessionDetail(generated.value, { weightUnit: 'lb' })
    const targets = detail.sections.flatMap((section) => section.blocks.flatMap((block) => block.exercises.map((exercise) => exercise.target)))
    expect(targets).toContain('50 lb per hand')
    expect(targets).toContain('20–25 lb per hand')
    expect(requestMeaningOf(generated.value.session).kind).toBe('v4')
    // The favorite saved from it is a 4.3.0 snapshot this client restores.
    const favorite = savedFavorite(favoriteDraft(generated.value))
    expect(favorite.snapshot_contract_version).toBe(V4_CONTRACT_VERSION)
    const restored = restore(favorite, INTENSITY_DATE as never)
    expect(restored.ok && v4ShapesIn(restored.value)).toEqual(['preparation_guide', 'load_range', 'load_recommendation', 'request_meaning'])

    const old = await fallback.sessions.snapshot(oldId)
    const oldGenerated = await fallback.sessions.asGenerated(oldId)
    if (!old.ok || !oldGenerated.ok) throw new Error('the then-current workout did not read back')
    const oldWarmup = persistedPreparationGuide(sectionOf(old.value, 'warmup'))
    expect(oldWarmup.ok && oldWarmup.value?.movements.map((movement) => movement.name)).toEqual(['cat cow', 'leg swings'])
    expect(requestMeaningOf(oldGenerated.value.session).kind).toBe('legacy')
    const oldFavorite = savedFavorite(favoriteDraft(oldGenerated.value))
    expect(oldFavorite.snapshot_contract_version).toBe(CONTRACT_VERSION)
    expect(restore(oldFavorite, INTENSITY_DATE as never).ok).toBe(true)
  })

  it('the then-current readers parse both, but read a saved guide as a section with nothing in it — why the set keeps the V4 readers', async () => {
    const { fallback, raw, oldId, newId } = await savedWorkouts()

    for (const id of [oldId, newId]) {
      expect(then.schemas.sessionSnapshotSchema.safeParse(await raw('session_snapshot', id)).success).toBe(true)
      expect(then.schemas.sessionReconstructionSchema.safeParse(await raw('session_as_generated', id)).success).toBe(true)
    }

    const snapshot = then.schemas.sessionSnapshotSchema.parse(await raw('session_snapshot', newId)) as SessionSnapshot
    // The then-current reader finds no guide in the V4 Warm-up: an old reader cannot read the new guide contract.
    expect(then.preparation.persistedPreparationGuide(sectionOf(snapshot, 'warmup'))).toEqual({ ok: true, value: null })
    // A range reads as no number (never a midpoint); an accepted target as its single number.
    const rows = snapshot.sections.flatMap((entry) => entry.blocks.flatMap((block) => block.exercises.map(({ exercise }) => exercise)))
    const carry = rows.find((row) => row.exercise_id === 'farmers-carry')
    const anchor = rows.find((row) => row.exercise_id === 'rdl')
    expect(then.review.loadText(carry!.load_type!, carry!.load_value, 'lb')).toBeNull()
    expect(then.review.loadText(anchor!.load_type!, anchor!.load_value, 'lb')).toBe('50 lb')

    // A V4 favorite answers the then-current "saved before a change" refusal; a 4.2.0 one restores.
    const generated = await fallback.sessions.asGenerated(newId)
    const oldGenerated = await fallback.sessions.asGenerated(oldId)
    if (!generated.ok || !oldGenerated.ok) throw new Error('reload failed')
    const refused = then.favorites.restore(savedFavorite(favoriteDraft(generated.value)), INTENSITY_DATE as never)
    expect(refused.ok).toBe(false)
    expect(!refused.ok && then.favorites.isOutdatedSnapshot(refused.error)).toBe(true)
    expect(then.favorites.restore(savedFavorite(favoriteDraft(oldGenerated.value)), INTENSITY_DATE as never).ok).toBe(true)
  })
})
