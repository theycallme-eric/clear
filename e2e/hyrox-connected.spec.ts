import { hyroxActivitySchema } from '../src/state/schemas'
import { randomUUID } from 'node:crypto'
import type { Locator } from '@playwright/test'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { connectedTarget } from './hyrox-connected/target'

// The guard handles preview protection on the deployment alone. Keep identity
// and protected traffic out of traces, including on failed attempts.
test.use({ extraHTTPHeaders: {}, trace: 'off', screenshot: 'off', serviceWorkers: 'block' })

function schedule(date: string) {
  const day = (offset: number) => new Date(Date.parse(date) + offset * 86400000).toISOString().slice(0, 10)
  const lift = {
    id: 'lift', title: 'Upper push', kind: 'workout', sessionKind: 'strength',
    strengthId: 'HXS-UPPER-A-60', chosenMinutes: 60, focus: 'upper', variant: 'A',
  }
  return {
    version: 1, contentRevision: 'draft-2026-12-21-bench', preparedForStartDate: date, raceDate: day(7),
    days: [
      { date, components: [lift] },
      ...[1, 2, 3, 4, 5, 6].map(offset => ({ date: day(offset), components: [] })),
      { date: day(7), components: [{ kind: 'workout', sessionKind: 'race', id: 'race' }] },
    ],
  }
}

