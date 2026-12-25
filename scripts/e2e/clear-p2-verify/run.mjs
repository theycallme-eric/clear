import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { calendarFilter, modes, onTarget, selectionArgs } from './policy.mjs'

const reporter = '--reporter=' + resolve(import.meta.dirname, 'reporter.mjs')
const config = '--config=' + resolve(import.meta.dirname, 'mobile.config.mjs')

function capture(root, list, external, mode) {
  // External discovery never launches a browser or contacts a deployment.
  // Do not forward CI secrets to this synthetic discovery-only target.
  const env = external ? {
    PATH: process.env.PATH, HOME: process.env.HOME, E2E_BASE_URL: 'https://preview.invalid',
  } : { ...process.env, PLAYWRIGHT_NO_COPY_PROMPT: '1' }
  const output = mode && mkdtempSync(resolve(root, 'node_modules/.clear-p2-check-'))
  try {
    const selection = mode ? [config, '--output=' + output, ...selectionArgs(mode)] : []
    if (mode) env.CLEAR_P2_CONTROLLED_MODE = mode
    const result = spawnSync(list ? 'npx' : 'npm', list
      ? ['playwright', 'test', '--project=mobile', '--list', ...selection, reporter]
      : ['run', 'e2e', '--', ...selection, reporter], {
      cwd: root, env, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    })
    const lines = result.stdout?.split('\n').filter(line => line.startsWith('CLEAR_MOBILE '))
    if (lines?.length !== 1) throw Error('Missing mobile ' + (list ? 'discovery' : 'execution') + ' report')
    const { rows, ...metadata } = JSON.parse(lines[0].slice('CLEAR_MOBILE '.length))
    if (mode && metadata.mode !== mode) throw Error('Wrong local mobile server mode')
    return { ...metadata, rows, exit: result.status }
  } finally {
    // No raw failure output, including Playwright's automatic source frames.
    if (output) rmSync(output, { recursive: true, force: true })
  }
}

export function discover(root, external, mode = undefined) {
  const { rows, ...metadata } = capture(root, true, external, mode)
  const selectedIds = rows.map(row => row.id).sort()
  if (metadata.exit !== 0 || metadata.status !== 'passed' || !selectedIds.length ||
      new Set(selectedIds).size !== selectedIds.length) throw Error('Invalid mobile discovery')
  return { ...metadata, selectedIds }
}

export function discoverTargets(root, local) {
  return Object.fromEntries(modes.map(mode => {
    const match = discover(root, false, mode)
    const expected = local.selectedIds.filter(id => onTarget(id, mode))
    const filters = [...local.filters]
    if (mode === 'synthetic-calendar') filters[0] = String(calendarFilter)
    if (!isDeepStrictEqual(match.selectedIds, expected) || !isDeepStrictEqual(match.filters, filters)) {
      throw Error('Unexpected mobile target selection')
    }
    return [mode, match]
  }))
}

export function execute(root) {
  return Object.fromEntries(modes.map(mode => [mode, capture(root, false, false, mode)]))
}
