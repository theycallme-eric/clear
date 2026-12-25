import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve, relative, dirname } from 'node:path'
import ts from 'typescript'
import { LOCAL_BASE_URL, readE2eEnv } from '../env.mjs'
import { checkSelection, focused, modes, selectionArgs } from './policy.mjs'
import { discover, discoverTargets } from './run.mjs'

export const baseline = '5906bba11e711c4dc6819a592ea14e19c564c8fe'
const pin = 'ac385a8e338f2f2b2564a3d8a07db976cf897870a79ac4b31cf8f9e1705f704b'
export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const json = path => JSON.parse(readFileSync(path, 'utf8'))

export function verifyRoot(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  if (git('status', '--porcelain') || !existsSync(resolve(root, 'node_modules/.bin/playwright'))) {
    throw Error('Clean installed worktrees required')
  }
  git('merge-base', '--is-ancestor', baseline, 'HEAD')
  const env = readE2eEnv(process.env, root)
  if (!existsSync(resolve(root, '.env.runner.local')) || env.usesExternalTarget || env.baseURL !== LOCAL_BASE_URL ||
    !env.hasBackend || digest(env.url) !== pin) throw Error('Controller-staged isolated target required')
  for (const [key, expected] of [[env.anonKey, 'anon'], [env.serviceRoleKey, 'service_role']]) {
    const parts = key.split('.')
    const { role, ref } = JSON.parse(Buffer.from(parts[1], 'base64url').toString())
    if (parts.length !== 3 || role !== expected || ref !== new URL(env.url).hostname.split('.')[0]) {
      throw Error('Unexpected test credentials')
    }
  }
  return git('rev-parse', 'HEAD')
}

// Hash the test source and all reachable local helpers, including shared
// assertions and re-exports. Changes warrant review, never automatic credit.
export function assertions(root, selectedIds) {
  const cache = new Map()
  const hashes = {}
  function collect(path, seen) {
    if (seen.has(path)) return
    seen.add(path)
    if (!cache.has(path)) {
      const source = readFileSync(path, 'utf8')
      const imports = ts.preProcessFile(source, true, true).importedFiles
        .filter(item => item.fileName.startsWith('.'))
        .map(item => resolve(dirname(path), item.fileName))
        .map(file => ['', '.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.tsx', '/index.js']
          .map(suffix => file + suffix).find(p => statSync(p, { throwIfNoEntry: false })?.isFile()))
        .filter(Boolean)
      cache.set(path, { imports, hash: digest(source) })
    }
    for (const imported of cache.get(path).imports) collect(imported, seen)
  }
  for (const id of selectedIds) {
    const file = id.split(' :: ')[0]
    if (hashes[file]) continue
    const seen = new Set()
    collect(resolve(root, 'e2e', file), seen)
    hashes[file] = digest(JSON.stringify([...seen].sort().map(path => [relative(root, path), cache.get(path).hash])))
  }
  return hashes
}

export function inventory(root, stage) {
  const revision = verifyRoot(root)
  if ((stage === 'base') !== (revision === baseline)) throw Error('Wrong revision')
  if (stage === 'checkpoint' && existsSync(resolve(root, 'e2e/clear-p2-coexistence.spec.ts'))) {
    throw Error('Final verification required')
  }
  const local = discover(root, false)
  const external = discover(root, true)
  checkSelection(local, external, stage, root)
  const selectedIds = local.selectedIds.filter(focused)
  const targets = discoverTargets(root, local)
  const versions = {
    node: process.version, platform: process.platform + '-' + process.arch,
    playwright: local.playwright,
    chromium: json(resolve(root, 'node_modules/playwright-core/browsers.json')).browsers
      .find(item => item.name === 'chromium-headless-shell').browserVersion,
    vite: json(resolve(root, 'node_modules/vite/package.json')).version,
    design: json(resolve(root, 'src/design-system/package.json')).version,
    lockfile: digest(readFileSync(resolve(root, 'package-lock.json'))),
  }
  const filters = ['--project=mobile', ...local.filters.map(item => item || '(none)'),
    ...modes.flatMap(mode => ['target:' + mode, 'capture:' + targets[mode].capture, ...selectionArgs(mode)])]
  const input = { revision, target: 'clear-hyrox-test/local', project: 'mobile', versions, filters, selectedIds }
  return { input, local, external, targets, hashes: assertions(root, selectedIds) }
}
