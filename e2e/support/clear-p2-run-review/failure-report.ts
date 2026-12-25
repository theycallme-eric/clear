import { spawnSync } from 'node:child_process'
import type { JSONReport } from '@playwright/test/reporter'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect } from '../../fixtures'

// Run beneath the parent Playwright process's host lock. No inherited test
// backend, report path, trace overrides or Playwright worker identity.
export function failureReport() {
  const output = mkdtempSync(resolve('node_modules/.clear-p2-failure-'))
  try {
    const child = spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test',
      '--config', 'e2e/support/clear-p2-run-review/failure.config.ts', '--project=mobile',
      '--output', output, '--retries=0'], {
      encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME }, timeout: 45_000,
    })
    expect(child.status).toBe(1)
    const raw = child.stdout
    let report: JSONReport
    try { report = JSON.parse(raw) } catch { throw Error('Missing disposable report') }
    expect(report.suites.length).toBe(1)
    expect(report.errors.length).toBe(0)
    const results = report.suites[0].specs[0].tests[0].results
    expect(results.length).toBe(1)
    const [result] = results
    expect(result.status === 'failed' && result.errors.length === 1 &&
      result.error?.message?.includes('Controlled failure after recognition')).toBe(true)
    const files = readdirSync(output, { recursive: true, withFileTypes: true })
    // Playwright still emits a Markdown source frame when its automatic
    // page snapshot is off. Inspect the bytes before deleting the directory.
    const sensitive = /page snapshot|privatequartz|outdoor run|workout time|active calories|(?<![\d:])(?:25:10|5:02)(?![\d:])|145 bpm|172 spm|198 bpm|data:image|image\/(png|jpeg)|iVBORw0KGgo|\/9j\//i
    let leaks = Number(sensitive.test(raw + child.stderr)) + result.stdout.length + result.stderr.length
    const paths = new Set<string>()
    for (const file of files) {
      if (file.isDirectory()) continue
      const path = resolve(file.parentPath, file.name)
      if (file.name !== '.last-run.json' && file.name !== 'error-context.md') {
        leaks++
        continue
      }
      const content = readFileSync(path, 'utf8')
      if (sensitive.test(content)) leaks++
      if (file.name === 'error-context.md' && content.includes('Controlled failure after recognition')) paths.add(path)
    }
    for (const attachment of result.attachments) {
      if (attachment.name !== 'error-context' || attachment.contentType !== 'text/markdown' ||
        attachment.body || !attachment.path || !paths.delete(attachment.path)) leaks++
    }
    return {
      failed: report.stats.unexpected,
      unaccounted: paths.size,
      leaks,
    }
  } finally {
    rmSync(output, { recursive: true, force: true })
  }
}
