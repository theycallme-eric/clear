import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { hyroxActivitySchema, type HyroxMovement } from '../src/state/schemas'
import { addDays } from '../src/ui/hyrox/flexible-plan-model'
import { trendDate } from '../src/ui/hyrox/trend-series'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { both, dateKey, liftCheck, local, logLift, path, provision, revision, strength } from './support/hyrox-details'

const progress = '/hyrox?tab=progress'
const panel = (page: Page) => page.getByRole('region', { name: 'Trends', exact: true })
const exercise = (page: Page) => panel(page).getByLabel('Exercise', { exact: true })
const strengthTab = (page: Page) => panel(page).getByRole('button', { name: 'Strength', exact: true })
const previous = (page: Page) => page.getByRole('button', { name: 'Review or edit previous workouts' })
const edit = (page: Page) => page.getByRole('button', { name: /^Edit Upper push on / })
const curl: HyroxMovement = {
  exerciseId: 'bicep-curls', exercise: 'Dumbbell curl', equipment: 'dumbbells',
  basis: 'per hand', sets: 3, load: 20, unit: 'lb',
}
const label = 'Dumbbell curl · dumbbells · per hand'

for (const short of [false, true]) {
  test('Only compatible loads across programs on ' + (short ? 'short scaled phone' : 'phone'),
    async ({ page, visit, baseURL, checkA11y }) => {
      if (short) {
        await page.setViewportSize({ width: 320, height: 480 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
      }
      const { heads } = await local(page, baseURL!)
      const common = { ...heads[0], component_id: null, planned: null, track_id: null }
      heads.push({
        ...common, id: randomUUID(), track_id: randomUUID(), component_id: strength.id,
        planned: { date: '2023-10-01', source: 'planned', contentRevision: revision,
          component: { ...strength, instructions: [...strength.instructions] } },
        actual: { title: 'Autumn', modality: 'strength', date: '2023-10-01',
          observations: { movements: [{ ...curl, exercise: 'Older name', load: 8, unit: 'kg' }] } },
      }, {
        ...common, id: randomUUID(), actual: { title: 'Winter', modality: 'strength', date: dateKey,
          observations: { effort: 'about_right', elapsedSeconds: 1810,
            loads: [{ exercise: curl.exercise, load: 80, unit: 'lb' }],
            movements: [
              curl, { ...curl, sets: 1, load: 9, unit: 'kg' },
              { ...curl, variant: 'Incline' }, { ...curl, modifier: 'Hammer' },
              { ...curl, equipment: 'cable' }, { ...curl, basis: 'total' },
              { ...curl, exerciseId: 'other-curl' },
              { exerciseId: 'plank', exercise: 'Plank', equipment: 'mat', sets: 4 },
            ] } },
      }, { ...common, id: randomUUID(), voided: true, actual: { title: 'Removed', modality: 'strength',
        date: dateKey, observations: { movements: [curl] } } })
      await visit(progress)
      if (short) await page.addStyleTag({ content: 'html{font-size:125%!important} main.clr-screen{--shell-inset-bottom:2rem}' })
      await strengthTab(page).press('Enter')
      await expect(strengthTab(page)).toBeFocused()
      const picker = exercise(page)
      const region = panel(page)
      const slider = region.getByRole('slider')
      await expect(picker.locator('option')).toHaveCount(6)
      for (const suffix of ['Incline', 'Hammer', 'cable', 'total', 'other-curl']) {
        const option = picker.locator('option').filter({ hasText: suffix })
        await picker.selectOption({ label: (await option.innerText()) })
        await expect(slider).toHaveCount(0)
        await expect(region).toContainText('Add one more entry')
      }
      await picker.selectOption({ label: label + ' · bicep-curls' })
      await expect(slider).toHaveAccessibleName(/Dumbbell curl.*per hand/)
      await expect(slider).toHaveAttribute('aria-valuemax', '2')
      await expect(slider).toHaveAttribute('aria-valuetext', 'Dec 26, 2023 · 20 lb per hand')
      await expect(region).toContainText('+2.36 lb across 2 entries')
      await expect(region).not.toContainText(/better|improv|stronger/i)
      await slider.tap({ position: { x: 5, y: 10 } })
      await expect(slider).toHaveAttribute('aria-valuetext', 'Oct 1, 2023 · 17.64 lb per hand')
      await expect(region).toContainText('8 kg per hand')
      await expect(region).toContainText('Latest · Dec 26, 2023 · Winter · 20 lb per hand · 3 sets · 30:10 workout time · About right')
      await slider.press('ArrowRight')
      await expect(slider).toBeFocused()
      await expect(slider).toBeInViewport({ ratio: 1 })
      await expect(slider).toHaveAttribute('aria-valuenow', '2')
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await checkA11y()
      await region.getByRole('combobox', { name: 'Date range' }).selectOption('30')
      await expect(slider).toHaveCount(0)
      await expect(region).toContainText('Add one more entry')
      await region.getByRole('button', { name: 'Exercise load values' }).tap()
      await expect(region.getByRole('table')).toContainText('80')
      await expect(region).toContainText('Name-only loads')
    })
}

test('Retry keeps same-name legacy readings separate with no comparison', async ({ page, baseURL, visit }) => {
  const { heads } = await local(page, baseURL!)
  const common = { ...heads[0], component_id: null, planned: null, track_id: null }
  for (const days of [-60, 0]) {
    heads.push({ ...common, id: randomUUID(), actual: {
      title: 'Lift', modality: 'strength', date: addDays(dateKey, days),
      observations: { loads: [{ exercise: 'Press', load: days ? 10 : 20, unit: days ? 'kg' : 'lb' }] },
    } })
  }
  let fail = true
  await page.route(/\/rest\/v1\/hyrox_activities/, route => fail && route.request().method() === 'GET'
    ? route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, json: {} }) : route.fallback())
  await visit(progress)
  const retry = page.getByRole('button', { name: 'Try again' }).first()
  await expect(retry).toBeVisible()
  await expect(panel(page)).toHaveCount(0)
  fail = false
  await retry.tap()
  await strengthTab(page).tap()
  const region = panel(page)
  await expect(region.getByRole('slider')).toHaveCount(0)
  await expect(region).not.toContainText('across 2 entries')
  await region.getByRole('button', { name: 'Exercise load values' }).tap()
  const table = region.getByRole('table')
  await expect(table.locator('tbody tr')).toHaveCount(2)
  await expect(table).toContainText('10 kg')
  await expect(table).toContainText('20 lb')
  await expect(table).toContainText('22.05')
  await region.getByRole('combobox', { name: 'Date range' }).selectOption('30')
  await expect(table.locator('tbody tr')).toHaveCount(1)
  await expect(table.getByRole('cell', { name: '20', exact: true })).toBeVisible()
  await expect(table).not.toContainText('10 kg')
})

