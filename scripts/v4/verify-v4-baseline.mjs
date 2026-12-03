#!/usr/bin/env node
// TASK-001 (REQ-001; AC-V4-001-03, AC-V4-001-05, AC-V4-001-07) — the read-only
// CLEAR Workout V4 baseline and its checker.
//
//   node scripts/v4/verify-v4-baseline.mjs --check [--record <path>]
//       Validate the committed baseline record (scripts/v4/v4-baseline.json):
//       every required field is present and non-empty, and every fact it
//       states still matches the repository source at the record's own base
//       commit. Exit 0 when it passes, 1 when the record is missing,
//       incomplete or contradicted, 2 on a usage error.
//
//   node scripts/v4/verify-v4-baseline.mjs [--record <path>]
//       Print, as JSON, the facts this script derives from the base commit
//       (migration chain, RPC signatures, generated types, router paths,
//       generate-workout contract fields). Writes nothing.
//
// Offline by construction. It reads the repository's own source at the base
// commit through `git show` / `git ls-tree` / `git grep`, the same reviewed SQL
// `npm run gen:types` reads, and nothing else: no backend connection, no SQL
// against any service, no environment file. A record anchor that names an
// environment file is refused rather than read. "Applied" here means the
// migration chain declared at the base; hosted application state is the Agent
// Runner v2 controller's credentialed verification, never a worker's.
//
// The record stores no rows, user identifiers or credentials, and the check
// fails if it ever does.

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { statements } from '../gen-types/schema.mjs'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

export const BASELINE_PATH = 'scripts/v4/v4-baseline.json'
export const BODY = 'clear-workout-v4-20261203'
export const TASK = 'TASK-001'
export const ACCEPTANCE_CRITERIA = ['AC-V4-001-03', 'AC-V4-001-05', 'AC-V4-001-07']

/** The existing RPCs V4 consumes or changes (AC-V4-001-03). */
export const REQUIRED_RPCS = [
  'anchor_evidence',
  'set_load_anchors',
  'mutate_set_observation',
  'complete_session',
  'complete_onboarding',
  'persist_session',
  'swap_session_exercise',
  'swap_session_block',
  'session_reconstruction',
  'save_favorite',
  'generation_candidates',
]

/** The screens whose actual route the baseline records (AC-V4-001-03). */
export const REQUIRED_SCREENS = [
  'Setup',
  'Settings',
  'Home',
  'Generate',
  'Review',
  'Workout',
  'Summary',
  'History',
]

/** Excluded scope, verbatim from AC-V4-001-05. */
export const EXCLUDED_SCOPE = [
  'report/progress page or Home redesign',
  'Last/date row',
  'progress badge',
  'intensity helper copy',
  'conditioning-only or activity-done mode',
  'new lifting-only button',
  'second complexity control',
  'weekly quota balancing',
  'automatic cross-piece conditioning progression',
  'whole-catalog retagging',
  'new data platform',
  'mandatory reason logging',
  'taiko-specific programming',
  'extra fixed-rest/Power 3×3/Recovery 3→2 templates',
]

/** Every top-level field the record must carry. */
export const REQUIRED_FIELDS = [
  'schemaVersion',
  'task',
  'body',
  'acceptanceCriteria',
  'base',
  'derivation',
  'rpcSignatures',
  'generateWorkoutContract',
  'promptSizeCheck',
  'backgroundProcessing',
  'routes',
  'scopeBoundary',
  'verificationBoundary',
  'privacy',
]

const MIGRATIONS_DIR = 'supabase/migrations/'
const TYPES_PATH = 'src/data/database.types.ts'
const ROUTER_PATH = 'src/app/router.tsx'
const MIGRATION_FILE = /^\d{14}_[a-z0-9_]+\.sql$/
const COMMIT = /^[0-9a-f]{40}$/
const INCOMING_TASK_COUNT = 47

// ─────────────────────────────────────────────────────────────────────────────
// Reading the base, offline
// ─────────────────────────────────────────────────────────────────────────────

/** A repository path this checker will not open: environment files, escapes. */
export function refusedPath(path) {
  if (typeof path !== 'string' || path.length === 0) return 'refuses to read an unnamed path'
  if (/(^|\/)\.env($|[./_-])/.test(path)) return `refuses to read environment file ${path}`
  if (path.startsWith('/') || path.split('/').includes('..')) {
    return `refuses to read path outside the repository ${path}`
  }
  return null
}

/**
 * The repository source at `commit`, read through git and cached. Nothing is
 * read from the working tree, so later tasks' edits never move the baseline.
 */
