import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'

// Only keep comparison metadata. Raw Playwright errors, output and attachments
// may contain private material and must never become part of this record.
const text = z.string().min(1).refine(value => value === value.trim())
const attempt = z.object({
  retry: z.int().nonnegative(),
  status: z.enum(['passed', 'failed', 'timedOut', 'interrupted', 'skipped']),
})
const report = z.object({
  target: text,
  project: z.literal('mobile'),
  revision: text,
  filters: z.array(text),
  versions: z.record(text, text).refine(value => Object.keys(value).length > 0),
  selectedIds: z.array(text),
  results: z.array(z.object({
    id: text,
    assertionHash: text,
    attempts: z.array(attempt),
  })),
})
const policy = z.strictObject({
  renames: z.array(z.object({
    oldId: text, newId: text, requirement: text, reason: text, replacementProof: text,
  })).default([]),
  expectedSkips: z.array(text).default([]),
  ownerUat: z.array(z.object({
    id: text, kind: z.enum(['look', 'wording']), note: text,
  })).default([]),
})

function parse(schema, input, label, problems) {
  const parsed = schema.safeParse(input)
  if (parsed.success) return parsed.data
  for (const issue of parsed.error.issues) {
    problems.push(`Invalid ${label} ${issue.path.join('.')}`)
  }
  return null
}

function inspect(run, side, expectedSkips, problems) {
  const selected = new Set(run.selectedIds)
  const executed = new Map()
  const failures = new Set()
  const skips = new Set()
  if (selected.size !== run.selectedIds.length) problems.push(`${side}: duplicate selection`)

  for (const test of run.results) {
    const { id, attempts } = test
    if (!selected.has(id)) problems.push(`${side}: unselected result ${id}`)
    if (executed.has(id)) problems.push(`${side}: duplicate result ${id}`)
    executed.set(id, test)
    if (!attempts.length) problems.push(`${side}: no attempts for ${id}`)
    for (const [index, { retry, status }] of attempts.entries()) {
      if (retry !== index) problems.push(`${side}: incomplete retry history for ${id}`)
      if (status === 'skipped') {
        skips.add(id)
        if (!expectedSkips.has(id) || attempts.length !== 1) {
          problems.push(`${side}: unexpected skip ${id}`)
        }
      } else if (status !== 'passed') {
        failures.add(id)
        problems.push(`${side}: ${id} ${status} on attempt ${retry}`)
      }
    }
  }
  for (const id of selected) {
    if (!executed.has(id)) problems.push(`${side}: missing execution ${id}`)
  }
  if (![...selected].some(id => !expectedSkips.has(id))) {
    problems.push(`${side}: zero required cases`)
  }
  return { selected, executed, failures, skips }
}

// Only a newly selected replacement can stand in for a removed case.
// Never let a surviving test or a shared replacement absorb lost coverage.
function mapRenames(renames, before, after, problems) {
  const replacements = new Map()
  const used = new Set()
  for (const { oldId, newId } of renames) {
    if (!before.selected.has(oldId) || after.selected.has(oldId) ||
        before.selected.has(newId) || !after.selected.has(newId) ||
        replacements.has(oldId) || used.has(newId) || after.skips.has(newId)) {
      problems.push(`Invalid rename ${oldId} to ${newId}`)
      continue
    }
    replacements.set(oldId, newId)
    used.add(newId)
  }
  return replacements
}

/**
 * Compare one lane at a time. Supply ordered effective filters, an independent
 * selection (selectedIds) and the full attempt history from actual execution.
 * assertionHash should cover the test source including shared assertion helpers.
 * expectedSkips is an explicit lane policy, never inferred from a failed run.
 * Callers must also enforce the runner's exit status. ok covers case evidence
 * only. Review assertionChanges and renames against the two revisions separately.
 */
export function compareMobileReports(baseInput, candidateInput, options = {}) {
  const problems = []
  const base = parse(report, baseInput, 'base', problems)
  const candidate = parse(report, candidateInput, 'candidate', problems)
  const { renames, expectedSkips, ownerUat } =
    parse(policy, options, 'policy', problems) ?? policy.parse({})
  const evidence = { base, candidate, problems, renames, expectedSkips, ownerUat }
  if (!base || !candidate) return { ...evidence, ok: false, assertionChanges: [] }

  const allowed = new Set(expectedSkips)
  const before = inspect(base, 'base', allowed, problems)
  const after = inspect(candidate, 'candidate', allowed, problems)
  if (base.target !== candidate.target) {
    problems.push('Different mobile targets')
    return { ...evidence, ok: false, assertionChanges: [] }
  }
  if (!isDeepStrictEqual(base.filters, candidate.filters)) problems.push('Selection filters changed')

  const replacements = mapRenames(renames, before, after, problems)
  const assertionChanges = []
  const recurring = new Set()
  for (const oldId of before.selected) {
    const newId = replacements.get(oldId) ?? oldId
    if (!after.selected.has(newId)) {
      problems.push(`Missing selection or unmapped rename: ${oldId}`)
      continue
    }
    if (after.skips.has(newId) && !before.skips.has(oldId)) {
      problems.push(`New skip: ${newId}`)
    }
    if (before.failures.has(oldId) && after.failures.has(newId)) recurring.add(newId)
    const previous = before.executed.get(oldId)
    const current = after.executed.get(newId)
    if (previous && current && previous.assertionHash !== current.assertionHash) {
      assertionChanges.push({
        oldId, newId, before: previous.assertionHash, after: current.assertionHash,
      })
    }
  }
  return {
    ...evidence, ok: problems.length === 0, assertionChanges,
    baselineFailures: [...before.failures],
    recurringFailures: [...recurring],
    regressions: [...after.failures].filter(id => !recurring.has(id)),
  }
}