async function saveAndCorrect(page: Page, visit: (url: string) => Promise<unknown>) {
  const dialog = page.getByRole('dialog')
  const weight = (name: string) => dialog.getByLabel(name + ' weight', { exact: true })
  const expand = dialog.getByRole('button', { name: /^Other movements/ })
  const save = dialog.getByRole('button', { name: 'Save details' })
  const copied = weight('Dumbbell curl')
  await weight('Barbell bench press').fill('95')
  await expand.tap()
  await dialog.getByLabel('Standing dumbbell strict press weight unit').selectOption('kg')
  await weight('Standing dumbbell strict press').fill('8')
  await dialog.getByRole('button', { name: /^Copy .*8 kg/i }).tap()
  await expect(copied).toHaveValue('8')
  await save.tap()
  await expect(dialog).toHaveCount(0)
  await visit(progress)
  await previous(page).tap()
  await edit(page).tap()
  await expand.tap()
  await copied.fill('12')
  await dialog.getByRole('button', { name: 'Cancel' }).tap()
  await expect(edit(page)).toBeFocused()
  await edit(page).tap()
  await expand.tap()
  await expect(copied).toHaveValue('8')
  await copied.fill('7')
  await dialog.getByRole('button', { name: /^Performed on,/ }).tap()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await save.tap()
  await expect(dialog).toHaveCount(0)
}