export function gitSource({ cwd = REPO_ROOT, commit }) {
  const valid = typeof commit === 'string' && COMMIT.test(commit)
  const cache = new Map()
  let presentAnswer
  let ancestorAnswer

  const git = (args) =>
    spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })

  return {
    commit,
    present() {
      if (presentAnswer === undefined) {
        presentAnswer = valid && git(['cat-file', '-e', `${commit}^{commit}`]).status === 0
      }
      return presentAnswer
    },
    isAncestorOfHead() {
      if (ancestorAnswer === undefined) {
        ancestorAnswer = valid && git(['merge-base', '--is-ancestor', commit, 'HEAD']).status === 0
      }
      return ancestorAnswer
    },
    read(path) {
      if (!valid || refusedPath(path) !== null) return null
      if (!cache.has(path)) {
        const shown = git(['show', `${commit}:${path}`])
        cache.set(path, shown.status === 0 ? shown.stdout : null)
      }
      return cache.get(path)
    },
    list(under) {
      if (!valid || refusedPath(under) !== null) return []
      const key = `list\0${under}`
      if (!cache.has(key)) {
        const listed = git(['ls-tree', '-r', '--name-only', commit, '--', under])
        cache.set(
          key,
          listed.status !== 0 ? [] : listed.stdout.split('\n').filter((name) => name && refusedPath(name) === null),
        )
      }
      return cache.get(key)
    },
    /** Files under `under` whose text matches the case-insensitive extended regex. */
    grep(under, pattern) {
      if (!valid || refusedPath(under) !== null) return []
      const key = `grep\0${under}\0${pattern}`
      if (!cache.has(key)) {
        const found = git(['grep', '-I', '-i', '-E', '-l', '-e', pattern, commit, '--', under])
        if (found.status !== 0 && found.status !== 1) {
          throw new Error(`git grep failed for /${pattern}/ under ${under}`)
        }
        cache.set(
          key,
          found.status === 1
            ? []
            : found.stdout
                .split('\n')
                .filter(Boolean)
                .map((line) => line.slice(commit.length + 1)),
        )
      }
      return cache.get(key)
    },
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Derivations
// ─────────────────────────────────────────────────────────────────────────────

/** The migration chain the Supabase CLI applies, in order. */
export function deriveMigrationChain(source) {
  const files = source
    .list(MIGRATIONS_DIR)
    .filter((path) => MIGRATION_FILE.test(path.slice(MIGRATIONS_DIR.length)))
    .sort()
  return { count: files.length, first: files[0] ?? null, last: files.at(-1) ?? null, files }
}

function matchingParen(text, open) {
  let depth = 0
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1
    if (text[i] === ')') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  throw new Error('unbalanced parenthesis')
}

function splitTopLevel(text) {
  const items = []
  let depth = 0
  let current = ''
  for (const char of text) {
    if (char === '(' || char === '[') depth += 1
    if (char === ')' || char === ']') depth -= 1
    if (char === ',' && depth === 0) {
      items.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  if (current.trim() !== '') items.push(current.trim())
  return items
}

const tidy = (text) => text.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim()

const ATTRIBUTE = /^ (?:language|security|stable|volatile|immutable|strict|set|as|parallel|cost)\b/i

function parseFunction(statement, name, file) {
  const open = statement.indexOf('(')
  const close = matchingParen(statement, open)
  const args = splitTopLevel(statement.slice(open + 1, close)).map((item) => {
    const text = tidy(item)
    const parsed = /^([a-z_][a-z0-9_]*) (.+?)(?: default (.+))?$/i.exec(text)
    if (parsed === null) throw new Error(`${file}: cannot read argument "${text}" of ${name}`)
    return { name: parsed[1], type: parsed[2], default: parsed[3] ?? null }
  })

  const header = statement.slice(close + 1).trim()
  if (!/^returns /i.test(header)) throw new Error(`${file}: ${name} declares no return type`)
  let depth = 0
  let end = header.length
  for (let i = 'returns '.length; i < header.length; i += 1) {
    if (header[i] === '(') depth += 1
    if (header[i] === ')') depth -= 1
    if (depth === 0 && header[i] === ' ' && ATTRIBUTE.test(header.slice(i))) {
      end = i
      break
    }
  }
  const bodyAt = header.search(/ as \$[A-Za-z_]*\$/)
  const attributes = header.slice(end, bodyAt === -1 ? header.length : bodyAt)

  return {
    name,
    signature: `public.${name}(${args.map((arg) => tidy([arg.name, arg.type, arg.default === null ? '' : `default ${arg.default}`].join(' '))).join(', ')})`,
    args,
    returns: tidy(header.slice('returns '.length, end)),
    language: /\blanguage ([a-z]+)/i.exec(attributes)?.[1].toLowerCase() ?? null,
    security: /\bsecurity (definer|invoker)\b/i.exec(attributes)?.[1].toLowerCase() ?? 'invoker',
    volatility: /\b(stable|volatile|immutable)\b/i.exec(attributes)?.[1].toLowerCase() ?? 'volatile',
  }
}

/**
 * Each named RPC as the base migration chain leaves it: the last definition
 * wins, as it does when the CLI applies the files in order; grants and
 * revokes are folded in the same order.
 */
export function deriveRpcSignatures(source, names = REQUIRED_RPCS) {
  const wanted = new Set(names)
  const found = new Map()
  const history = new Map()
  const privileges = new Map()

  for (const file of deriveMigrationChain(source).files) {
    const sql = source.read(file)
    if (sql === null) throw new Error(`cannot read ${file} at base`)
    for (const statement of statements(sql)) {
      const create = /^create (?:or replace )?function public\.([a-z0-9_]+) ?\(/i.exec(statement)
      if (create !== null && wanted.has(create[1])) {
        const name = create[1]
        history.set(name, [...(history.get(name) ?? []), file])
        found.set(name, { ...parseFunction(statement, name, file), definedIn: file })
        continue
      }
      const grant = /^(grant|revoke) [a-z, ]+ on function public\.([a-z0-9_]+) ?\(.*?\) (?:to|from) (.+)$/i.exec(statement)
      if (grant !== null && wanted.has(grant[2])) {
        const state = privileges.get(grant[2]) ?? { granted: new Set(), revoked: new Set() }
        for (const role of grant[3].split(',').map((value) => value.trim().toLowerCase())) {
          if (grant[1].toLowerCase() === 'grant') {
            state.granted.add(role)
            state.revoked.delete(role)
          } else {
            state.revoked.add(role)
            state.granted.delete(role)
          }
        }
        privileges.set(grant[2], state)
      }
    }
  }

  const result = new Map()
  for (const name of names) {
    const fn = found.get(name)
    if (fn === undefined) continue
    const state = privileges.get(name) ?? { granted: new Set(), revoked: new Set() }
    result.set(name, {
      ...fn,
      definitionHistory: history.get(name),
      privileges: { executeGrantedTo: [...state.granted].sort(), revokedFrom: [...state.revoked].sort() },
    })
  }
  return result
}

/** Each named RPC's `Args` and `Returns` lines in the generated types at base. */
export function deriveTypeSignatures(source, names = REQUIRED_RPCS) {
  const text = source.read(TYPES_PATH)
  const result = new Map()
  if (text === null) return result
  const functions = text.indexOf('\n    Functions: {\n')
  if (functions === -1) return result
  const functionsEnd = text.indexOf('\n    }\n', functions + 1)

  for (const name of names) {
    const head = `\n      ${name}: {\n`
    const start = text.indexOf(head, functions)
    if (start === -1 || (functionsEnd !== -1 && start > functionsEnd)) continue
    const end = text.indexOf('\n      }\n', start + head.length)
    const block = text.slice(start + head.length, end === -1 ? undefined : end + 1)
    const args = /^ {8}Args: \{\n([\s\S]*?)\n {8}\}\n/m.exec(block)
    const returns = /^ {8}Returns: (.+)$/m.exec(block)
    result.set(name, {
      args: args === null ? [] : args[1].split('\n').map((line) => line.trim()).filter(Boolean),
      returns: returns === null ? null : returns[1].trim(),
    })
  }
  return result
}

/** Top-level keys of `export const <name> = z.strictObject({ … })` in `text`. */
export function deriveSchemaFields(text, name) {
  if (typeof text !== 'string' || typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return null
  const head = new RegExp(`export const ${name} = z\\.(?:strictObject|object)\\(\\{`).exec(text)
  if (head === null) return null
  const open = head.index + head[0].length - 1
  let depth = 0
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1
    if (text[i] === '}') {
      depth -= 1
      if (depth === 0) {
        return [...text.slice(open + 1, i).matchAll(/^ {2}([A-Za-z_][A-Za-z0-9_]*):/gm)].map((match) => match[1])
      }
    }
  }
  return null
}

/** Every path the base router declares, constants resolved through their imports. */
export function deriveRouterPaths(source) {
  const router = source.read(ROUTER_PATH)
  if (router === null) return []
  const modules = new Map()
  for (const match of router.matchAll(/import\s*\{([^}]*)\}\s*from\s*'\.\/([^']+)'/g)) {
    for (const item of match[1].split(',')) {
      const ident = item.replace(/^\s*type\s+/, '').trim()
      if (ident) modules.set(ident, match[2])
    }
  }

  const paths = []
  for (const match of router.matchAll(/\bpath: (?:'([^']*)'|([A-Z][A-Z0-9_]*))/g)) {
    let value = match[1]
    if (value === undefined) {
      const module = modules.get(match[2])
      const text = module === undefined ? null : (source.read(`src/app/${module}.tsx`) ?? source.read(`src/app/${module}.ts`))
      value = text === null ? undefined : new RegExp(`export const ${match[2]} = '([^']*)'`).exec(text)?.[1]
    }
    if (value === undefined) continue
    paths.push(value === '*' || value.startsWith('/') ? value : `/${value}`)
  }
  return paths
}

// ─────────────────────────────────────────────────────────────────────────────
// Structure
// ─────────────────────────────────────────────────────────────────────────────

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function filled(value) {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.length > 0
  if (isObject(value)) return Object.keys(value).length > 0
  return true
}

/** Pushes a problem for each named field of `object` that is absent or empty. */
function requireFields(problems, object, prefix, fields) {
  let complete = true
  for (const field of fields) {
    if (!filled(object?.[field])) {
      problems.push(`missing or empty field: ${prefix}${field}`)
      complete = false
    }
  }
  return complete
}

function requireExact(problems, object, prefix, field, expected) {
  if (object?.[field] === undefined || object?.[field] === null) {
    problems.push(`missing or empty field: ${prefix}${field}`)
  } else if (object[field] !== expected) {
    problems.push(`${prefix}${field} must be ${JSON.stringify(expected)}`)
  }
}

function requireEmptyArray(problems, object, prefix, field) {
  if (!Array.isArray(object?.[field])) problems.push(`missing or empty field: ${prefix}${field}`)
  else if (object[field].length > 0) problems.push(`${prefix}${field} must be empty`)
}

function requireAnchors(problems, list, prefix, { min = 1 } = {}) {
  if (!Array.isArray(list) || list.length < min) {
    problems.push(`missing or empty field: ${prefix}`)
    return
  }
  list.forEach((anchor, index) => requireFields(problems, anchor, `${prefix}[${index}].`, ['path', 'contains']))
}

function requireAbsence(problems, list, prefix) {
  if (!Array.isArray(list) || list.length === 0) {
    problems.push(`missing or empty field: ${prefix}`)
    return
  }
  list.forEach((anchor, index) => requireFields(problems, anchor, `${prefix}[${index}].`, ['under', 'pattern']))
}

function validateRpcs(problems, rpcs) {
  requireFields(problems, rpcs, 'rpcSignatures.', ['source', 'applicationStatus', 'migrationChain', 'functions'])
  if (isObject(rpcs.migrationChain)) {
    requireFields(problems, rpcs.migrationChain, 'rpcSignatures.migrationChain.', ['count', 'first', 'last'])
  }
  if (!Array.isArray(rpcs.functions)) return

  rpcs.functions.forEach((fn, index) => {
    const prefix = `rpcSignatures.functions[${index}].`
    requireFields(problems, fn, prefix, [
      'name',
      'signature',
      'returns',
      'language',
      'security',
      'volatility',
      'definedIn',
      'definitionHistory',
      'privileges',
      'generatedTypes',
      'callers',
    ])
    if (isObject(fn?.privileges)) requireFields(problems, fn.privileges, `${prefix}privileges.`, ['executeGrantedTo'])
    if (isObject(fn?.generatedTypes)) requireFields(problems, fn.generatedTypes, `${prefix}generatedTypes.`, ['args', 'returns'])
    if (Array.isArray(fn?.callers)) requireAnchors(problems, fn.callers, `${prefix}callers`)
  })

  const names = new Set(rpcs.functions.map((fn) => fn?.name))
  for (const name of REQUIRED_RPCS) {
    if (!names.has(name)) problems.push(`rpcSignatures.functions is missing required RPC ${name}`)
  }
}

function validateContract(problems, contract) {
  const prefix = 'generateWorkoutContract.'
  requireFields(problems, contract, prefix, [
    'function',
    'entry',
    'transport',
    'request',
    'response',
    'failures',
    'versions',
    'persistence',
    'anchors',
  ])
  if (isObject(contract?.entry)) requireFields(problems, contract.entry, `${prefix}entry.`, ['path', 'contains'])
  if (isObject(contract?.request)) requireFields(problems, contract.request, `${prefix}request.`, ['schema', 'path', 'fields'])
  if (isObject(contract?.response)) {
    for (const part of ['success', 'error', 'acceptance', 'output']) {
      if (requireFields(problems, contract.response, `${prefix}response.`, [part])) {
        requireFields(problems, contract.response[part], `${prefix}response.${part}.`, ['schema', 'path', 'fields'])
      }
    }
  }
  if (isObject(contract?.versions)) {
    requireFields(problems, contract.versions, `${prefix}versions.`, ['promptVersion', 'contractVersion', 'legacyContractVersion'])
  }
  if (Array.isArray(contract?.anchors)) requireAnchors(problems, contract.anchors, `${prefix}anchors`)
}

function validatePromptSize(problems, check) {
  const prefix = 'promptSizeCheck.'
  requireFields(problems, check, prefix, ['location', 'bound', 'measurement', 'runsIn', 'limits', 'anchors'])
  if (isObject(check?.location)) requireFields(problems, check.location, `${prefix}location.`, ['path', 'describe', 'test'])
  if (isObject(check?.measurement)) requireFields(problems, check.measurement, `${prefix}measurement.`, ['path', 'symbol'])
  if (Array.isArray(check?.anchors)) requireAnchors(problems, check.anchors, `${prefix}anchors`)
}

function validateBackground(problems, background) {
  const prefix = 'backgroundProcessing.'
  requireFields(problems, background, prefix, ['available', 'absent', 'unverified', 'conclusion'])
  ;(Array.isArray(background?.available) ? background.available : []).forEach((entry, index) => {
    requireFields(problems, entry, `${prefix}available[${index}].`, ['capability', 'detail', 'anchors'])
    if (Array.isArray(entry?.anchors)) requireAnchors(problems, entry.anchors, `${prefix}available[${index}].anchors`)
  })
  ;(Array.isArray(background?.absent) ? background.absent : []).forEach((entry, index) => {
    requireFields(problems, entry, `${prefix}absent[${index}].`, ['capability', 'detail', 'absentFrom'])
    if (Array.isArray(entry?.absentFrom)) requireAbsence(problems, entry.absentFrom, `${prefix}absent[${index}].absentFrom`)
  })
  ;(Array.isArray(background?.unverified) ? background.unverified : []).forEach((entry, index) => {
    requireFields(problems, entry, `${prefix}unverified[${index}].`, ['capability', 'detail', 'verificationOwner'])
  })
}

/** A screen's route is "assumed" when it is the screen's own name; anything else is reconciled. */
const assumedPath = (screen) => `/${String(screen).toLowerCase()}`

function validateRoutes(problems, routes) {
  const prefix = 'routes.'
  requireFields(problems, routes, prefix, ['source', 'screens', 'reconciliation'])
  const screens = Array.isArray(routes?.screens) ? routes.screens : []
  const reconciliation = Array.isArray(routes?.reconciliation) ? routes.reconciliation : []

  screens.forEach((screen, index) => {
    requireFields(problems, screen, `${prefix}screens[${index}].`, ['screen', 'path', 'productScreen', 'guard', 'anchors'])
    if (Array.isArray(screen?.anchors)) requireAnchors(problems, screen.anchors, `${prefix}screens[${index}].anchors`)
  })
  reconciliation.forEach((entry, index) => {
    requireFields(problems, entry, `${prefix}reconciliation[${index}].`, ['screen', 'requirementName', 'actual', 'resolution'])
  })

  const byName = new Map(screens.map((screen) => [screen?.screen, screen]))
  const reconciled = new Set(reconciliation.map((entry) => entry?.screen))
  for (const name of REQUIRED_SCREENS) {
    const screen = byName.get(name)
    if (screen === undefined) {
      if (Array.isArray(routes?.screens)) problems.push(`routes.screens is missing required screen ${name}`)
      continue
    }
    if (typeof screen.path === 'string' && screen.path !== assumedPath(name) && !reconciled.has(name)) {
      problems.push(
        `route for ${name} is ${screen.path}, not ${assumedPath(name)}; routes.reconciliation must list it`,
      )
    }
  }
}

function validateScope(problems, scope) {
  const prefix = 'scopeBoundary.'
  requireFields(problems, scope, prefix, [
    'incomingTaskSet',
    'retiredV1RunnerBody',
    'galleryFixtureControllers',
    'excludedScope',
  ])

  const incoming = scope?.incomingTaskSet
  if (isObject(incoming)) {
    requireFields(problems, incoming, `${prefix}incomingTaskSet.`, ['name', 'requirementsSet', 'issues', 'replacedBy'])
    requireExact(problems, incoming, `${prefix}incomingTaskSet.`, 'taskCount', INCOMING_TASK_COUNT)
    requireEmptyArray(problems, incoming, `${prefix}incomingTaskSet.`, 'recommissionedByV4')
  }

  const v1 = scope?.retiredV1RunnerBody
  if (isObject(v1)) {
    requireFields(problems, v1, `${prefix}retiredV1RunnerBody.`, ['body', 'status'])
    for (const key of ['resumed', 'stateCopied', 'touched']) {
      if (typeof v1[key] !== 'boolean') problems.push(`missing or empty field: ${prefix}retiredV1RunnerBody.${key}`)
      else if (v1[key] !== false) problems.push(`${prefix}retiredV1RunnerBody.${key} must be false`)
    }
  }

  const gallery = scope?.galleryFixtureControllers
  if (isObject(gallery)) {
    requireEmptyArray(problems, gallery, `${prefix}galleryFixtureControllers.`, 'inProductRoutes')
    requireAnchors(problems, gallery.anchors, `${prefix}galleryFixtureControllers.anchors`)
    requireAbsence(problems, gallery.absentFrom, `${prefix}galleryFixtureControllers.absentFrom`)
  }

  if (Array.isArray(scope?.excludedScope)) {
    const items = new Map(scope.excludedScope.map((entry) => [entry?.item, entry]))
    for (const item of EXCLUDED_SCOPE) {
      const entry = items.get(item)
      if (entry === undefined) problems.push(`scopeBoundary.excludedScope is missing "${item}"`)
      else if (entry.status !== 'not implemented') {
        problems.push(`scopeBoundary.excludedScope "${item}" status must be "not implemented"`)
      }
    }
  }

  if (typeof scope?.productBehaviourChanged !== 'boolean') {
    problems.push(`missing or empty field: ${prefix}productBehaviourChanged`)
  } else if (scope.productBehaviourChanged !== false) {
    problems.push(`${prefix}productBehaviourChanged must be false`)
  }
}

function validateBoundary(problems, boundary) {
  const prefix = 'verificationBoundary.'
  requireFields(problems, boundary, prefix, [
    'credentialedVerificationOwner',
    'controllerEnvironmentFile',
    'controllerEnvironmentIgnored',
  ])
  if (isObject(boundary?.controllerEnvironmentIgnored)) {
    requireFields(problems, boundary.controllerEnvironmentIgnored, `${prefix}controllerEnvironmentIgnored.`, ['path', 'contains'])
  }
  requireExact(problems, boundary, prefix, 'controllerEnvironmentRemovedAfterVerification', true)
  requireExact(problems, boundary, prefix, 'workerCredentials', 'none')
  for (const key of [
    'workerProductionConnection',
    'workerLocalSkipIsPersistenceEvidence',
    'credentialNamePresenceIsPersistenceEvidence',
    'thisCheckerConnectsToBackend',
  ]) {
    requireExact(problems, boundary, prefix, key, false)
  }
}

/**
 * Structural problems: a missing or empty required field, a missing required
 * RPC/screen/excluded item, an unreconciled route, or a loosened boundary.
 */
export function validateRecord(record) {
  if (!isObject(record)) return ['baseline record must be a JSON object']
  const problems = []
  requireFields(problems, record, '', REQUIRED_FIELDS)

  if (record.schemaVersion !== undefined && record.schemaVersion !== 1) problems.push('schemaVersion must be 1')
  if (record.task !== undefined && record.task !== TASK) problems.push(`task must be ${TASK}`)
  if (record.body !== undefined && record.body !== BODY) problems.push(`body must be ${BODY}`)
  if (Array.isArray(record.acceptanceCriteria)) {
    for (const id of ACCEPTANCE_CRITERIA) {
      if (!record.acceptanceCriteria.includes(id)) problems.push(`acceptanceCriteria is missing ${id}`)
    }
  }
  if (isObject(record.base)) {
    requireFields(problems, record.base, 'base.', ['repository', 'integrationBranch', 'commit'])
    if (typeof record.base.commit === 'string' && !COMMIT.test(record.base.commit)) {
      problems.push('base.commit must be a full 40-character commit id')
    }
  }
  if (isObject(record.rpcSignatures)) validateRpcs(problems, record.rpcSignatures)
  if (isObject(record.generateWorkoutContract)) validateContract(problems, record.generateWorkoutContract)
  if (isObject(record.promptSizeCheck)) validatePromptSize(problems, record.promptSizeCheck)
  if (isObject(record.backgroundProcessing)) validateBackground(problems, record.backgroundProcessing)
  if (isObject(record.routes)) validateRoutes(problems, record.routes)
  if (isObject(record.scopeBoundary)) validateScope(problems, record.scopeBoundary)
  if (isObject(record.verificationBoundary)) validateBoundary(problems, record.verificationBoundary)
  if (isObject(record.privacy)) {
    for (const key of ['rows', 'userIdentifiers', 'credentials']) requireExact(problems, record.privacy, 'privacy.', key, 'none')
  }
  return problems
}

// ─────────────────────────────────────────────────────────────────────────────
// Content scans
// ─────────────────────────────────────────────────────────────────────────────

const PRIVATE_DATA = [
  ['a UUID (row or user identifier)', /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i],
  ['an email address', /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/],
  ['a JWT', /\beyJ[A-Za-z0-9_-]{10,}/],
  ['an API key', /\bsk-[A-Za-z0-9_-]{12,}|\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{8,}/],
  ['a hosted project host', /\bsupabase\.(?:co|in)\b/i],
  ['a project reference', /\bproject[-_ ]?ref\b\W{0,4}[a-z]{20}\b/i],
  ['a connection string', /\bpostgres(?:ql)?:\/\//i],
  [
    'a credential value',
    /"(?:password|secret|token|api[_-]?key|access[_-]?token|service[_-]?role[_-]?key)"\s*:\s*"[^"]{6,}"|\b(?:password|secret|api[_-]?key|access[_-]?token|service[_-]?role[_-]?key)\s*=\s*\S{8,}/i,
  ],
]

/** Kinds of private data in `text`. The values themselves are never echoed. */
export function findPrivateData(text) {
  return PRIVATE_DATA.filter(([, pattern]) => pattern.test(text)).map(
    ([label]) => `private data in the record: ${label}; store none`,
  )
}

const PLACEHOLDER = /\b(?:TODO|TBD|FIXME|XXX)\b|lorem ipsum/i

function findPlaceholders(text) {
  const found = PLACEHOLDER.exec(text)
  return found === null ? [] : [`placeholder text in the record: ${found[0]}`]
}

// ─────────────────────────────────────────────────────────────────────────────
// Source verification
// ─────────────────────────────────────────────────────────────────────────────

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** Every `{ path, contains }` and `{ under, pattern }` object anywhere in `value`. */
function collectAnchors(value, found = { present: [], absent: [] }) {
  if (Array.isArray(value)) value.forEach((item) => collectAnchors(item, found))
  else if (isObject(value)) {
    if (typeof value.path === 'string' && typeof value.contains === 'string') found.present.push(value)
    if (typeof value.under === 'string' && typeof value.pattern === 'string') found.absent.push(value)
    Object.values(value).forEach((item) => collectAnchors(item, found))
  }
  return found
}

function verifyRpcs(problems, record, source) {
  const rpcs = record.rpcSignatures
  if (!isObject(rpcs)) return

  const chain = deriveMigrationChain(source)
  if (isObject(rpcs.migrationChain)) {
    const base = { count: chain.count, first: chain.first, last: chain.last }
    const recorded = { count: rpcs.migrationChain.count, first: rpcs.migrationChain.first, last: rpcs.migrationChain.last }
    if (!same(recorded, base)) {
      problems.push(`migration chain does not match the base source: recorded ${JSON.stringify(recorded)}, base ${JSON.stringify(base)}`)
    }
  }

  if (!Array.isArray(rpcs.functions)) return
  const names = rpcs.functions.map((fn) => fn?.name).filter((name) => typeof name === 'string')
  const derived = deriveRpcSignatures(source, names)
  const types = deriveTypeSignatures(source, names)

  for (const fn of rpcs.functions) {
    if (typeof fn?.name !== 'string') continue
    const base = derived.get(fn.name)
    if (base === undefined) {
      problems.push(`RPC ${fn.name} is not defined by the base migrations`)
      continue
    }
    for (const field of [
      'signature',
      'args',
      'returns',
      'language',
      'security',
      'volatility',
      'definedIn',
      'definitionHistory',
      'privileges',
    ]) {
      if (fn[field] !== undefined && !same(fn[field], base[field])) {
        problems.push(
          `RPC ${fn.name} ${field} does not match the base source: recorded ${JSON.stringify(fn[field])}, base ${JSON.stringify(base[field])}`,
        )
      }
    }
    if (fn.generatedTypes !== undefined && !same(fn.generatedTypes, types.get(fn.name) ?? null)) {
      problems.push(`RPC ${fn.name} generatedTypes does not match the base source (${TYPES_PATH})`)
    }
  }
}

function verifyContract(problems, record, source) {
  const contract = record.generateWorkoutContract
  if (!isObject(contract)) return
  const parts = [['request', contract.request]]
  if (isObject(contract.response)) {
    for (const part of ['success', 'error', 'acceptance', 'output']) parts.push([part, contract.response[part]])
  }
  for (const [label, part] of parts) {
    if (!isObject(part) || typeof part.path !== 'string' || typeof part.schema !== 'string') continue
    const refused = refusedPath(part.path)
    if (refused !== null) {
      problems.push(refused)
      continue
    }
    const fields = deriveSchemaFields(source.read(part.path), part.schema)
    if (fields === null) problems.push(`generate-workout ${label} schema ${part.schema} is not declared in ${part.path} at base`)
    else if (!same(part.fields, fields)) {
      problems.push(
        `generate-workout ${label} fields do not match the base source: recorded ${JSON.stringify(part.fields)}, base ${JSON.stringify(fields)}`,
      )
    }
  }
}

function verifyRoutes(problems, record, source) {
  const screens = record.routes?.screens
  if (!Array.isArray(screens)) return
  const served = new Set(deriveRouterPaths(source))
  for (const screen of screens) {
    for (const path of [screen?.path, ...(Array.isArray(screen?.subPaths) ? screen.subPaths : [])]) {
      if (typeof path === 'string' && !served.has(path)) {
        problems.push(`route ${path} for ${screen.screen} is not served by ${ROUTER_PATH} at base`)
      }
    }
  }
}

function verifyPromptSizeLocation(problems, record, source) {
  const location = record.promptSizeCheck?.location
  if (!isObject(location) || typeof location.path !== 'string') return
  const refused = refusedPath(location.path)
  if (refused !== null) {
    problems.push(refused)
    return
  }
  const text = source.read(location.path)
  if (text === null) {
    problems.push(`promptSizeCheck.location.path ${location.path} does not exist at base`)
    return
  }
  for (const key of ['describe', 'test']) {
    if (typeof location[key] === 'string' && !text.includes(location[key])) {
      problems.push(`promptSizeCheck.location.${key} is not in ${location.path} at base`)
    }
  }
}

function verifyAnchors(problems, record, source) {
  const { present, absent } = collectAnchors(record)
  for (const anchor of present) {
    const refused = refusedPath(anchor.path)
    if (refused !== null) {
      problems.push(refused)
      continue
    }
    const text = source.read(anchor.path)
    if (text === null) problems.push(`anchor not found at base: ${anchor.path} does not exist`)
    else if (!text.includes(anchor.contains)) {
      problems.push(`anchor not found at base: ${anchor.path} does not contain ${JSON.stringify(anchor.contains)}`)
    }
  }
  for (const anchor of absent) {
    const refused = refusedPath(anchor.under)
    if (refused !== null) {
      problems.push(refused)
      continue
    }
    if (source.list(anchor.under).length === 0) {
      problems.push(`absence anchor names no files at base: ${anchor.under}`)
      continue
    }
    let matches
    try {
      matches = source.grep(anchor.under, anchor.pattern)
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error))
      continue
    }
    for (const file of matches) {
      problems.push(`absence anchor contradicted at base: ${file} matches /${anchor.pattern}/i`)
    }
  }
}

