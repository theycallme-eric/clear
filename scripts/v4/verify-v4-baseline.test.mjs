// TASK-001 (REQ-001; AC-V4-001-03, AC-V4-001-05, AC-V4-001-07): self-test for
// the read-only V4 baseline checker.
//
//   node --test scripts/v4/verify-v4-baseline.test.mjs
//
// The committed record is scripts/v4/v4-baseline.json. These cases hold:
//   - the committed record passes `--check` against the repository source at
//     its own base commit (read offline with git, never a backend);
//   - a missing, unparseable or incomplete record fails, naming what is wrong;
//   - every required RPC, screen and excluded-scope item is required;
//   - a route that is not the screen's plain name must be reconciled;
//   - a drifted signature, contract field, route or anchor fails;
//   - the scope and credential boundaries cannot be loosened silently;
//   - rows, user identifiers and credentials cannot be stored in the record;
//   - the checker itself opens no connection and reads no environment file.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  BASELINE_PATH,
  EXCLUDED_SCOPE,
  REQUIRED_FIELDS,
  REQUIRED_RPCS,
  REQUIRED_SCREENS,
  checkBaseline,
  deriveRouterPaths,
  deriveRpcSignatures,
  deriveSchemaFields,
  deriveTypeSignatures,
  findPrivateData,
  gitSource,
  validateRecord,
} from './verify-v4-baseline.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../..')
const script = join(here, 'verify-v4-baseline.mjs')
const committedText = readFileSync(resolve(repo, BASELINE_PATH), 'utf8')
const committed = JSON.parse(committedText)
const source = gitSource({ cwd: repo, commit: committed.base.commit })

