import { describe, expect, it } from 'vitest'
import { compareMobileReports } from '../../scripts/e2e/clear-p2-comparison.mjs'

const run = 'run.spec.ts > log run'
const lift = 'lift.spec.ts > correct weight'
const renamed = 'run.spec.ts > log planned run'
const rename = {
  oldId: run,
  newId: renamed,
  requirement: 'REQ-003',
  reason: 'Make the planned path explicit',
  replacementProof: 'run.spec.ts > log planned run checks readback and linked completion',
}

function result(id: string, ...statuses: string[]) {
  return {
    id, assertionHash: 'spec-source-a',
    attempts: statuses.map((status, retry) => ({ retry, status })),
  }
}

function report(revision: string, ...results: ReturnType<typeof result>[]) {
  return {
    target: 'trusted-local', project: 'mobile', revision,
    filters: ['--project=mobile', '--grep-invert=paid'],
    versions: { playwright: '1.60.0', node: '24.0.0' },
    selectedIds: results.map(({ id }) => id),
    results,
  }
}

const base = report('base', result(run, 'passed'), result(lift, 'passed'))
const candidate = { ...base, revision: 'head' }
const replacement = report('head', result(lift, 'passed'), result(renamed, 'passed'))

describe('AC-051 compares selections to executed mobile cases on one target', () => {
  it('preserves both records, allows additions and ignores execution order', () => {
    const next = report('head', result(lift, 'passed'), result(run, 'passed'), result('extra', 'passed'))
    expect(compareMobileReports(base, next)).toMatchObject({
      ok: true, base, candidate: next, problems: [], assertionChanges: [],
    })
  })

  it.each([
    ['unlike target', { target: 'deployed' }],
    ['unlike project', { project: 'other' }],
    ['narrower filter despite equal counts', { filters: [...base.filters, '--grep=run'] }],
    ['missing filters', { filters: undefined }],
    ['no revision', { revision: ' ' }],
    ['no versions', { versions: {} }],
    ['no selected cases', { selectedIds: [], results: [] }],
    ['no execution', { results: [] }],
    ['missing execution', { results: [result(run, 'passed')] }],
    ['empty attempt history', { results: [result(run), result(lift, 'passed')] }],
    ['unknown outcome', { results: [result(run, 'unknown'), result(lift, 'passed')] }],
    ['missing assertion evidence', { results: [{ ...base.results[0], assertionHash: '' }, base.results[1]] }],
    ['duplicate selection', { selectedIds: [run, lift, lift] }],
    ['duplicate execution', { results: [...base.results, result(lift, 'passed')] }],
    ['unselected execution', { results: [...base.results, result('extra', 'passed')] }],
    ['omitted selection', { selectedIds: [run], results: [result(run, 'passed')] }],
    ['unmapped rename', replacement],
  ])('rejects %s', (_reason, change) => {
    expect(compareMobileReports(base, { ...candidate, ...change }).ok).toBe(false)
  })

  it('never attributes failures from an unlike target to the same baseline case', () => {
    const broken = report('base', result(run, 'failed'))
    const deployed = { ...broken, revision: 'head', target: 'deployed' }
    const evidence = compareMobileReports(broken, deployed)
    expect(evidence).toMatchObject({ ok: false, base: broken, candidate: deployed })
    expect(evidence).not.toHaveProperty('recurringFailures')
    expect(evidence).not.toHaveProperty('regressions')
  })

  it('also rejects an empty baseline or a baseline made from discovery alone', () => {
    expect(compareMobileReports(report('base'), candidate).ok).toBe(false)
    expect(compareMobileReports({ ...base, results: [] }, candidate).ok).toBe(false)
  })

  it('retains a target-specific expected skip without counting it as required proof', () => {
    const partial = report('base', result(run, 'skipped'), result(lift, 'passed'))
    const options = { expectedSkips: [run] }
    expect(compareMobileReports(partial, { ...partial, revision: 'head' }, options))
      .toMatchObject({ ok: true, base: partial, candidate: { results: partial.results } })
    expect(compareMobileReports(partial, partial).ok).toBe(false)
    expect(compareMobileReports(base, partial, options).ok).toBe(false)
    const empty = report('base', result(run, 'skipped'))
    expect(compareMobileReports(empty, empty, options).ok).toBe(false)
  })

  it.each(['failed', 'timedOut', 'interrupted', 'skipped'])('blocks %s even on retry success', status => {
    const next = report('head', result(run, status, 'passed'), result(lift, 'passed'))
    expect(compareMobileReports(base, next)).toMatchObject({ ok: false, candidate: next })
  })

  it('cannot present a successful retry alone as the first attempt', () => {
    const lastOnly = result(run, 'passed')
    lastOnly.attempts[0].retry = 1
    expect(compareMobileReports(base, report('head', lastOnly, result(lift, 'passed'))).ok).toBe(false)
  })
})

