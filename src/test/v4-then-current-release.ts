/**
 * V4 TASK-020 — the then-current release, offline: the V4 base commit's own
 * source (`THEN_CURRENT_RELEASE.commit`), read out of this repository's git
 * history and imported as code, so the fallback rehearsal runs the functions,
 * readers and schema the release falls back to rather than a description of
 * them.
 *
 * `git archive` writes the commit's runtime and test-support trees into a
 * scratch directory under `node_modules/.cache` (inside the workspace, so Vite
 * serves it and bare imports resolve to the same installed packages; never
 * committed). Its own `package.json` makes it its own repository root, so the
 * then-current schema reader reads the then-current migrations and the
 * then-current composition lane reads the then-current seed and recordings.
 * Nothing here opens a network connection.
 *
 * The history is required, not optional: CI checks out with `fetch-depth: 0`,
 * and a checkout without the commit fails the rehearsal loudly rather than
 * skipping it.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { THEN_CURRENT_RELEASE } from '../state/v4-fallback-set'

export const REPO_ROOT = resolve(import.meta.dirname, '../..')

/** Everything the then-current functions, readers, schema reader and lane import or read. */
const THEN_CURRENT_PATHS = [
  'package.json',
  'src/state',
  'src/data',
  'src/test',
  'supabase/functions',
  'supabase/migrations',
  'supabase/seed',
  'scripts/gen-types',
  'scripts/catalog-seed',
] as const

export const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim()

/** A file as it stands at a commit, byte for byte. */
export const gitShow = (commit: string, path: string): Buffer =>
  execFileSync('git', ['show', `${commit}:${path}`], { cwd: REPO_ROOT, maxBuffer: 64 * 1024 * 1024 })

export interface ThenCurrentRelease {
  readonly commit: string
  /** The scratch root the commit's trees were written to. */
  readonly root: string
  /** Imports a module of the then-current release by its repository path. */
  load<T = Record<string, unknown>>(path: string): Promise<T>
  /** Removes the scratch tree. */
  dispose(): void
}

export function checkoutThenCurrentRelease(commit: string = THEN_CURRENT_RELEASE.commit): ThenCurrentRelease {
  // Fails here, naming the commit, when the history does not hold it.
  git('cat-file', '-e', `${commit}^{commit}`)

  const cache = join(REPO_ROOT, 'node_modules', '.cache')
  mkdirSync(cache, { recursive: true })
  const root = realpathSync(mkdtempSync(join(cache, 'clear-v4-then-current-')))
  const archive = execFileSync('git', ['archive', '--format=tar', commit, ...THEN_CURRENT_PATHS], {
    cwd: REPO_ROOT,
    maxBuffer: 256 * 1024 * 1024,
  })
  execFileSync('tar', ['-x', '-C', root], { input: archive, maxBuffer: 16 * 1024 * 1024 })

  return {
    commit,
    root,
    async load<T>(path: string): Promise<T> {
      const file = join(root, path)
      if (!existsSync(file)) throw new Error(`the then-current release has no ${path}`)
      return (await import(/* @vite-ignore */ pathToFileURL(file).href)) as T
    },
    dispose() {
      rmSync(root, { recursive: true, force: true })
    },
  }
}