const scratch = mkdtempSync(join(tmpdir(), 'v4-baseline-test-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

/** A deep copy of the committed record, changed by `edit`. */
function variant(edit) {
  const copy = structuredClone(committed)
  edit(copy)
  return copy
}

/** Problems `checkBaseline` reports for a record given as a value. */
function problemsFor(record) {
  return checkBaseline({ cwd: repo, record, source }).problems
}

function assertProblem(problems, pattern) {
  assert.ok(
    problems.some((problem) => pattern.test(problem)),
    `expected a problem matching ${pattern}; got:\n  ${problems.join('\n  ') || '(none)'}`,
  )
}

function runCli(args) {
  return spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf8' })
}

describe('the committed baseline record', () => {
  test('passes --check against the repository source at its base commit', () => {
    const result = checkBaseline({ cwd: repo, source })
    assert.deepEqual(result.problems, [])
    assert.equal(result.ok, true)
  })

  test('is bound to this body, task, criteria and integration base', () => {
    assert.equal(committed.task, 'TASK-001')
    assert.equal(committed.body, 'clear-workout-v4-20261203')
    assert.deepEqual(
      [...committed.acceptanceCriteria].sort(),
      ['AC-V4-001-03', 'AC-V4-001-05', 'AC-V4-001-07'],
    )
    assert.match(committed.base.commit, /^[0-9a-f]{40}$/)
    assert.equal(committed.base.repository, 'theycallme-eric/clear')
  })

  test('records every required RPC with a signature derived from the base migrations', () => {
    const recorded = new Map(committed.rpcSignatures.functions.map((fn) => [fn.name, fn]))
    const derived = deriveRpcSignatures(source, REQUIRED_RPCS)
    for (const name of REQUIRED_RPCS) {
      assert.ok(recorded.has(name), `${name} recorded`)
      assert.equal(recorded.get(name).signature, derived.get(name).signature, name)
      assert.equal(recorded.get(name).definedIn, derived.get(name).definedIn, name)
    }
  })

  test('records the generated types for every required RPC', () => {
    const types = deriveTypeSignatures(source, REQUIRED_RPCS)
    for (const fn of committed.rpcSignatures.functions) {
      assert.deepEqual(fn.generatedTypes, types.get(fn.name), fn.name)
    }
  })

  test('records every required screen at a path the base router serves', () => {
    const served = new Set(deriveRouterPaths(source))
    const recorded = new Map(committed.routes.screens.map((screen) => [screen.screen, screen]))
    for (const name of REQUIRED_SCREENS) {
      assert.ok(recorded.has(name), `${name} recorded`)
      assert.ok(served.has(recorded.get(name).path), `${name} at ${recorded.get(name).path}`)
    }
    // The two screens whose route is not their name are reconciled, not assumed.
    assert.equal(recorded.get('Setup').path, '/onboarding')
    assert.equal(recorded.get('Home').path, '/')
    const reconciled = new Set(committed.routes.reconciliation.map((entry) => entry.screen))
    assert.ok(reconciled.has('Setup'))
    assert.ok(reconciled.has('Home'))
  })

  test('records the generate-workout request and response fields from the base schemas', () => {
    const { request, response } = committed.generateWorkoutContract
    const schemas = source.read('src/state/schemas.ts')
    assert.deepEqual(request.fields, deriveSchemaFields(schemas, request.schema))
    assert.deepEqual(request.fields, [
      'request_id',
      'goal',
      'date',
      'focus',
      'requested_intensity',
      'requested_duration_mins',
      'location_id',
      'notes',
      'deload',
    ])
    assert.deepEqual(response.success.fields, ['requestId', 'acceptance'])
  })

  test('names the strict assembled-prompt size check location', () => {
    const { location } = committed.promptSizeCheck
    assert.equal(location.path, 'src/test/generation-prompt.test.ts')
    const text = source.read(location.path)
    assert.ok(text.includes(location.describe))
    assert.ok(text.includes(location.test))
  })

  test('re-commissions no incoming task, copies no V1 state and ships no fixture controller', () => {
    const scope = committed.scopeBoundary
    assert.deepEqual(scope.incomingTaskSet.recommissionedByV4, [])
    assert.equal(scope.incomingTaskSet.taskCount, 47)
    assert.equal(scope.retiredV1RunnerBody.resumed, false)
    assert.equal(scope.retiredV1RunnerBody.stateCopied, false)
    assert.deepEqual(scope.galleryFixtureControllers.inProductRoutes, [])
    assert.deepEqual(
      scope.excludedScope.map((entry) => entry.item),
      EXCLUDED_SCOPE,
    )
    assert.ok(scope.excludedScope.every((entry) => entry.status === 'not implemented'))
  })

  test('keeps credentialed verification at the controller boundary', () => {
    const boundary = committed.verificationBoundary
    assert.equal(boundary.workerCredentials, 'none')
    assert.equal(boundary.workerProductionConnection, false)
    assert.equal(boundary.workerLocalSkipIsPersistenceEvidence, false)
    assert.equal(boundary.credentialNamePresenceIsPersistenceEvidence, false)
  })

  test('contains no rows, user identifiers or credentials', () => {
    assert.deepEqual(findPrivateData(committedText), [])
  })
})

describe('a missing or incomplete record fails', () => {
  test('an absent record file fails', () => {
    const result = checkBaseline({ cwd: repo, recordPath: join(scratch, 'absent.json'), source })
    assert.equal(result.ok, false)
    assertProblem(result.problems, /baseline record is absent/)
  })

  test('an unparseable record file fails', () => {
    const path = join(scratch, 'broken.json')
    writeFileSync(path, '{ "task": "TASK-001", ')
    const result = checkBaseline({ cwd: repo, recordPath: path, source })
    assert.equal(result.ok, false)
    assertProblem(result.problems, /not valid JSON/)
  })

  for (const field of REQUIRED_FIELDS) {
    test(`removing required field ${field} fails`, () => {
      const problems = problemsFor(variant((record) => delete record[field]))
      assertProblem(problems, new RegExp(`missing or empty field: ${field}\\b`))
    })
  }

  test('an empty required string fails', () => {
    const problems = problemsFor(variant((record) => (record.backgroundProcessing.conclusion = '  ')))
    assertProblem(problems, /missing or empty field: backgroundProcessing\.conclusion/)
  })

  for (const name of REQUIRED_RPCS) {
    test(`omitting RPC ${name} fails`, () => {
      const problems = problemsFor(
        variant((record) => {
          record.rpcSignatures.functions = record.rpcSignatures.functions.filter((fn) => fn.name !== name)
        }),
      )
      assertProblem(problems, new RegExp(`missing required RPC ${name}\\b`))
    })
  }

  test('an RPC without its generated types fails', () => {
    const problems = problemsFor(
      variant((record) => delete record.rpcSignatures.functions[0].generatedTypes),
    )
    assertProblem(problems, /rpcSignatures\.functions\[0\]\.generatedTypes/)
  })

  for (const name of REQUIRED_SCREENS) {
    test(`omitting screen ${name} fails`, () => {
      const problems = problemsFor(
        variant((record) => {
          record.routes.screens = record.routes.screens.filter((screen) => screen.screen !== name)
        }),
      )
      assertProblem(problems, new RegExp(`missing required screen ${name}\\b`))
    })
  }

  test('a route that is not the screen name must be reconciled, not assumed', () => {
    const problems = problemsFor(
      variant((record) => {
        record.routes.reconciliation = record.routes.reconciliation.filter((entry) => entry.screen !== 'Setup')
      }),
    )
    assertProblem(problems, /Setup is \/onboarding, not \/setup; routes\.reconciliation must list it/)
  })

  for (const item of EXCLUDED_SCOPE) {
    test(`omitting excluded scope "${item}" fails`, () => {
      const problems = problemsFor(
        variant((record) => {
          record.scopeBoundary.excludedScope = record.scopeBoundary.excludedScope.filter(
            (entry) => entry.item !== item,
          )
        }),
      )
      assertProblem(problems, /scopeBoundary\.excludedScope is missing/)
    })
  }

  test('placeholder text fails', () => {
    const problems = problemsFor(variant((record) => (record.derivation = 'TBD later')))
    assertProblem(problems, /placeholder/)
  })
})

describe('the scope and credential boundaries cannot be loosened', () => {
  test('a re-commissioned incoming task fails', () => {
    const problems = problemsFor(
      variant((record) => record.scopeBoundary.incomingTaskSet.recommissionedByV4.push('incoming TASK-030')),
    )
    assertProblem(problems, /recommissionedByV4 must be empty/)
  })

  test('resumed or copied V1 Runner state fails', () => {
    for (const key of ['resumed', 'stateCopied', 'touched']) {
      const problems = problemsFor(variant((record) => (record.scopeBoundary.retiredV1RunnerBody[key] = true)))
      assertProblem(problems, new RegExp(`retiredV1RunnerBody\\.${key} must be false`))
    }
  })

  test('a gallery fixture controller in a product route fails', () => {
    const problems = problemsFor(
      variant((record) =>
        record.scopeBoundary.galleryFixtureControllers.inProductRoutes.push('src/dev/gallery-workout-v4.tsx'),
      ),
    )
    assertProblem(problems, /inProductRoutes must be empty/)
  })

  test('an excluded scope item marked anything but not implemented fails', () => {
    const problems = problemsFor(
      variant((record) => (record.scopeBoundary.excludedScope[0].status = 'implemented')),
    )
    assertProblem(problems, /must be "not implemented"/)
  })

  test('worker credentials or worker-local evidence fail', () => {
    const cases = [
      ['workerCredentials', 'service role', /workerCredentials must be "none"/],
      ['workerProductionConnection', true, /workerProductionConnection must be false/],
      ['workerLocalSkipIsPersistenceEvidence', true, /workerLocalSkipIsPersistenceEvidence must be false/],
      [
        'credentialNamePresenceIsPersistenceEvidence',
        true,
        /credentialNamePresenceIsPersistenceEvidence must be false/,
      ],
      ['controllerEnvironmentRemovedAfterVerification', false, /must be true/],
    ]
    for (const [key, value, pattern] of cases) {
      const problems = problemsFor(variant((record) => (record.verificationBoundary[key] = value)))
      assertProblem(problems, pattern)
    }
  })
})

describe('drift from the base source fails', () => {
  test('a recorded signature that differs from the base migrations fails', () => {
    const problems = problemsFor(
      variant((record) => {
        const fn = record.rpcSignatures.functions.find((entry) => entry.name === 'complete_session')
        fn.signature = 'public.complete_session(p_session_id uuid)'
      }),
    )
    assertProblem(problems, /RPC complete_session signature does not match the base source/)
  })

  test('a recorded security mode that differs from the base migrations fails', () => {
    const problems = problemsFor(
      variant((record) => {
        const fn = record.rpcSignatures.functions.find((entry) => entry.name === 'mutate_set_observation')
        fn.security = 'invoker'
      }),
    )
    assertProblem(problems, /RPC mutate_set_observation security does not match the base source/)
  })

  test('recorded generated types that differ from the base types fail', () => {
    const problems = problemsFor(
      variant((record) => {
        const fn = record.rpcSignatures.functions.find((entry) => entry.name === 'save_favorite')
        fn.generatedTypes.returns = 'string'
      }),
    )
    assertProblem(problems, /RPC save_favorite generatedTypes does not match the base source/)
  })

  test('a recorded migration chain that differs from the base fails', () => {
    const problems = problemsFor(variant((record) => (record.rpcSignatures.migrationChain.count += 1)))
    assertProblem(problems, /migration chain does not match the base source/)
  })

  test('a recorded contract field list that differs from the base schema fails', () => {
    const problems = problemsFor(
      variant((record) => record.generateWorkoutContract.request.fields.push('experience_level')),
    )
    assertProblem(problems, /generate-workout request fields do not match the base source/)
  })

  test('a recorded route the base router does not serve fails', () => {
    const problems = problemsFor(
      variant((record) => {
        record.routes.screens.find((screen) => screen.screen === 'Setup').path = '/setup'
      }),
    )
    assertProblem(problems, /\/setup for Setup is not served by src\/app\/router\.tsx at base/)
  })

  test('an anchor whose text is absent at base fails', () => {
    const problems = problemsFor(
      variant((record) => (record.promptSizeCheck.location.test = 'a test that does not exist')),
    )
    assertProblem(problems, /promptSizeCheck\.location\.test is not in src\/test\/generation-prompt\.test\.ts at base/)
  })

  test('an evidence anchor whose text is absent at base fails', () => {
    const problems = problemsFor(
      variant((record) => (record.promptSizeCheck.anchors[0].contains = 'no such text in the file')),
    )
    assertProblem(problems, /anchor not found at base/)
  })

  test('an absence anchor the base contradicts fails', () => {
    const problems = problemsFor(
      variant((record) => {
        record.backgroundProcessing.absent[0].absentFrom[0].pattern = 'create or replace function'
      }),
    )
    assertProblem(problems, /absence anchor contradicted at base/)
  })

  test('a base commit that is not in this repository fails', () => {
    const record = variant((copy) => (copy.base.commit = '0'.repeat(40)))
    const result = checkBaseline({ cwd: repo, record })
    assert.equal(result.ok, false)
    assertProblem(result.problems, /base commit 0{40} is not present/)
  })

  test('an anchor that names an environment file is refused, not read', () => {
    const problems = problemsFor(
      variant((record) => record.promptSizeCheck.anchors.push({ path: '.env.runner.local', contains: 'x' })),
    )
    assertProblem(problems, /refuses to read environment file \.env\.runner\.local/)
  })
})

describe('rows, user identifiers and credentials cannot be stored', () => {
  const samples = [
    ['a UUID', '2b9f0c3e-8d1a-4c5e-9f00-1a2b3c4d5e6f'],
    ['an email address', 'someone@example.org'],
    ['a JWT', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'],
    ['an API key', 'sk-ant-api03-abcdefghijklmnop'],
    ['a hosted project URL', 'abcdefghijklmnopqrst.supabase.co'],
    ['a connection string', 'postgresql://user@host:5432/db'],
  ]
  for (const [label, value] of samples) {
    test(`${label} in the record fails`, () => {
      const problems = problemsFor(variant((record) => (record.derivation = `${record.derivation} ${value}`)))
      assertProblem(problems, /private data/)
    })
  }

  test('role names such as service_role are not mistaken for credentials', () => {
    assert.deepEqual(findPrivateData('grantExecute: ["authenticated", "service_role"]'), [])
  })
})

describe('the checker is offline and read-only', () => {
  const text = readFileSync(script, 'utf8')

  test('imports only Node built-ins and the repository migration reader', () => {
    const imports = [...text.matchAll(/^import .* from '([^']+)'/gm)].map((match) => match[1])
    assert.ok(imports.length > 0)
    for (const specifier of imports) {
      assert.ok(
        specifier.startsWith('node:') || specifier === '../gen-types/schema.mjs',
        `unexpected import ${specifier}`,
      )
    }
  })

  test('opens no connection and reads no environment', () => {
    for (const forbidden of [/\bfetch\(/, /https?:/, /createClient/, /process\.env/, /node:(http|https|net|dns)/]) {
      assert.doesNotMatch(text, forbidden)
    }
  })

  test('validateRecord alone flags a structurally empty record', () => {
    const problems = validateRecord({})
    for (const field of REQUIRED_FIELDS) {
      assertProblem(problems, new RegExp(`missing or empty field: ${field}\\b`))
    }
  })
})

describe('the command line', () => {
  test('--check passes on the committed record', () => {
    const run = runCli(['--check'])
    assert.equal(run.status, 0, run.stdout + run.stderr)
    assert.match(run.stdout, /V4 baseline: OK/)
  })

  test('--check fails on a missing record', () => {
    const run = runCli(['--check', '--record', join(scratch, 'nope.json')])
    assert.equal(run.status, 1)
    assert.match(run.stdout + run.stderr, /baseline record is absent/)
  })

  test('--check fails on an incomplete record', () => {
    const path = join(scratch, 'incomplete.json')
    writeFileSync(path, JSON.stringify(variant((record) => delete record.routes), null, 2))
    const run = runCli(['--check', '--record', path])
    assert.equal(run.status, 1)
    assert.match(run.stdout + run.stderr, /missing or empty field: routes/)
  })

  test('an unknown option is refused', () => {
    const run = runCli(['--write'])
    assert.equal(run.status, 2)
    assert.match(run.stderr, /unknown option/)
  })

  test('with no option it prints the derived base facts as JSON and writes nothing', () => {
    const before = readFileSync(resolve(repo, BASELINE_PATH), 'utf8')
    const run = runCli([])
    assert.equal(run.status, 0, run.stderr)
    const derived = JSON.parse(run.stdout)
    assert.equal(derived.base, committed.base.commit)
    assert.deepEqual(Object.keys(derived.rpcs).sort(), [...REQUIRED_RPCS].sort())
    assert.equal(readFileSync(resolve(repo, BASELINE_PATH), 'utf8'), before)
  })
})