async function inspectCorrection(page: Page, today: string) {
  await page.reload()
  await strengthTab(page).tap()
  await exercise(page).selectOption({ label })
  const region = panel(page)
  await expect(region).toContainText(trendDate(addDays(today, -1)))
  await expect(region).toContainText('15.43 lb per hand')
  await expect(region).toContainText('7 kg per hand')
  await expect(region).toContainText('Add one more entry')
  await expect(region.getByRole('slider')).toHaveCount(0)
  await previous(page).tap()
  await expect(edit(page)).toHaveCount(1)
  await edit(page).tap()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /^Other movements/ }).tap()
  for (const [name, amount, unit] of [
    ['Barbell bench press', '95', 'lb'], ['Standing dumbbell strict press', '8', 'kg'], ['Dumbbell curl', '7', 'kg'],
  ]) {
    await expect(dialog.getByLabel(name + ' weight', { exact: true })).toHaveValue(amount)
    await expect(dialog.getByLabel(name + ' weight unit')).toHaveValue(unit)
  }
}

const corrected = (today: string) => ({ revision: 3, actual: { date: addDays(today, -1), observations: { movements: [
  { exerciseId: 'bench-press', load: 95, unit: 'lb', basis: 'total' },
  { exerciseId: 'strict-press', load: 8, unit: 'kg', basis: 'per hand' },
  { exerciseId: 'bicep-curls', load: 7, unit: 'kg', basis: 'per hand' },
] } } })

test('Previous cancels then replaces one copied load and date before activation', async ({ page, visit, baseURL }) => {
  const data = await local(page, baseURL!)
  data.status = 200
  data.heads[0] = {
    ...data.heads[0], component_id: strength.id,
    actual: { title: strength.title, modality: 'strength', date: dateKey, observations: {},
      recipe: { id: strength.strengthId, contentRevision: revision + '-5x5', plannedMinutes: 60 } },
    planned: { source: 'planned', date: dateKey, contentRevision: revision, contentId: strength.strengthId,
      component: { ...strength, instructions: [...strength.instructions] }, doseOverrides: strength.doseOverrides },
  }
  await visit(progress)
  await previous(page).tap()
  await edit(page).tap()
  await saveAndCorrect(page, visit)
  await inspectCorrection(page, dateKey)
  expect(data.requests).toHaveLength(2)
  expect(data.heads).toMatchObject([corrected(dateKey)])
})

test('Owner mixed-unit checkoff survives cancellation, correction, reload and fresh login in isolation',
  async ({ page, visit }) => {
    test.skip(!backend.available, backend.reason)
    test.setTimeout(120_000)
    const client = backend.client()
    const ids: string[] = []
    try {
      const owner = await provision(client, ids, 'hx31')
      const peer = await provision(client, ids, 'hx31')
      const today = new Date().toISOString().slice(0, 10)
      expect((await client.insertAs('hyrox_tracks', { activation_date: today, time_zone: 'UTC',
        plan: both(today, addDays(today, 1)) }, owner.accessToken)).status).toBe(201)
      await visit('/welcome')
      await page.evaluate(s => localStorage.setItem('clear.auth.session', JSON.stringify(s)), owner)
      await visit(path + today)
      await liftCheck(page).tap()
      await logLift(page).tap()
      await saveAndCorrect(page, visit)
      const rows = async (token: string) => {
        const result = await client.selectAs('hyrox_activities', { user_id: 'eq.' + owner.user.id }, token)
        expect(result.status).toBe(200)
        return hyroxActivitySchema.array().parse(result.body)
      }
      const saved = await rows(owner.accessToken)
      expect(saved).toMatchObject([corrected(today)])
      expect(await rows(peer.accessToken)).toEqual([])
      expect((await client.rpcAs('mutate_hyrox_activity', { p_request: {
        action: 'void', id: saved[0].id, userId: peer.user.id, mutationId: randomUUID(), revision: 3,
      } }, peer.accessToken)).ok).toBe(false)
      await visit('/settings')
      await page.getByRole('button', { name: 'Sign out', exact: true }).tap()
      await expect(page).toHaveURL('/welcome')
      await visit(progress)
      await expect(page).toHaveURL('/welcome')
      await expect(panel(page)).toHaveCount(0)
      const { accessToken, refreshToken, userId } = await client.mintSession(owner.user.email)
      expect(userId).toBe(owner.user.id)
      await page.evaluate(s => localStorage.setItem('clear.auth.session', JSON.stringify(s)),
        { user: owner.user, accessToken, refreshToken, expiresAt: Date.now() + 1800000 })
      await visit(progress)
      await inspectCorrection(page, today)
      expect(await rows(accessToken)).toEqual(saved)
    } finally {
      await Promise.all(ids.map(id => client.deleteUser(id)))
    }
  })
