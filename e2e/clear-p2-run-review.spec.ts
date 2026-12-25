import type { Page } from '@playwright/test'
import { readE2eEnv } from '../scripts/e2e/env.mjs'
import { logIssue } from '../src/app/hyrox/log-time'
import { expect } from './fixtures'
import { sampleTest as test } from './support/clear-p2-sample/server'
import { download, portrait, watchReader } from './support/clear-p2-run-review/reader'
import { failureReport } from './support/clear-p2-run-review/failure-report'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

function controls(page: Page) {
  const dialog = page.getByRole('dialog')
  const field = (name: string) => dialog.getByLabel(name, { exact: true })
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  return {
    dialog, field, button,
    apply: button('Apply suggestions'),
    date: dialog.getByRole('button', { name: /^Performed on,/ }),
    screenshot: dialog.getByRole('checkbox', { name: /Use screenshot date/ }),
    type: field('Run type'), hr: field('Avg HR'), file: dialog.locator('input[type=file]'),
    choice: field('Choose average heart rate'),
    add: page.getByRole('button', { name: 'Add past activity', exact: true }),
    previous: page.getByRole('button', { name: 'Review or edit previous workouts' }),
    complete: page.getByRole('checkbox', { name: 'Track run complete' }),
    log: page.getByRole('button', { name: 'Log run', exact: true }),
    edit: (name: string) => page.getByRole('button', { name: 'Edit ' + name + ' on ' }),
  }
}

// Compare inside the page. No received field contents in failure output.
async function metrics(page: Page, pulse = '145', cadence = '172') {
  const { field, dialog } = controls(page)
  for (const [label, value] of [['Time', '25:10'], ['Distance', '5'], ['Avg cadence', cadence],
    ['Avg pace', '5:02'], ['Avg HR', pulse]]) {
    await expect(field(label)).toBeEditable()
    expect(await field(label).evaluate((el: HTMLInputElement, value) => el.value === value, value), label).toBe(true)
  }
  for (const name of ['Distance unit', 'Pace unit']) {
    const group = dialog.getByRole('group', { name })
    await expect(group).toHaveCount(1)
    const selected = group.locator('button[aria-pressed=true]')
    await expect(selected).toHaveCount(1)
    expect(await selected.evaluate(el => el.textContent?.trim() === 'km'), name).toBe(true)
  }
}

async function review(page: Page) {
  const { apply, dialog, file } = controls(page)
  await expect(apply).toBeVisible({ timeout: 20_000 })
  await expect(file).toHaveValue('')
  await expect(dialog.getByRole('checkbox', { name: /Confirm (date|run type)/ })).toHaveCount(0)
  expect(await dialog.evaluate(el => !/calories|splits|221 cal|269 cal/i.test(el.textContent ?? ''))).toBe(true)
}