/** Problems with the record's facts against the source at its base commit. */
export function verifyAgainstSource(record, source) {
  const problems = []
  if (!source.present()) {
    return [
      `base commit ${source.commit} is not present in this repository; the baseline cannot be verified offline`,
    ]
  }
  if (!source.isAncestorOfHead()) {
    problems.push(`base commit ${source.commit} is not an ancestor of HEAD; the record is not bound to this integration line`)
  }
  for (const step of [verifyRpcs, verifyContract, verifyRoutes, verifyPromptSizeLocation, verifyAnchors]) {
    try {
      step(problems, record, source)
    } catch (error) {
      // A base the reader cannot understand fails the check; it never passes it.
      problems.push(`cannot verify against the base source (${step.name}): ${error instanceof Error ? error.message : error}`)
    }
  }
  return problems
}

// ─────────────────────────────────────────────────────────────────────────────
// Check
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The whole `--check`: structure, content scans, then the base source.
 * Pass `record` (a value) or `recordPath`; `source` may be shared between calls.
 */
export function checkBaseline({ cwd = REPO_ROOT, recordPath, record, source } = {}) {
  let value = record
  let text
  if (value === undefined) {
    const shown = recordPath ?? BASELINE_PATH
    const absolute = resolve(cwd, shown)
    if (!existsSync(absolute)) return { ok: false, problems: [`baseline record is absent: ${shown}`] }
    text = readFileSync(absolute, 'utf8')
    try {
      value = JSON.parse(text)
    } catch (error) {
      return {
        ok: false,
        problems: [`baseline record is not valid JSON: ${shown} (${error instanceof Error ? error.message : error})`],
      }
    }
  } else {
    text = JSON.stringify(value, null, 2)
  }

  const problems = [...validateRecord(value), ...findPlaceholders(text), ...findPrivateData(text)]
  const commit = value?.base?.commit
  let anchors = 0
  if (typeof commit === 'string' && COMMIT.test(commit)) {
    const base = source !== undefined && source.commit === commit ? source : gitSource({ cwd, commit })
    problems.push(...verifyAgainstSource(value, base))
    const found = collectAnchors(value)
    anchors = found.present.length + found.absent.length
  }

  return {
    ok: problems.length === 0,
    problems,
    summary:
      problems.length === 0
        ? {
            commit,
            rpcs: value.rpcSignatures.functions.length,
            screens: value.routes.screens.length,
            reconciled: value.routes.reconciliation.length,
            capabilities: value.backgroundProcessing.available.length,
            anchors,
          }
        : null,
  }
}

