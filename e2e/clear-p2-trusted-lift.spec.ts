import type { Locator, Page } from '@playwright/test'
import type { HyroxActivity, HyroxMovement } from '../src/state/schemas'
import { trustedTest as test, trustedLocal, expect } from './support/clear-p2-trusted'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

const progress = '/hyrox?tab=progress'

function correction(lift: HyroxActivity): HyroxActivity {
  const [bench, press] = lift.actual.observations.movements!
  return {
    ...lift, revision: lift.revision + 1,
    actual: {
      ...lift.actual,
      observations: {
        elapsedSeconds: 2850, effort: 'too_hard', hr: 141,
        movements: [
          { ...bench, sets: 4, load: 135, unit: 'lb', prescribed: { text: '5', assumed: true } },
          { ...press, sets: 3, load: 8, unit: 'kg', prescribed: { text: '8–12', assumed: true } },
        ],
      },
    },
  }
}

function movement(dialog: Locator, name: string) {
  const weight = dialog.getByLabel(name + ' weight', { exact: true })
  const sets = dialog.getByLabel(name + ' sets', { exact: true })
  const unit = dialog.getByRole('combobox', { name: name + ' weight unit' })
  return {
    async edit(row: HyroxMovement) {
      await unit.selectOption(row.unit!)
      await weight.tap()
      await expect(weight).toBeFocused()
      await weight.fill(String(row.load))
      await sets.fill(String(row.sets))
    },
    async confirm(row: HyroxMovement) {
      await expect(weight).toHaveValue(String(row.load))
      await expect(unit).toHaveValue(row.unit!)
      await expect(sets).toHaveValue(String(row.sets))
    },
  }
}

function history(page: Page, lift: HyroxActivity) {
  const previous = page.getByRole('button', { name: 'Review or edit previous workouts' })
  const edit = page.getByRole('button', { name: 'Edit ' + lift.actual.title + ' on ' })
  const dialog = page.getByRole('dialog', { name: /Workout log/i })
  const time = dialog.getByLabel('Time', { exact: true })
  const hr = dialog.getByLabel('Avg HR')
  const [bench, press] = lift.actual.observations.movements!.map(row => movement(dialog, row.exercise))
  return {
    previous, edit, dialog,
    async open(expected: HyroxActivity) {
      await previous.tap()
      await expect(edit).toHaveCount(1)
      await edit.tap()
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('input[type=file]')).toHaveCount(0)
      await expect(dialog.getByText(/scan|upload|screenshot/i)).toHaveCount(0)
      const { elapsedSeconds, effort, hr: bpm, movements } = expected.actual.observations
      const seconds = elapsedSeconds!
      await expect(time).toHaveValue(Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'))
      await expect(hr).toHaveValue(String(bpm))
      const label = effort === 'about_right' ? 'About right' : 'Too hard'
      await expect(dialog.getByRole('radio', { name: label })).toBeChecked()
      await bench.confirm(movements![0])
      await dialog.getByRole('button', { name: /^Other movements/ }).tap()
      await press.confirm(movements![1])
    },
    async correct(expected: HyroxActivity) {
      const [main, accessory] = expected.actual.observations.movements!
      await time.fill('47:30')
      await hr.fill('141')
      await dialog.getByRole('radio', { name: 'Too hard' }).tap()
      await bench.edit(main)
      await press.edit(accessory)
      await bench.confirm(main)
      await press.confirm(accessory)
      const save = dialog.getByRole('button', { name: 'Save details' })
      await expect(save).toBeInViewport({ ratio: 1 })
      await save.tap()
      await expect(dialog).toHaveCount(0)
    },
  }
}

if (trustedLocal) test.describe('@clear-p2-trusted-lift', () => {
  for (const [width, height] of [[390, 844], [320, 568]]) {
    test('Previous workouts retains the owner’s manual lift correction at ' + width, async ({
      page, visit, trusted, checkA11y,
    }) => {
      test.setTimeout(180_000)
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const unexpected: string[] = []
      page.on('worker', () => unexpected.push('worker'))
      page.on('request', request => {
        if (/ocr|tesseract|traineddata|run-reader|functions\/v1\/generate/i.test(new URL(request.url()).pathname)) {
          unexpected.push('reader or generation request')
        }
      })

      const { owner, peer, signIn, signOut, assertDenied } = trusted
      const { lift } = owner.scenario
      const corrected = correction(lift)
      const log = history(page, lift)
      await owner.record(lift)
      expect(await owner.rows()).toEqual([lift])
      await signIn(owner)
      await visit(progress)
      await log.open(lift)
      await log.correct(corrected)
      expect(await owner.rows()).toEqual([corrected])

      await page.reload()
      await log.open(corrected)
      await checkA11y()
      await log.dialog.getByRole('button', { name: 'Cancel' }).tap()
      await assertDenied(corrected)
      await signOut()
      await visit(progress)
      await expect(page).toHaveURL('/welcome')
      await expect(log.previous).toHaveCount(0)

      await signIn(peer)
      await visit(progress)
      await log.previous.tap()
      await expect(page.getByText('No previous runs or strength workouts yet.')).toBeVisible()
      await expect(log.edit).toHaveCount(0)
      await signOut()

      await signIn(owner)
      await visit(progress)
      await log.open(corrected)
      expect(await owner.rows()).toEqual([corrected])
      expect(unexpected).toEqual([])
    })
  }
})
