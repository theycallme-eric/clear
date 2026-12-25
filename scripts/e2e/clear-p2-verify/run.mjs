import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { filter } from './policy.mjs'

const reporter = '--reporter=' + resolve(import.meta.dirname, 'reporter.mjs')

function capture(root, list, external) {
  // External discovery never launches a browser or contacts a deployment.
  // Do not forward CI secrets to this synthetic discovery-only target.
  const env = external ? {
    PATH: process.env.PATH, HOME: process.env.HOME, E2E_BASE_URL: 'https://preview.invalid',
  } : { ...process.env, PLAYWRIGHT_NO_COPY_PROMPT: '1' }
  const result = spawnSync(list ? 'npx' : 'npm', list
    ? ['playwright', 'test', '--project=mobile', '--list', reporter]
    : ['run', 'e2e', '--', '--workers=1', filter, reporter], {
    cwd: root, env, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  })
  const lines = result.stdout?.split('\n').filter(line => line.startsWith('CLEAR_MOBILE '))
  if (lines?.length !== 1) throw Error('Missing mobile ' + (list ? 'discovery' : 'execution') + ' report')
  const { rows, ...config } = JSON.parse(lines[0].slice('CLEAR_MOBILE '.length))
  return { ...config, rows, exit: result.status }
}

export function discover(root, external) {
  const { rows, ...metadata } = capture(root, true, external)
  const selectedIds = rows.map(row => row.id).sort()
  if (metadata.exit !== 0 || metadata.status !== 'passed' || !selectedIds.length ||
      new Set(selectedIds).size !== selectedIds.length) throw Error('Invalid mobile discovery')
  return { ...metadata, selectedIds }
}

export function execute(root) {
  return capture(root, false, false)
}
