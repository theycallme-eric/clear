import { isDeepStrictEqual } from 'node:util'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { digest, inventory, verifyRoot } from './clear-p2-verify/revision.mjs'
import { compare, outcome } from './clear-p2-verify/outcome.mjs'
import { execute } from './clear-p2-verify/run.mjs'
import { requireGreen } from './clear-p2-verify/policy.mjs'

const [basePath, evidencePath, option, ...extra] = process.argv.slice(2)
const stage = option === '--checkpoint' ? 'checkpoint' : 'final'
const say = message => process.stdout.write(message + '\n')
const save = (path, report) => writeFileSync(path, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 })

function run() {
  if (!basePath || !evidencePath || extra.length || (option && option !== '--checkpoint')) {
    throw Error('Expected baseline directory and evidence directory')
  }
  const before = resolve(basePath)
  const after = process.cwd()
  const evidence = resolve(evidencePath)
  mkdirSync(evidence, { recursive: true, mode: 0o700 })
  const dir = mkdtempSync(resolve(evidence, 'run-'))
  say('Mobile ' + stage + ' evidence in ' + dir)
  const base = inventory(before, 'base')
  const candidate = inventory(after, stage)
  save(resolve(dir, 'discovery.json'), { base, candidate })
  if (!isDeepStrictEqual(base.external.selectedIds, candidate.external.selectedIds)) {
    throw Error('Deployed selection changed')
  }
  if (!isDeepStrictEqual(base.input.filters, candidate.input.filters)) throw Error('Local filters changed')
  function runOnce(root, selection) {
    const { revision, selectedIds } = selection.input
    say('Executing ' + selectedIds.length + ' selected mobile cases at ' + revision)
    const record = outcome(selection, execute(root))
    if (verifyRoot(root) !== revision) throw Error('Revision changed during execution')
    return record
  }

  // A trusted controller directory is scoped to one body. Bind reuse to fresh
  // full discovery, versions, filters, source hashes and the pinned test target.
  // Preserve failed baseline attempts too. Never overwrite an earlier run.
  const cache = resolve(evidence, 'baseline-' + digest(JSON.stringify(base)) + '.json')
  let old
  if (existsSync(cache)) {
    const saved = JSON.parse(readFileSync(cache, 'utf8'))
    if (!isDeepStrictEqual(saved.selection, base)) throw Error('Unmatched cached baseline')
    old = saved.outcome
    const { results, ...input } = old.report
    if (!isDeepStrictEqual(input, base.input) || results.some(row => row.assertionHash !== base.hashes[row.id.split(' :: ')[0]])) {
      throw Error('Unmatched cached execution')
    }
    say('Reusing matching baseline at ' + base.input.revision)
  } else {
    old = runOnce(before, base)
    save(cache, { selection: base, outcome: old })
  }
  save(resolve(dir, 'base.json'), old)
  const current = runOnce(after, candidate)
  save(resolve(dir, 'candidate.json'), current)
  const comparison = compare(old, current)
  save(resolve(dir, 'comparison.json'), { ...comparison, stage })
  say('Mobile ' + stage + ' comparison, ' + comparison.problems.length + ' problems, ' +
    comparison.assertionChanges.length + ' changed assertions for review')
  requireGreen(comparison, old.exit, current.exit)
}

try {
  run()
} catch {
  // Do not echo child errors or test inputs into a shared report.
  say('Mobile comparison failed. Check pinned worktrees, staged target and normalized evidence.')
  process.exitCode = 1
}
