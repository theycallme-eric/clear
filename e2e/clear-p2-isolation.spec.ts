import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { readE2eEnv } from '../scripts/e2e/env.mjs'
import { calendar, checkSelection, onTarget, legacy, modes, requireGreen, selectionArgs } from '../scripts/e2e/clear-p2-verify/policy.mjs'
import { compare, outcome } from '../scripts/e2e/clear-p2-verify/outcome.mjs'
import { discover, discoverTargets } from '../scripts/e2e/clear-p2-verify/run.mjs'
import { expect } from './fixtures'
import { local, dateKey, path, strength, revision, logRun, logLift } from './support/hyrox-details'
import { isolationTest as test } from './support/clear-p2-isolation/builds'
import { monitor, rejectReader } from './support/clear-p2-isolation/monitor'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

if (!readE2eEnv().usesExternalTarget) test.describe('@clear-p2-isolation', () => {
  // Reuse the two production builds and the isolated sample across phone sizes.
  test.describe.configure({ mode: 'default' })

  test('AC-063 mobile discovery excludes private files before external setup', () => {
    const here = process.cwd()
    const local = discover(here, false)
    const external = discover(here, true)
    checkSelection(local, external, 'checkpoint')
    const index = local.selectedIds.findIndex((id: string) => id.includes('trusted-lift'))
    const missing = { ...local, selectedIds: local.selectedIds.toSpliced(index, 1) }
    expect(() => checkSelection(missing, external, 'checkpoint')).toThrow()
    expect(() => checkSelection(local, { ...external, selectedIds: [
      ...external.selectedIds, ...local.selectedIds.filter((id: string) => id.includes('trusted-run')),
    ] }, 'checkpoint')).toThrow()
    const targets = discoverTargets(here, local)
    expect(targets['run-reader-off'].selectedIds).toEqual([legacy])
    expect(targets['synthetic-calendar'].selectedIds).toEqual([calendar])
    expect(targets.default.selectedIds).not.toContain(calendar)
    expect(targets.default.selectedIds).not.toContain(legacy)
    for (const mode of modes) {
      const synthetic = mode === 'synthetic-calendar'
      expect(targets[mode].capture).toBe(synthetic ? 'retain-on-failure' : 'off')
      expect(selectionArgs(mode).includes('--trace=off')).toBe(!synthetic)
    }
    expect(targets.default.selectedIds.some((key: string) => key.includes('@hx-calendar authenticated'))).toBe(true)
    expect(targets.default.selectedIds.some((key: string) => key.includes('Hosted past run replays'))).toBe(true)
    const id = 'clear-p2-isolation.spec.ts :: recovery'
    const input = { revision: 'before', selectedIds: [id, calendar, legacy], target: 'clear-hyrox-test/local',
      project: 'mobile', filters: ['--project=mobile'], versions: { playwright: local.playwright } }
    const source = { input, hashes: { 'clear-p2-isolation.spec.ts': 'reviewed',
      'hyrox-run-manual.spec.ts': 'unchanged', 'hyrox-calendar.spec.ts': 'unchanged' }, local, targets }
    const execution = () => Object.fromEntries(modes.map(mode => [mode, { ...targets[mode],
      rows: input.selectedIds.filter(key => onTarget(key, mode)).map(key =>
        ({ id: key, attempts: [{ retry: 0, status: 'passed' }] })),
    }]))
    const record = (status: string, exit = 0) => {
      const runs = execution()
      runs.default.rows[0].attempts[0].status = status
      runs.default.exit = exit
      return outcome(source, runs)
    }
    const baseline = record('passed')
    expect(compare(baseline, record('passed')).ok).toBe(true)
    const offFailed = execution()
    offFailed['run-reader-off'].exit = 1
    const calendarFailed = execution()
    calendarFailed['synthetic-calendar'].exit = 1
    for (const invalid of [record('passed', 1), record('skipped'), outcome(source, offFailed), outcome(source, calendarFailed)]) {
      expect(compare(baseline, invalid).ok).toBe(false)
      expect(compare(invalid, baseline).ok).toBe(false)
    }
    for (const mode of modes) {
      const missing = execution()
      missing[mode].rows = []
      const duplicate = execution()
      duplicate[mode].rows.push(duplicate[mode].rows[0])
      const wrong = execution()
      wrong[mode].rows[0].id = mode === 'default' ? legacy : id
      for (const invalid of [missing, duplicate, wrong]) expect(() => outcome(source, invalid)).toThrow()
    }
    expect(() => requireGreen({ ok: true }, 1, 0)).toThrow()
    expect(() => requireGreen({ ok: true }, 0, null)).toThrow()
    expect(() => requireGreen({ ok: false }, 0, 0)).toThrow()
  })

  test('AC-061 rejects transient writes and forbidden requests in a disposable sample', async ({
    page, sampleURL, visit,
  }) => {
    const audit = await monitor(page, sampleURL)
    await visit(sampleURL)
    await audit.clean()
    await page.evaluate(() => {
      sessionStorage.setItem('probe', 'synthetic')
      sessionStorage.removeItem('probe')
      localStorage.setItem('probe', 'synthetic')
      localStorage.removeItem('probe')
      for (const path of ['/unlisted', 'https://example.invalid/blocked']) {
        const image = new Image()
        image.src = path
      }
    })
    await expect.poll(audit.counts).toMatchObject({ storage: 4, network: 2 })
    await expect(audit.clean()).rejects.toThrow(/Isolation/)
  })

  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    test('AC-061 protected scan, redirected access and manual recovery at ' + viewport.width, async ({
      page, visit, sampleURL, checkA11y,
    }) => {
      await page.setViewportSize(viewport)
      const audit = await monitor(page, sampleURL)
      await visit(sampleURL)
      await page.getByRole('button', { name: 'Add past activity' }).tap()
      const form = page.getByRole('dialog')
      const choose = form.locator('input[type=file]')
      const time = form.getByLabel('Time', { exact: true })
      await expect(form.getByRole('button', { name: 'Upload screenshot' })).toBeVisible()
      await time.fill('26:00')
      await audit.clean()
      expect(audit.attempts()).toEqual([])
      const file = resolve('scripts/e2e/clear-p2-sample/sample-run.png')
      audit.allowScan()
      await choose.setInputFiles(file)
      await expect(form.getByRole('status')).toContainText('unavailable')
      await expect(time).toHaveValue('26:00')
      await time.fill('27:00')
      await expect(time).toHaveValue('27:00')
      await time.clear()
      await audit.clean()
      expect(audit.attempts()).toEqual(['denied'])
      await page.context().addCookies([{ name: 'preview', value: 'synthetic', httpOnly: true, url: sampleURL }])
      audit.allowScan()
      await choose.setInputFiles(file)
      const apply = form.getByRole('button', { name: 'Apply suggestions' })
      await expect(apply).toBeVisible({ timeout: 20_000 })
      await apply.tap()
      for (const [label, value] of [['Time', '25:10'], ['Distance', '5'], ['Avg cadence', '172'],
        ['Avg pace', '5:02'], ['Avg HR', '145']]) {
        expect(await form.getByLabel(label, { exact: true }).inputValue() === value, label).toBe(true)
      }
      await expect(choose).toHaveValue('')
      await checkA11y()
      expect(audit.attempts()).toEqual(['denied', 'granted'])
      await audit.clean()
    })

    for (const enabled of [true, false]) {
      const name = enabled ? 'default' : 'run-reader-off'
      test('AC-062 signed out, gallery and manual controls in ' + name + ' at ' + viewport.width, async ({
        page, visit, builds, checkA11y,
      }) => {
        await page.setViewportSize(viewport)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const origin = builds[name]
        const assertNoReader = rejectReader(page)
        const query = '?sample=1&clear-p2-sample=1&history=linked&retry=1'
        const welcome = page.getByRole('button', { name: 'Get started' })
        const shell = async () => {
          await expect(page.locator('#clear-p2-sample, [href^="/sample-run."]')).toHaveCount(0)
          await expect(page.getByText(/Refresh to reset/)).toHaveCount(0)
          expect(await page.evaluate(() => localStorage.getItem('clear.auth.session') === null)).toBe(true)
        }
        await visit(origin + '/' + query)
        await expect(welcome).toBeVisible()
        await expect(page).toHaveURL(origin + '/welcome')
        await shell()
        await page.evaluate(async () => {
          await navigator.serviceWorker.ready
          localStorage.setItem('clear-p2-sample', '1')
          const cache = await caches.open('clear-shell-v1')
          await cache.put('/index.html', new Response('<h1 id="clear-p2-sample">Stale sample</h1>', {
            headers: { 'content-type': 'text/html' },
          }))
        })
        await visit(origin + '/hyrox/day/' + dateKey + query)
        await expect(welcome).toBeVisible()
        await expect(page).toHaveURL(origin + '/welcome')
        await shell()
        await visit(origin + '/clear-p2-sample' + query)
        await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
        await shell()
        for (const route of ['/gallery', '/gallery/clear-p2-sample']) {
          await visit(origin + route + query)
          await expect(page.getByRole('navigation', { name: 'Gallery sections' })).toBeVisible()
          await shell()
        }

        // Existing synthetic signed-in session and intercepted RPC, no account writes.
        const state = await local(page, origin)
        state.status = 200
        state.heads.push({
          ...state.heads[0], id: randomUUID(), component_id: strength.id,
          actual: { title: strength.title, date: dateKey, modality: 'strength', observations: {},
            recipe: { id: strength.strengthId, contentRevision: revision + '-5x5', plannedMinutes: 60 } },
          planned: { date: dateKey, source: 'planned', contentRevision: revision, component: {
            ...strength, instructions: [...strength.instructions],
          }, contentId: strength.strengthId, doseOverrides: strength.doseOverrides },
        })
        await visit(origin + path + dateKey)
        const form = page.getByRole('dialog')
        for (const run of [true, false]) {
          await (run ? logRun(page) : logLift(page)).tap()
          const scanner = enabled && run
          await expect(form.locator('input[type=file]')).toHaveCount(scanner ? 1 : 0)
          await expect(form.getByRole('button', { name: 'Upload screenshot' })).toHaveCount(scanner ? 1 : 0)
          if (scanner) await expect(form.getByRole('button', { name: 'Upload screenshot' })).toBeEnabled()
          await form.getByLabel('Avg HR', { exact: true }).fill(run ? '143' : '128')
          await checkA11y()
          await form.getByRole('button', { name: 'Save details' }).tap()
          await expect(form).toHaveCount(0)
        }
        expect(state.heads.map(row => row.actual.observations.hr)).toEqual([143, 128])
        assertNoReader()
      })
    }
  }
})
