import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

export const affected = [
  'auth-boundaries', 'hyrox-scan-review', 'hyrox-run-manual', 'hyrox-lift-manual', 'hyrox-row-units',
  'hyrox-correct', 'hyrox-calendar', 'hyrox-progress', 'hyrox-range', 'hyrox-weight-chart',
  'hyrox-weigh-in', 'hyrox-history', 'hyrox-streak',
]

export const filter = String.raw`(?:^|/)(?:${affected.join('|')}|clear-p2-[a-z-]+)\.spec\.ts$`
export function focused(id) {
  return new RegExp(filter).test(id.split(' :: ')[0])
}

// The hosted legacy proof asserts that the file picker is absent. Preserve
// its original assertions on the supported rollback build, and keep every
// other case (including the hosted reader scan) on the ordinary build.
export const modes = ['default', 'run-reader-off', 'synthetic-calendar']
const title = 'One scheduled run reopens with all five values after sign-out, fresh sign-in and reload'
export const legacy = 'hyrox-run-manual.spec.ts :: ' + title
// Only this intercepted, read-only month case inherits the repository's
// capture policy. The hosted owner check in the same file stays private.
export const calendar = 'hyrox-calendar.spec.ts :: @hx-calendar month, actual credit, selected summary, picker and return'
export const calendarTitle = 'mobile ' + calendar.replace(' :: ', ' ')
export const calendarFilter = new RegExp('^' + calendarTitle.replaceAll('.', '\\.') + '$')

export function onTarget(id, mode) {
  const target = id === legacy ? 'run-reader-off' : id === calendar ? 'synthetic-calendar' : 'default'
  return focused(id) && mode === target
}

export function selectionArgs(mode) {
  const exact = 'hyrox-run-manual\\.spec\\.ts ' + title + '$'
  if (mode === 'synthetic-calendar') return ['--workers=1', filter, '--grep', calendarFilter.source]
  const selection = mode === 'default' ? ['--grep-invert', exact + '|' + calendarFilter.source] : ['--grep', exact]
  return ['--workers=1', '--trace=off', filter, ...selection]
}

const required = {
  'sample-entry': 4, 'trusted-run': 4, 'trusted-lift': 2, isolation: 8,
  'run-review': 22, 'sample-lift': 2, coexistence: 1,
}
const pending = new Set(['run-review', 'sample-lift', 'coexistence'])

export function checkSelection(local, external, stage, root = process.cwd()) {
  if (!local.server || local.external || external.server || !external.external ||
      !local.selectedIds.length || !external.selectedIds.length) throw Error('Unexpected mobile target')
  const privateCase = id => /^clear-p2-|@clear-p2-|hyrox-scan-review\.spec\.ts :: (Reader disabled|Private run reader)/.test(id)
  if (external.selectedIds.some(privateCase)) throw Error('Private case on external target')
  for (const file of affected) {
    if (![local, external].every(s => s.selectedIds.some(id => id.startsWith(file + '.spec.ts :: ')))) {
      throw Error('Missing existing mobile suite ' + file)
    }
  }
  if (!local.selectedIds.some(id => id.includes('Hosted past run replays one reviewed mutation')) ||
      !local.selectedIds.some(id => id.includes('Off switch keeps manual run and lift logging'))) {
    throw Error('Missing authenticated scanner or rollback coverage')
  }
  if (stage === 'base') return
  for (const [suffix, min] of Object.entries(required)) {
    const name = 'clear-p2-' + suffix
    const file = name + '.spec.ts'
    if (stage === 'checkpoint' && pending.has(suffix) && !existsSync(resolve(root, 'e2e', file))) continue
    const ids = local.selectedIds.filter(id => id.startsWith(file + ' :: '))
    if (ids.length < min || ids.some(id => !id.includes('@' + name))) throw Error('Missing required ' + name + ' cases')
  }
}

export function requireGreen(comparison, before, after) {
  if (before !== 0 || after !== 0 || comparison.ok !== true) throw Error('Mobile verification failed')
}