/** What the no-option mode prints: the facts derived from the base, nothing else. */
export function deriveBaseFacts(source) {
  const chain = deriveMigrationChain(source)
  const rpcs = deriveRpcSignatures(source, REQUIRED_RPCS)
  const types = deriveTypeSignatures(source, REQUIRED_RPCS)
  const schemas = source.read('src/state/schemas.ts')
  return {
    base: source.commit,
    migrationChain: { count: chain.count, first: chain.first, last: chain.last },
    rpcs: Object.fromEntries(
      REQUIRED_RPCS.filter((name) => rpcs.has(name)).map((name) => [
        name,
        { ...rpcs.get(name), generatedTypes: types.get(name) ?? null },
      ]),
    ),
    generateWorkoutFields: Object.fromEntries(
      ['generationRequestSchema', 'generationSuccessSchema', 'errorResponseSchema', 'sessionAcceptanceSchema', 'generationOutputSchema'].map(
        (name) => [name, deriveSchemaFields(schemas, name)],
      ),
    ),
    routerPaths: deriveRouterPaths(source),
  }
}

const USAGE = 'usage: node scripts/v4/verify-v4-baseline.mjs [--check] [--record <path>]'

export function main(argv, { cwd = REPO_ROOT, out = console.log, err = console.error } = {}) {
  let check = false
  let recordPath
  const args = [...argv]
  while (args.length > 0) {
    const arg = args.shift()
    if (arg === '--check') check = true
    else if (arg === '--record' && args.length > 0) recordPath = args.shift()
    else {
      err(arg === '--record' ? 'verify-v4-baseline: --record needs a path' : `verify-v4-baseline: unknown option ${arg}`)
      err(USAGE)
      return 2
    }
  }

  if (check) {
    const result = checkBaseline({ cwd, recordPath })
    if (result.ok) {
      const s = result.summary
      out(
        `V4 baseline: OK — ${s.rpcs} RPCs, ${s.screens} screens (${s.reconciled} reconciliations), ` +
          `the generate-workout contract, the prompt-size check location and ${s.capabilities} background ` +
          `capabilities; ${s.anchors} source anchors verified offline against base ${s.commit.slice(0, 8)}.`,
      )
      return 0
    }
    out(`V4 baseline: FAILED (${recordPath ?? BASELINE_PATH})`)
    for (const problem of result.problems) out(`  - ${problem}`)
    return 1
  }

  const shown = recordPath ?? BASELINE_PATH
  const absolute = resolve(cwd, shown)
  if (!existsSync(absolute)) {
    err(`verify-v4-baseline: baseline record is absent: ${shown}; it names the base commit to derive from`)
    return 1
  }
  let commit
  try {
    commit = JSON.parse(readFileSync(absolute, 'utf8'))?.base?.commit
  } catch {
    commit = undefined
  }
  const source = gitSource({ cwd, commit })
  if (!source.present()) {
    err(`verify-v4-baseline: the record's base commit is missing or not present in this repository`)
    return 1
  }
  out(JSON.stringify(deriveBaseFacts(source), null, 2))
  return 0
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2))
}
