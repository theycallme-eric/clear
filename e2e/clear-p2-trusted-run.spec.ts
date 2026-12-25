import type { Page } from '@playwright/test'
import type { HyroxActivityMutation } from '../src/state/schemas'
import { trustedTest as test, trustedLocal, expect } from './support/clear-p2-trusted'
import { requireTarget, verifyFrontend } from './support/clear-p2-trusted/target'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

const progress = '/hyrox?tab=progress'
const previous = (page: Page) => page.getByRole('button', { name: 'Review or edit previous workouts' })
const edit = (page: Page) => page.getByRole('button', { name: /^Edit Track run on / })
const form = (page: Page) => page.getByRole('dialog', { name: 'Log run' })
const save = (page: Page) => form(page).getByRole('button', { name: 'Save details' })
const performed = (page: Page) => form(page).getByRole('button', { name: /^Performed on,/ })
const metric = (page: Page, label: string) => form(page).getByLabel(label, { exact: true })
const values = [['Time', '25:10'], ['Distance', '5'], ['Avg cadence', '172'], ['Avg pace', '5:02']]
const units = ['Distance unit', 'Pace unit']

async function confirm(page: Page, day: string, hr: number) {
  const label = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  }).format(new Date(day))
  await expect(performed(page)).toHaveAccessibleName('Performed on, ' + label)
  await expect(metric(page, 'Run type')).toHaveValue('tempo')
  for (const [name, value] of [...values, ['Avg HR', String(hr)]]) await expect(metric(page, name)).toHaveValue(value)
  for (const name of units) {
    await expect(form(page).getByRole('group', { name }).getByText('km')).toHaveAttribute('aria-pressed', 'true')
  }
}

// Lose only the first acknowledgement for each operation, after the real RPC
// has committed. A client that just retries with a fresh ID cannot pass.
async function lostAcknowledgements(page: Page, url: string) {
  const attempts: HyroxActivityMutation[] = []
  const replayed: boolean[] = []
  await page.route(url, async route => {
    if (route.request().method() !== 'POST' || attempts.length >= 4) return route.fallback()
    const request = route.request().postDataJSON().p_request
    attempts.push(request)
    const response = await route.fetch({ maxRedirects: 0 })
    expect(response.status()).toBe(200)
    const receipt = await response.json()
    expect(receipt.mutationId).toBe(request.mutationId)
    replayed.push(receipt.replayed)
    if (attempts.length % 2) return route.fulfill({ response, status: 503, json: {} })
    await route.fulfill({ response })
  })
  return { attempts, replayed }
}

