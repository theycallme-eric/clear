import { isDeepStrictEqual } from 'node:util'
import { compareMobileReports } from '../clear-p2-comparison.mjs'
import { modes, onTarget } from './policy.mjs'

export function outcome(inventory, execution) {
  const { input, hashes, targets } = inventory
  const results = []
  const runs = {}
  for (const mode of modes) {
    const { exit, status, filters, external, server, playwright, rows, mode: actualMode } = execution[mode]
    const selectedIds = input.selectedIds.filter(id => onTarget(id, mode))
    if (actualMode !== mode || external || !server || !isDeepStrictEqual(filters, targets[mode].filters) ||
        playwright !== input.versions.playwright || !selectedIds.length ||
        !isDeepStrictEqual(rows.map(row => row.id).sort(), selectedIds)) {
      throw Error('Execution differs from mobile target discovery')
    }
    runs[mode] = { selectedIds, exit, status }
    results.push(...rows.map(({ id, attempts }) => ({ id, attempts, assertionHash: hashes[id.split(' :: ')[0]] })))
  }
  const failed = Object.values(runs).find(run => run.exit !== 0 || run.status !== 'passed')
  return { report: { ...input, results }, targets: runs,
    exit: failed ? (failed.exit || 1) : 0, status: failed ? 'failed' : 'passed' }
}

export function compare(base, candidate) {
  const comparison = compareMobileReports(base.report, candidate.report)
  for (const [key, record] of [['Baseline', base], ['Candidate', candidate]]) {
    if (record.exit !== 0 || record.status !== 'passed') comparison.problems.push(key + ' runner failed')
    for (const mode of modes) {
      const run = record.targets[mode]
      const expected = record.report.selectedIds.filter(id => onTarget(id, mode))
      if (!expected.length || !isDeepStrictEqual(run.selectedIds, expected) || run.exit !== 0 || run.status !== 'passed') {
        comparison.problems.push(key + ' ' + mode + ' runner failed')
      }
    }
  }
  return { ...comparison, ok: comparison.ok && comparison.problems.length === 0,
    targets: { base: base.targets, candidate: candidate.targets },
    baselineExit: base.exit, candidateExit: candidate.exit }
}