for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 480 }]) {
  test('@hx-connected Home to durable Progress with offline retry ' + viewport.width, async ({
    page, context, baseURL, visit, checkA11y,
  }, info) => {
    test.skip(!backend.available, 'BLOCKED: isolated HYROX backend unavailable. No connected proof.')
    test.setTimeout(120_000)
    await page.setViewportSize(viewport)
    const client = await connectedTarget(context, baseURL)
    const ids: string[] = []
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true })
    const tab = (name: string) => page.getByRole('tab', { name, exact: true })
    const capture = async (name: string, target: Locator, block: 'start' | 'center' = 'center') => {
      const path = info.outputPath(name + '.png')
      await expect(target).toBeVisible()
      // Finish route transitions before positioning the nested phone scroller.
      // Ignore perpetual decorative effects and tolerate replaced animations.
      await page.evaluate(async () => {
        await document.fonts.ready
        await Promise.allSettled(document.getAnimations()
          .filter(animation => animation.playState === 'running' &&
            Number.isFinite(animation.effect?.getComputedTiming().endTime))
          .map(animation => animation.finished))
      })
      await target.evaluate((element, block) => {
        element.scrollIntoView({ block, inline: 'nearest', behavior: 'instant' })
      }, block)
      // The recipes exceed a phone in height. The individual proof rows must
      // fit completely, including any clipping by the inner scroll region.
      if (block === 'center') await expect(target).toBeInViewport({ ratio: 1 })
      else await expect(target).toBeInViewport()
      await page.screenshot({ path, scale: 'css', animations: 'disabled' })
      await info.attach(name, { path, contentType: 'image/png' })
    }
    async function provision() {
      const email = 'clear-e2e-' + namespaceId() + '-hx20-' + randomUUID().slice(0, 12) + '@example.com'
      if (await client.findUserByEmail(email)) throw Error('Synthetic account collision')
      const { id } = await client.ensureConfirmedUser(email)
      ids.push(id)
      const { accessToken, refreshToken, userId } = await client.mintSession(email)
      expect(userId).toBe(id)
      return { accessToken, refreshToken, expiresAt: Date.now() + 1800000, user: { id, email } }
    }

    try {
      await visit('/hyrox')
      await expect(page).toHaveURL('/welcome')
      const owner = await provision()
      const peer = await provision()
      expect(peer.user.id).not.toBe(owner.user.id)
      expect((await client.rpcAs('complete_onboarding', {
        p_location_name: 'Training gym', p_location_tier: 'home', p_equipment: ['bodyweight', 'dumbbells'],
        p_experience_level: 'some', p_goal_preset: 'balanced', p_sections: ['warmup', 'primary_lift', 'cooldown'],
        p_avoid_patterns: [], p_note: null,
      }, owner.accessToken)).ok).toBe(true)
      const date = new Date().toISOString().slice(0, 10)
      const created = await client.insertAs('hyrox_tracks', {
        activation_date: date, time_zone: 'UTC', plan: schedule(date),
      }, owner.accessToken)
      expect(created.status).toBe(201)
      const [{ id: trackId }] = created.body as { id: string }[]
      async function snapshot(session: typeof owner) {
        return Promise.all(['hyrox_tracks', 'hyrox_activities'].map(async table => {
          const result = await client.selectAs(table, { user_id: 'eq.' + owner.user.id }, session.accessToken)
          expect(result.status).toBe(200)
          return table === 'hyrox_activities' ? hyroxActivitySchema.array().parse(result.body) : result.body
        }))
      }
      expect(await snapshot(peer)).toEqual([[], []])
      await page.evaluate(session => localStorage.setItem('clear.auth.session', JSON.stringify(session)), owner)
      await visit('/')
      await page.getByRole('link', { name: 'Open HYROX' }).tap()
      const month = page.getByRole('tabpanel', { name: 'Plan' })
      await expect(month).toHaveAttribute('data-view', 'month')
      const label = new Date(date).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })
      const cell = (status: string) => month.getByRole('table').getByRole('button', {
        name: new RegExp(label + ', Strength, ' + status),
      })
      await cell('To do').tap()
      await expect(page).toHaveURL(url => url.pathname === '/hyrox/day/' + date)
      const duration = page.getByRole('group', { name: 'Upper push duration' })
      await expect(duration.getByRole('button', { name: '60 min' })).toHaveAttribute('aria-pressed', 'true')
      await duration.getByRole('button', { name: '30 min' }).tap()
      const recipe = page.locator('.hx-workout-overview')
      await expect(recipe).toHaveAttribute('data-content-id', 'HXS-UPPER-A-30')
      await capture('adjusted-day', recipe, 'start')
      const complete = page.getByRole('checkbox', { name: 'Upper push complete' })
      await context.setOffline(true)
      try {
        await complete.tap()
        await expect(page.getByRole('alert')).toContainText(/retry/i)
        await expect(complete).not.toBeChecked()
        expect((await snapshot(owner))[1]).toEqual([])
      } finally {
        await context.setOffline(false)
      }
      await button('Retry').tap()
      await expect(complete).toBeChecked()
      await button('Log workout').tap()
      await page.getByLabel('Avg HR').fill('131')
      await page.getByLabel('Barbell bench press weight unit').selectOption('kg')
      await page.getByLabel('Barbell bench press weight', { exact: true }).fill('20')
      await page.getByLabel('Barbell bench press sets').fill('3')
      await button('Save details').tap()
      await expect(button('Log workout')).toBeFocused()
      await page.reload()
      await expect(complete).toBeChecked()
      await expect(recipe).toHaveAttribute('data-content-id', 'HXS-UPPER-A-30')
      await button('Log workout').tap()
      await expect(page.getByLabel('Avg HR')).toHaveValue('131')
      await expect(page.getByLabel('Barbell bench press sets')).toHaveValue('3')
      await expect(page.getByLabel('Barbell bench press weight', { exact: true })).toHaveValue('20')
      await expect(page.getByLabel('Barbell bench press weight unit')).toHaveValue('kg')
      await button('Cancel').tap()
      await checkA11y()
      await button('Back to HYROX').tap()
      await expect(cell('Completed')).toHaveCount(1)
      await capture('month', cell('Completed'))
      const before = await snapshot(owner)
      expect(before).toMatchObject([
        [{ id: trackId, revision: 2, plan: { days: expect.arrayContaining([
          { date, components: [expect.objectContaining({ id: 'lift', chosenMinutes: 30 })] },
        ]) } }],
        [{ track_id: trackId, component_id: 'lift', revision: 2, voided: false,
          planned: { date, contentId: 'HXS-UPPER-A-30' },
          actual: { date, observations: { hr: 131, movements: [{ exerciseId: 'bench-press', exercise: 'Barbell bench press', sets: 3, load: 20, unit: 'kg' }] } } }],
      ])
      await tab('Workouts').tap()
      await button('Lower body').tap()
      await button('Variation B').tap()
      await button('Lower body B 45 minutes').tap()
      const inline = page.getByRole('tabpanel', { name: 'Workouts' }).locator('[data-content-id]')
      await expect(inline).toHaveAttribute('data-content-id', 'HXS-LOWER-B-45')
      await capture('inline-recipe', inline, 'start')
      await tab('Plan').tap()
      await expect(cell('Completed')).toBeVisible()
      await tab('Progress').tap()
      await expect(page).toHaveURL(url => url.pathname === '/hyrox' && url.searchParams.get('tab') === 'progress')
      const panel = page.getByRole('region', { name: 'Weekly and comparable progress' })
      await expect(panel).toContainText('1 of 1 planned sessions complete')
      await expect(panel).toContainText('Strength 1/1')
      await capture('weekly', panel.getByText('1 of 1 planned sessions complete', { exact: true }))
      await button('Workout history').tap()
      const history = page.getByRole('region', { name: 'Workout history' })
      await expect(history.getByText('Counts toward Upper push · ' + date)).toHaveCount(1)
      const load = history.getByText('Barbell bench press · 3 sets · 20 kg', { exact: true })
      await expect(load).toHaveCount(1)
      await checkA11y()
      await capture('progress', load)
      expect(await snapshot(owner)).toEqual(before)
      expect(await snapshot(peer)).toEqual([[], []])
    } finally {
      await Promise.all(ids.map(id => client.deleteUser(id)))
    }
  })
}