describe('AC-052 preserves failures and separates review evidence', () => {
  it('blocks a baseline failure even when fixed and distinguishes recurring from new failures', () => {
    const broken = report('base', result(run, 'failed', 'passed'), result(lift, 'passed'))
    expect(compareMobileReports(broken, candidate)).toMatchObject({
      ok: false, base: broken, baselineFailures: [run], regressions: [],
    })
    const next = report('head', result(renamed, 'failed'), result(lift, 'timedOut'))
    expect(compareMobileReports(broken, next, { renames: [rename] })).toMatchObject({
      ok: false, base: broken, candidate: next,
      baselineFailures: [run], recurringFailures: [renamed], regressions: [lift],
    })
  })

  it.each(Object.keys(rename))('requires a nonblank rename %s', field => {
    const incomplete = { ...rename, [field]: ' ' }
    expect(compareMobileReports(base, replacement, { renames: [incomplete] }).ok).toBe(false)
  })

  it('rejects stale, many-to-one, duplicate and unexecuted replacements', () => {
    for (const renames of [
      [{ ...rename, oldId: 'unknown' }], [{ ...rename, newId: lift }],
      [rename, rename], [rename, { ...rename, oldId: lift }],
    ]) expect(compareMobileReports(base, replacement, { renames }).ok).toBe(false)
    const collapsed = report('head', result(renamed, 'passed'))
    expect(compareMobileReports(base, collapsed, {
      renames: [rename, { ...rename, oldId: lift }],
    }).ok).toBe(false)
    const missing = { ...replacement, results: [result(lift, 'passed')] }
    expect(compareMobileReports(base, missing, { renames: [rename] }).ok).toBe(false)
  })

  it('accepts an executed one-to-one rename and surfaces changed assertions to review', () => {
    const next = { ...replacement, results: [
      { ...result(lift, 'passed'), assertionHash: 'spec-source-b' },
      { ...result(renamed, 'passed'), assertionHash: 'spec-source-c' },
    ] }
    const evidence = compareMobileReports(base, next, { renames: [rename] })
    expect(evidence).toMatchObject({ ok: true, renames: [rename] })
    expect(evidence.assertionChanges).toEqual([
      { oldId: run, newId: renamed, before: 'spec-source-a', after: 'spec-source-c' },
      { oldId: lift, newId: lift, before: 'spec-source-a', after: 'spec-source-b' },
    ])
  })

  it('keeps look and wording observations separate and never uses them as waivers', () => {
    const ownerUat = [
      { id: run, kind: 'wording', note: 'Old button label' },
      { id: lift, kind: 'look', note: 'Old spacing' },
    ]
    expect(compareMobileReports(base, candidate, { ownerUat })).toMatchObject({ ok: true, ownerUat })
    const next = report('head', result(run, 'failed'), result(lift, 'skipped'))
    expect(compareMobileReports(base, next, { ownerUat })).toMatchObject({
      ok: false, ownerUat, regressions: [run],
    })
  })

  it('never copies raw reporter diagnostics or attachments into comparison evidence', () => {
    const next = report('head', result(run, 'failed'), result(lift, 'passed'))
    const attempt = { retry: 0, status: 'failed', error: 'private-detail', attachments: ['private-detail'] }
    next.results[0].attempts = [attempt]
    const evidence = compareMobileReports(base, next)
    expect(evidence.ok).toBe(false)
    expect(JSON.stringify(evidence)).not.toContain('private-detail')
  })
})
