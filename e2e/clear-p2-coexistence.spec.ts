import { isDeepStrictEqual } from 'node:util'
import type { Page } from '@playwright/test'
import { expect, trustedLocal } from './support/clear-p2-trusted'
import { test } from './support/clear-p2-coexistence'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

const previous = (page: Page) => page.getByRole('button', { name: 'Review or edit previous workouts' })
const linked = (page: Page) => page.getByRole('button', { name: /^Edit Track run on / })
const past = (page: Page) => page.getByRole('button', { name: /^Edit Past run on / })
const strength = (page: Page) => page.getByRole('button', { name: /^Edit Upper body strength on / })
const complete = (page: Page) => page.getByRole('checkbox', { name: 'Track run complete' })

async function pristineSample(sample: Page) {
  await expect(sample.getByText(/Refresh to reset/)).toBeVisible()
  await expect(complete(sample)).not.toBeChecked()
  await previous(sample).tap()
  await expect(linked(sample)).toHaveCount(0)
  await expect(past(sample)).toContainText('148 bpm')
  await expect(strength(sample)).toContainText('132 bpm')
}

async function editSample(sample: Page) {
  await complete(sample).tap()
  await expect(complete(sample)).toBeChecked()
  await expect(linked(sample)).toHaveCount(1)
  for (const [edit, hr] of [[past(sample), '151'], [strength(sample), '142']] as const) {
    await edit.tap()
    const form = sample.getByRole('dialog')
    await form.getByLabel('Avg HR', { exact: true }).fill(hr)
    await form.getByRole('button', { name: 'Save details' }).tap()
    await expect(form).toHaveCount(0)
    await expect(edit).toContainText(hr + ' bpm')
  }
}

if (trustedLocal) test.describe('@clear-p2-coexistence', () => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    test('AC-091 sample reset leaves both owner records and one linked run at ' + viewport.width, async ({
      page, visit, trusted, visitSample,
    }) => {
      test.setTimeout(180_000)
      await page.setViewportSize(viewport)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const { owner, peer } = trusted
      const { plannedRun, lift, today } = owner.scenario
      // Keep the owner's lift distinct from both sample states.
      const personalLift = { ...lift, actual: { ...lift.actual, observations: { ...lift.actual.observations, hr: 137 } } }
      const expected = [{ ...plannedRun, track_id: owner.trackId }, personalLift]
      await owner.record(plannedRun)
      await owner.record(personalLift)
      await trusted.signIn(owner)

      async function verifyHistory() {
        // Compare complete persisted rows without putting their contents into diagnostics.
        expect(isDeepStrictEqual(await owner.rows(), expected), 'Owner activity heads and links').toBe(true)
        expect((await peer.rows()).length, 'Peer activity count').toBe(0)
        await visit('/hyrox?tab=progress&date=' + today)
        const weekly = page.getByRole('region', { name: 'Weekly plan' })
        await expect(weekly).toContainText('Run 1/1 · Workout 0/')
        await previous(page).tap()
        await expect(linked(page)).toContainText('145 bpm')
        await expect(strength(page)).toContainText('137 bpm')
        await expect(past(page)).toHaveCount(0)
      }

      await verifyHistory()
      await visitSample(viewport, async sample => {
        expect(sample.context() === page.context()).toBe(false)
        await pristineSample(sample)
        await editSample(sample)
        await verifyHistory()
        await sample.reload()
        await pristineSample(sample)
        await verifyHistory()
      })
      await visit('/hyrox/day/' + today)
      await expect(complete(page)).toBeChecked()
    })
  }
})
