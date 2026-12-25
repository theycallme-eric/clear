import type { Locator, Page } from '@playwright/test'
import { readE2eEnv } from '../scripts/e2e/env.mjs'
import { expect } from './fixtures'
import { sampleTest as test } from './support/clear-p2-sample/server'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

const original = {
  time: '45:00', hr: '132', effort: 'About right',
  bench: { weight: '60', unit: 'kg', sets: '5' },
  press: { weight: '15', unit: 'lb', sets: '2' },
}
const corrected = {
  time: '47:30', hr: '141', effort: 'Too hard',
  bench: { weight: '135', unit: 'lb', sets: '4' },
  press: { weight: '8', unit: 'kg', sets: '3' },
}

async function typeValue(field: Locator, value: string) {
  await field.tap()
  await expect(field).toBeFocused()
  await field.evaluate(input => input.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await expect(field).toBeInViewport({ ratio: 1 })
  await field.selectText()
  await field.page().keyboard.type(value)
  await expect(field).toHaveValue(value)
}

function movement(dialog: Locator, name: string) {
  const weight = dialog.getByLabel(name + ' weight', { exact: true })
  const unit = dialog.getByRole('combobox', { name: name + ' weight unit' })
  const sets = dialog.getByLabel(name + ' sets', { exact: true })
  return {
    async confirm(row: typeof original.bench) {
      await expect(weight).toHaveValue(row.weight)
      await expect(unit).toHaveValue(row.unit)
      await expect(sets).toHaveValue(row.sets)
    },
    async edit(row: typeof original.bench) {
      await unit.tap()
      await expect(unit).toBeFocused()
      await unit.selectOption(row.unit)
      await expect(weight).toHaveAttribute('inputmode', 'decimal')
      await typeValue(weight, row.weight)
      await expect(sets).toHaveAttribute('inputmode', 'numeric')
      await typeValue(sets, row.sets)
    },
  }
}

// Prove that a touch gesture moves the form before another tap can auto-scroll it.
async function swipeForm(page: Page, scroller: Locator) {
  const before = await scroller.evaluate(el => el.scrollTop)
  const box = await scroller.boundingBox()
  if (!box) throw Error('Lift fields are not visible')
  const cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send('Input.synthesizeScrollGesture', {
      x: box.x + box.width / 2, y: box.y + box.height * 0.8,
      yDistance: -Math.round(box.height * 0.6), gestureSourceType: 'touch', preventFling: true,
    })
    await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBeGreaterThan(before + 20)
  } finally {
    await cdp.detach()
  }
}

if (!readE2eEnv().usesExternalTarget) test.describe('@clear-p2-sample-lift', () => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    test(`AC-071/072 manual lift correction, reopen and reset at ${viewport.width} × ${viewport.height}`, async ({
      page, visit, sampleURL, checkA11y,
    }) => {
      await page.setViewportSize(viewport)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const unexpected: string[] = []
      page.on('worker', () => unexpected.push('worker'))
      page.on('request', request => {
        if (/ocr|tesseract|traineddata|run-reader|functions\/v1\/generate/i.test(new URL(request.url()).pathname)) {
          unexpected.push('reader or generation request')
        }
      })
      await visit(sampleURL)
      const previous = page.getByRole('button', { name: 'Review or edit previous workouts' })
      const edit = page.getByRole('button', { name: /^Edit Upper body strength on/ })
      const dialog = page.getByRole('dialog', { name: /Workout log/i })
      const time = dialog.getByLabel('Time', { exact: true })
      const hr = dialog.getByLabel('Avg HR', { exact: true })
      const bench = movement(dialog, 'Barbell bench press')
      const press = movement(dialog, 'Standing dumbbell strict press')
      const scroller = dialog.locator('.clr-scroll-region__scroller')

      async function confirmMetrics(expected: typeof original) {
        await expect(time).toHaveValue(expected.time)
        await expect(hr).toHaveValue(expected.hr)
        await expect(dialog.getByRole('radio', { name: expected.effort })).toBeChecked()
      }

      async function openLift(expected: typeof original) {
        await expect(edit).toHaveCount(1)
        await expect(edit).toContainText(expected.hr + ' bpm')
        await expect(edit).toContainText(expected.bench.weight + ' ' + expected.bench.unit)
        await edit.tap()
        await expect(dialog).toBeVisible()
        await confirmMetrics(expected)
        await bench.confirm(expected.bench)
        await dialog.getByRole('button', { name: /^Other movements/ }).tap()
        const dumbbell = dialog.locator('.hx-lift-name').filter({ hasText: 'Standing dumbbell strict press' })
        await expect(dumbbell.getByText('Per hand', { exact: true })).toBeVisible()
        await press.confirm(expected.press)
        await expect(dialog.locator('input[type=file]')).toHaveCount(0)
        await expect(dialog.getByText(/scan|upload|screenshot/i)).toHaveCount(0)
      }

      await previous.tap()
      await openLift(original)
      // Model space occupied by a keyboard. Chromium does not show a device keyboard.
      await time.tap()
      await expect(time).toBeFocused()
      await page.setViewportSize({ width: viewport.width, height: viewport.height - 208 })
      await expect.poll(() => dialog.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight)).toBe(true)
      await expect(time).toBeFocused()
      await typeValue(time, corrected.time)
      await expect(hr).toHaveAttribute('inputmode', 'numeric')
      await typeValue(hr, corrected.hr)
      await swipeForm(page, scroller)
      await dialog.getByRole('radio', { name: corrected.effort }).tap()
      await confirmMetrics(corrected)
      await bench.confirm(original.bench)
      await press.confirm(original.press)
      await bench.edit(corrected.bench)
      await bench.confirm(corrected.bench)
      await press.confirm(original.press)
      await press.edit(corrected.press)
      await bench.confirm(corrected.bench)
      await press.confirm(corrected.press)
      await confirmMetrics(corrected)
      await expect.poll(() => scroller.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      await checkA11y()
      const save = dialog.getByRole('button', { name: 'Save details' })
      await expect(save).toBeInViewport({ ratio: 1 })
      await save.tap()
      await expect(dialog).toHaveCount(0)

      await page.setViewportSize(viewport)
      await openLift(corrected)
      await checkA11y()
      await page.reload()
      await previous.tap()
      await openLift(original)
      await checkA11y()
      expect(unexpected).toEqual([])
    })
  }
})
