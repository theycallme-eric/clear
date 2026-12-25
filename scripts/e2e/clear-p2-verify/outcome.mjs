import { isDeepStrictEqual } from 'node:util'
import { compareMobileReports } from '../clear-p2-comparison.mjs'

export function outcome(inventory, execution) {
  const { input, hashes, local } = inventory
  const { exit, status, filters, external, server, playwright, rows } = execution
  if (external || !server || !isDeepStrictEqual(filters, local.filters) || playwright !== input.versions.playwright) {
    throw Error('Execution selection settings differ from discovery')
  }
  const results = rows.map(({ id, attempts }) => ({ id, attempts, assertionHash: hashes[id.split(' :: ')[0]] }))
  return { report: { ...input, results }, exit, status }
}

export function compare(base, candidate) {
  const comparison = compareMobileReports(base.report, candidate.report)
  if (base.exit !== 0 || base.status !== 'passed') comparison.problems.push('Baseline runner failed')
  if (candidate.exit !== 0 || candidate.status !== 'passed') comparison.problems.push('Candidate runner failed')
  return { ...comparison, ok: comparison.ok && comparison.problems.length === 0,
    baselineExit: base.exit, candidateExit: candidate.exit }
}