if (trustedLocal) test.describe('@clear-p2-trusted-run', () => {
  test('Refuses external, unapproved and mismatched targets before setup', async ({ baseURL }) => {
    expect(() => requireTarget('https://preview.invalid', true)).toThrow()
    expect(() => requireTarget(baseURL, false)).toThrow()
    expect(() => requireTarget(baseURL, true, { url: 'https://other.invalid' })).toThrow()
    expect(() => requireTarget(baseURL, true, { usesExternalTarget: true })).toThrow()
    expect(() => requireTarget(baseURL, true, { anonKey: 'invalid' })).toThrow()
    expect(() => requireTarget(baseURL, true, { serviceRoleKey: 'invalid' })).toThrow()
    await expect(verifyFrontend(async () => new Response('import.meta.env = {}'))).rejects.toThrow()
  })

  test('Failed and interrupted provisioning clears only the abandoned scope', async ({ trusted }) => {
    test.setTimeout(120_000)
    const { owner, peer } = trusted
    await Promise.all([owner.record(owner.scenario.plannedRun), peer.record(peer.scenario.plannedRun)])
    const before = await Promise.all([owner.rows(), peer.rows()])
    expect(before[0]).toMatchObject([{ user_id: owner.id, track_id: owner.trackId }])
    expect(before[1]).toMatchObject([{ user_id: peer.id, track_id: peer.trackId }])
    await trusted.checkRecovery()
    expect(await Promise.all([owner.rows(), peer.rows()])).toEqual(before)
  })

  for (const [width, height] of [[390, 844], [320, 568]]) {
    test('Day and Previous workouts retain one corrected, owner-only credit at ' + width, async ({
      trusted, page, visit,
    }) => {
      test.setTimeout(180_000)
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const { owner, peer, signIn, signOut, assertDenied } = trusted
      const { plannedRun, today, pastRun } = owner.scenario
      const day = '/hyrox/day/' + today
      const check = page.getByRole('checkbox', { name: 'Track run complete' })
      const log = page.getByRole('button', { name: 'Log run', exact: true })
      await signIn(owner)
      await visit(day)
      await expect(log).toBeDisabled()
      const { attempts, replayed } = await lostAcknowledgements(page, trusted.mutationURL)
      await check.tap()
      await expect(page.getByRole('alert')).toContainText('Retry')
      await page.getByRole('button', { name: 'Retry', exact: true }).tap()
      await expect(check).toBeChecked()
      await log.tap()
      await performed(page).tap()
      await form(page).getByRole('group', { name: 'Calendar picker' })
        .getByRole('button', { pressed: true }).press('ArrowLeft')
      await page.keyboard.press('Enter')
      await metric(page, 'Run type').selectOption('tempo')
      for (const name of units) await form(page).getByRole('group', { name }).getByText('km').tap()
      for (const [name, value] of [...values, ['Avg HR', '145']]) await metric(page, name).fill(value)
      await confirm(page, pastRun.actual.date, 145)
      const before = await owner.rows()
      expect(before).toMatchObject([{
        revision: 1, track_id: owner.trackId, component_id: plannedRun.component_id, planned: plannedRun.planned,
        actual: { date: today, observations: {} },
      }])
      expect(before[0].actual.observations).toEqual({})
      expect(attempts).toHaveLength(2)
      await save(page).tap()
      await expect(form(page).getByRole('alert')).toContainText(/try again/i)
      await confirm(page, pastRun.actual.date, 145)
      await save(page).tap()
      await expect(form(page)).toHaveCount(0)
      expect(replayed).toEqual([false, true, false, true])
      expect(attempts[1]).toEqual(attempts[0])
      expect(attempts[3]).toEqual(attempts[2])
      const saved = {
        ...before[0], revision: 2,
        actual: { ...plannedRun.actual, date: pastRun.actual.date,
          observations: { ...plannedRun.actual.observations, purpose: 'tempo' } },
      }
      expect(await owner.rows()).toEqual([saved])
      await page.reload()
      await expect(check).toBeChecked()
      await log.tap()
      await confirm(page, saved.actual.date, 145)
      await form(page).getByRole('button', { name: 'Cancel' }).tap()
      await visit(progress)
      await previous(page).tap()
      await edit(page).tap()

      // Another owner client wins while this dialog still holds revision 2.
      await metric(page, 'Avg HR').fill('150')
      await owner.correct(saved, 146)
      await save(page).tap()
      await expect(form(page).getByRole('alert')).toContainText('hr 146')
      await expect(save(page)).toBeDisabled()
      await expect(metric(page, 'Avg HR')).toHaveValue('150')
      const latest = (hr: number, revision: number) => ({
        ...saved, revision, actual: { ...saved.actual, observations: { ...saved.actual.observations, hr } },
      })
      expect(await owner.rows()).toEqual([latest(146, 3)])
      await form(page).getByRole('button', { name: 'Cancel' }).tap()
      await edit(page).tap()
      await confirm(page, saved.actual.date, 146)
      await metric(page, 'Avg HR').fill('148')
      await save(page).tap()
      await expect(form(page)).toHaveCount(0)
      await page.reload()
      await previous(page).tap()
      await expect(edit(page)).toHaveCount(1)
      await edit(page).tap()
      await confirm(page, saved.actual.date, 148)
      await form(page).getByRole('button', { name: 'Cancel' }).tap()
      const corrected = latest(148, 4)
      expect(await owner.rows()).toEqual([corrected])
      await assertDenied(corrected)
      await signOut()
      await visit(progress)
      await expect(page).toHaveURL('/welcome')
      await expect(previous(page)).toHaveCount(0)
      await signIn(peer)
      await visit(progress)
      await previous(page).tap()
      await expect(page.getByText('No previous runs or strength workouts yet.')).toBeVisible()
      await expect(edit(page)).toHaveCount(0)
      await signOut()
      await signIn(owner)
      await visit(day)
      await expect(check).toBeChecked()
      await log.tap()
      await confirm(page, saved.actual.date, 148)
      await form(page).getByRole('button', { name: 'Cancel' }).tap()
      await visit(progress)
      await previous(page).tap()
      await expect(edit(page)).toHaveCount(1)
      await edit(page).tap()
      await confirm(page, saved.actual.date, 148)
      expect(await owner.rows()).toEqual([corrected])
    })
  }
})