if (!readE2eEnv().usesExternalTarget) test.describe('@clear-p2-run-review', () => {
  test.describe.configure({ mode: 'default', timeout: 60_000 })
  let audit: Awaited<ReturnType<typeof watchReader>>
  test.beforeEach(async ({ page, sampleURL }) => { audit = await watchReader(page, sampleURL) })
  test.afterEach(async ({ page }, info) => {
    if (page.url() !== 'about:blank') await audit.released()
    expect(info.attachments.length).toBe(0)
  })

  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    test.describe(`${viewport.width} × ${viewport.height}`, () => {
      test.use({ viewport })
      for (const entry of ['day', 'add', 'previous', 'planned']) {
        for (const format of ['png', 'jpeg'] as const) {
          test(`AC-031/032 ${entry} · ${format} review, correct and reopen`, async ({
            page, visit, sampleURL, checkA11y,
          }) => {
            const linked = entry === 'day' || entry === 'planned'
            const adding = entry === 'add'
            const target = linked ? 'Track run' : adding ? 'Tempo run' : 'Past run'
            const { dialog, date, field, button, apply, type, hr, file, choice, screenshot,
              add, previous, complete, log, edit } = controls(page)

            await visit(sampleURL + (entry === 'planned' ? '?history=linked' : ''))
            const upload = await download(page, format)
            await previous.tap()
            if (entry === 'day') {
              await expect(log).toBeDisabled()
              await complete.tap()
            }
            if (linked) {
              await expect(complete).toBeChecked()
              await log.tap()
            } else if (adding) {
              await add.tap()
              await button('Run').tap()
              await date.tap()
              await expect(button('Fri, Dec 25, 2026')).toBeDisabled()
              await button('Sun, Dec 20, 2026').tap()
            } else {
              await edit(target).tap()
              await expect(hr).toHaveValue('148')
            }

            const chosen = linked ? /Dec 24/ : adding ? /Dec 20/ : /Dec 23/
            await expect(date).toHaveAccessibleName(chosen)
            // Ensure all five values come from the reader, even on a populated row.
            for (const label of ['Time', 'Distance', 'Avg cadence', 'Avg pace']) await field(label).fill('')
            await hr.fill('153')
            await field('Activity note').fill('Manual')
            await upload(file)
            await review(page)
            await audit.scanned()
            await expect(screenshot).not.toBeChecked()
            await expect(screenshot).toHaveAccessibleName(/2026-12-21/)
            await expect(dialog.getByRole('checkbox', { name: /^Use / })).toHaveCount(5)
            await expect(dialog.getByText(/Linked session stays on 2026-12-24/)).toHaveCount(linked ? 1 : 0)
            const changeDate = format === 'jpeg'
            if (changeDate) await screenshot.check()
            await expect(apply).toBeDisabled()
            await choice.selectOption('keep')
            await expect(apply).toBeEnabled()
            await hr.fill('154')
            await expect(apply).toBeDisabled()
            await choice.selectOption('use')
            await expect(hr).toHaveValue('154')
            await expect(date).toHaveAccessibleName(chosen)
            await expect(field('Time')).toHaveValue('')
            await checkA11y()
            await apply.press('Enter')
            await expect(apply).toHaveCount(0)
            await expect(field('Activity note')).toHaveValue('Manual')
            const performed = changeDate ? /Dec 21/ : chosen
            await expect(date).toHaveAccessibleName(performed)
            await metrics(page)
            const save = button(adding ? 'Save activity' : 'Save details')
            if (adding) {
              await expect(type).toHaveValue('')
              await save.tap()
              await expect(dialog.getByRole('alert')).toContainText('Choose a run type.')
              await type.selectOption('tempo')
            }
            await hr.fill('155')
            await save.tap()
            await expect(dialog).toHaveCount(0)
            await expect(complete).toBeChecked({ checked: linked })
            await expect(page.getByRole('button', { name: /^Edit .* on / })).toHaveCount(entry === 'previous' ? 2 : 3)
            await expect(edit('Upper body strength')).toHaveCount(1)
            if (entry !== 'previous') await expect(edit('Past run')).toHaveAccessibleName(/148 bpm/)
            await edit(target).tap()
            await expect(date).toHaveAccessibleName(performed)
            await expect(type).toHaveValue(adding ? 'tempo' : linked ? 'speed' : 'steady')
            await expect(field('Activity note')).toHaveValue('Manual')
            await metrics(page, '155')
            await button('Cancel').tap()
            if (linked) {
              await log.tap()
              await expect(date).toHaveAccessibleName(performed)
              await metrics(page, '155')
              await button('Cancel').tap()
            }
          })
        }
      }

      test('AC-032/033 undated portrait, selection, invalid Save and Cancel', async ({ page, sampleURL, visit }) => {
        await visit(sampleURL + '?history=empty')
        const { add, hr, file, dialog, button, choice, apply, date, screenshot, type, previous, edit } = controls(page)
        await add.tap()
        await portrait(file)
        await review(page)
        await audit.scanned()
        await expect(screenshot).toHaveCount(0)
        await expect(dialog.getByRole('checkbox')).toHaveCount(5)
        await apply.tap()
        await expect(date).toHaveAccessibleName(/Dec 23/)
        await metrics(page)
        await expect(type).toHaveValue('')
        await type.selectOption('easy')
        await hr.fill('251')
        await button('Save activity').tap()
        await expect(dialog.getByRole('alert')).toContainText('1 to 250')
        await button('Cancel').tap()
        await previous.tap()
        await expect(page.getByText('No previous runs or strength workouts yet.')).toBeVisible()
        await add.tap()
        await expect(hr).toHaveValue('')
        await type.selectOption('long')
        await hr.fill('151')
        await portrait(file)
        await review(page)
        await audit.scanned(2)
        await expect(screenshot).toHaveCount(0)
        await expect(dialog.getByRole('checkbox')).toHaveCount(4)
        await choice.selectOption('keep')
        await dialog.getByRole('checkbox', { name: /Use average cadence/ }).uncheck()
        await apply.tap()
        await metrics(page, '151', '')
        await expect(type).toHaveValue('long')
        await button('Save activity').tap()
        await expect(dialog).toHaveCount(0)
        await edit('Long run').tap()
        await metrics(page, '151', '')
        await expect(date).toHaveAccessibleName(/Dec 23/)
        await button('Cancel').tap()
      })

      test('AC-033 delayed reader cancellation, Strength and manual recovery', async ({ page, sampleURL, visit }) => {
        await visit(sampleURL + '?history=empty')
        const { add, hr, file, dialog, field, button, type, previous, edit } = controls(page)
        await add.tap()
        await file.setInputFiles({ name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('invalid') })
        await expect(dialog.getByRole('status')).toContainText('PNG or JPEG')
        await expect(file).toHaveValue('')
        await hr.fill('149')
        const asset = '**/ocr/v7/eng.traineddata.gz'
        for (const action of ['Cancel reading', 'Strength']) {
          let resume!: () => void
          let signal!: () => void
          const response = new Promise<void>(resolve => { resume = resolve })
          const pending = new Promise<void>(resolve => { signal = resolve })
          await page.route(asset, async route => {
            signal()
            await response
            await route.continue()
          }, { times: 1 })
          try {
            await portrait(file)
            await pending
            await expect(dialog.getByRole('status')).toContainText('Reading')
            await button(action).tap()
          } finally {
            resume()
            await page.unrouteAll({ behavior: 'wait' })
          }
          await audit.released()
          if (action === 'Strength') {
            await expect(file).toHaveCount(0)
            await expect(hr).toHaveValue('')
            await expect(field('Time')).toHaveValue('')
            await hr.fill('119')
            await button('Run').tap()
          }
          await expect(hr).toHaveValue('149')
          await expect(field('Time')).toHaveValue('')
          await expect(button('Upload screenshot')).toBeVisible()
        }
        await page.route(asset, route => route.abort(), { times: 1 })
        await portrait(file)
        await expect(dialog.getByRole('status')).toContainText('unavailable')
        await audit.released()
        await expect(hr).toHaveValue('149')
        await type.selectOption('easy')
        await button('Save activity').tap()
        await expect(dialog).toHaveCount(0)
        await previous.tap()
        await edit('Easy run').tap()
        await expect(hr).toHaveValue('149')
        for (const label of ['Time', 'Avg pace', 'Avg cadence', 'Distance']) await expect(field(label)).toHaveValue('')
        await button('Cancel').tap()
      })
    })
  }

  test('AC-032 Save validator rejects missing, impossible and future dates', () => {
    for (const date of ['', '2026-02-30', '2026-12-25']) {
      expect(logIssue({ date, time: '', hr: '' }, '2026-12-24')).toBe('Choose a date through today.')
    }
  })

  test('AC-033 controlled post-read failure leaves only a safe result', async () => {
    expect(failureReport()).toEqual({ failed: 1, unaccounted: 0, leaks: 0 })
  })
})
