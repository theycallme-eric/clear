import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { hyroxActivitySchema } from '../src/state/schemas'
import { addDays } from '../src/ui/hyrox/flexible-plan-model'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { both, dateKey, liftCheck, local, logLift, path, provision, revision, runCheck, strength } from './support/hyrox-details'

const progress = '/hyrox?tab=progress'
const previous = (page: Page) => page.getByRole('button', { name: 'Review or edit previous workouts' })
const edit = (page: Page, title: string) => page.getByRole('button', { name: 'Edit ' + title + ' on ' })
const form = (page: Page) => page.getByRole('dialog')
const save = (page: Page) => form(page).getByRole('button', { name: 'Save details' })
const hr = (page: Page) => form(page).getByLabel('Avg HR')
const note = (page: Page) => form(page).getByLabel('Activity note')

async function manualOnly(page: Page) {
  await page.addInitScript(() => Object.defineProperty(window, 'Worker', { value: undefined }))
  const requests: string[] = []
  page.on('worker', () => requests.push('worker'))
  page.on('request', request => {
    if (/ocr|tesseract|traineddata|run-reader|functions\/v1\/generate/i.test(request.url().split('?')[0])) requests.push('scan')
  })
  return requests
}

async function yesterday(page: Page) {
  const date = form(page).getByRole('button', { name: /^Performed on,/ })
  await date.tap()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await expect(date).toBeFocused()
}

test('Previous checkoff retains its draft on failure, reconciles revisions and blocks voids', async ({
  page, visit, baseURL, checkA11y,
}) => {
  const data = await local(page, baseURL!)
  const [run] = data.heads
  const planned = structuredClone(run.planned)
  await visit(progress)
  await previous(page).press('Enter')
  const button = edit(page, 'Track session')
  await button.tap()
  await yesterday(page)
  await hr(page).fill('140')
  await save(page).tap()
  const error = form(page).getByRole('alert')
  await expect(error).toContainText(/try again/i)
  expect(run.actual).toMatchObject({ date: dateKey, observations: {} })
  expect(run.revision).toBe(1)
  await expect(hr(page)).toHaveValue('140')
  data.status = 409
  run.actual.observations = { note: 'Remote note', hr: 132 }
  run.revision++
  await save(page).tap()
  await expect(error).toContainText(/hr 132/)
  await expect(save(page)).toBeDisabled()
  await expect(note(page)).toHaveValue('Remote note')
  await expect(hr(page)).toHaveValue('140')
  expect(data.requests[1]).toEqual(data.requests[0])
  await form(page).getByRole('button', { name: 'Use my draft' }).tap()
  data.status = 200
  await save(page).tap()
  await expect(button).toBeFocused()
  expect(data.requests[2]).toMatchObject({ action: 'correct', id: run.id, revision: 2 })
  expect(run).toMatchObject({ revision: 3, planned, actual: { date: '2023-12-25',
    observations: { note: 'Remote note', hr: 140, purpose: 'speed' } } })
  await checkA11y()
  await button.tap()
  data.status = 409
  run.voided = true
  run.revision++
  await hr(page).fill('130')
  await save(page).tap()
  await expect(error).toContainText('no longer available')
  await expect(save(page)).toBeDisabled()
  await expect(hr(page)).toHaveValue('130')
  await form(page).getByRole('button', { name: 'Cancel' }).tap()
  await expect(form(page)).toHaveCount(0)
  await expect(button).toHaveCount(0)
  await expect(page.getByText('No previous runs or strength workouts yet.')).toBeVisible()
  expect(data.requests).toHaveLength(4)
})

test('Identically named pre-plan lifts outside the chart window keep independent HR and cancel safely', async ({
  page, visit, baseURL, checkA11y,
}) => {
  await page.setViewportSize({ width: 320, height: 490 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const traffic = await manualOnly(page)
  const data = await local(page, baseURL!)
  data.status = 200
  for (const hr of [123, 124]) data.heads.push({
    id: randomUUID(), user_id: data.track.user_id, track_id: null, component_id: null, planned: null,
    revision: 1, voided: false, actual: { title: 'Garage', date: '2023-09-03', modality: 'strength', observations: { hr } },
  })
  await visit(progress)
  const mobile = await page.context().newCDPSession(page)
  await mobile.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 16, bottom: 24 } })
  await page.addStyleTag({ content: ':root { font-size: 125% !important; }' })
  const range = page.getByRole('combobox', { name: 'Date range', exact: true })
  await range.selectOption('30')
  await previous(page).tap()
  const lifts = edit(page, 'Garage')
  await expect(lifts).toHaveCount(2)
  const target = lifts.first()
  await target.press('Enter')
  await expect(hr(page)).toHaveValue('124')
  await expect(form(page).locator('input[type=file]')).toHaveCount(0)
  await expect(form(page).getByText(/scan|sample|upload|screenshot/i)).toHaveCount(0)
  await hr(page).fill('155')
  await form(page).getByRole('button', { name: 'Cancel' }).tap()
  await expect(target).toBeFocused()
  expect(data.requests).toHaveLength(0)
  await target.tap()
  await expect(hr(page)).toHaveValue('124')
  await hr(page).fill('131')
  await page.setViewportSize({ width: 320, height: 360 })
  await note(page).focus()
  await expect.poll(() => form(page).evaluate(el => {
    const r = el.getBoundingClientRect()
    return r.top >= 16 && r.bottom <= innerHeight - 24
  })).toBe(true)
  await expect.poll(() => form(page).locator('.clr-scroll-region__scroller').evaluate(el =>
    el.scrollTop > 0 && el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await expect(save(page)).toBeInViewport({ ratio: 1 })
  await checkA11y()
  await save(page).press('Enter')
  await expect(target).toBeFocused()
  await expect(range).toHaveValue('30')
  expect(data.requests).toHaveLength(1)
  expect(data.requests[0]).toMatchObject({ id: data.heads[2].id, action: 'correct', revision: 1 })
  expect(data.heads[1].actual.observations).toEqual({ hr: 123 })
  expect(data.heads[2].actual.observations).toEqual({ hr: 131 })
  await page.reload()
  await previous(page).tap()
  await target.tap()
  await expect(hr(page)).toHaveValue('131')
  expect(traffic).toEqual([])
})

function movements(page: Page) {
  const expand = form(page).getByRole('button', { name: /^Other movements/ })
  const weight = (name: string) => form(page).getByLabel(name + ' weight', { exact: true })
  const press = weight('Standing dumbbell strict press')
  const curl = weight('Dumbbell curl')
  const bench = weight('Barbell bench press')
  return { expand, press, curl, bench }
}

async function enterLift(page: Page) {
  const { expand, press, curl, bench } = movements(page)
  await bench.fill('95')
  await expand.tap()
  await form(page).getByLabel('Standing dumbbell strict press weight unit', { exact: false }).selectOption('kg')
  await press.fill('8')
  await form(page).getByRole('button', { name: /^Copy .*8 kg/i }).tap()
  await expect(curl).toHaveValue('8')
  await note(page).fill('Keep this note')
  await save(page).tap()
  await expect(form(page)).toHaveCount(0)
}

test('A scheduled mixed lift reopens its copies, note and recipe on the same head', async ({
  page, baseURL, visit,
}) => {
  const traffic = await manualOnly(page)
  const data = await local(page, baseURL!)
  data.status = 200
  data.heads.push({
    ...data.heads[0], id: randomUUID(), component_id: strength.id,
    actual: { title: strength.title, modality: 'strength', date: dateKey, observations: {},
      recipe: { id: strength.strengthId, contentRevision: revision + '-5x5', plannedMinutes: 60 } },
    planned: { source: 'planned', date: dateKey, contentRevision: revision, contentId: strength.strengthId,
      component: { ...strength, instructions: [...strength.instructions] }, doseOverrides: strength.doseOverrides },
  })
  await visit(progress)
  await previous(page).tap()
  const button = edit(page, 'Upper push')
  await button.tap()
  await enterLift(page)
  await button.tap()
  const { expand, press, curl, bench } = movements(page)
  await expand.tap()
  await expect(curl).toHaveValue('8')
  await curl.fill('7')
  await bench.fill('105')
  await yesterday(page)
  await save(page).tap()
  await expect(button).toBeFocused()
  await page.reload()
  await previous(page).tap()
  await button.tap()
  await expand.tap()
  await expect(bench).toHaveValue('105')
  await expect(press).toHaveValue('8')
  await expect(curl).toHaveValue('7')
  await expect(note(page)).toHaveValue('Keep this note')
  expect(data.heads).toHaveLength(2)
  expect(data.heads[1]).toMatchObject({ revision: 3, planned: { date: dateKey }, actual: {
    date: '2023-12-25', recipe: { id: strength.strengthId }, observations: { movements: [
      { exerciseId: 'bench-press', load: 105, unit: 'lb' },
      { exerciseId: 'strict-press', load: 8, unit: 'kg', basis: 'per hand' },
      { exerciseId: 'bicep-curls', load: 7, unit: 'kg', basis: 'per hand' },
    ] },
  } })
  expect(traffic).toEqual([])
})

test('Hosted corrections replay once and keep schedule, copied loads and notes through owner changes', async ({
  page, visit,
}) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  try {
    const owner = await provision(client, ids, 'hx21')
    const peer = await provision(client, ids, 'hx21')
    const today = new Date().toISOString().slice(0, 10)
    for (const account of [owner, peer]) {
      expect((await client.insertAs('hyrox_tracks', { activation_date: today, time_zone: 'UTC',
        plan: both(today, addDays(today, 1)) }, account.accessToken)).status).toBe(201)
    }
    const oldId = randomUUID()
    expect((await client.rpcAs('mutate_hyrox_activity', { p_request: {
      action: 'record', id: oldId, mutationId: randomUUID(), userId: owner.user.id,
      actual: { title: 'Gym', modality: 'strength', date: addDays(today, -90), observations: { hr: 115 } },
    } }, owner.accessToken)).ok).toBe(true)
    async function rows(token: string) {
      const result = await client.selectAs('hyrox_activities', { user_id: 'eq.' + owner.user.id }, token)
      expect(result.status).toBe(200)
      return hyroxActivitySchema.array().parse(result.body)
    }
    async function signOut() {
      await visit('/settings')
      await page.getByRole('button', { name: 'Sign out', exact: true }).tap()
      await expect(page).toHaveURL('/welcome')
    }
    const traffic = await manualOnly(page)
    await visit('/welcome')
    await page.evaluate(s => localStorage.setItem('clear.auth.session', JSON.stringify(s)), owner)
    await visit(path + today)
    await runCheck(page).tap()
    await expect(runCheck(page)).toBeChecked()
    await liftCheck(page).tap()
    await logLift(page).tap()
    await enterLift(page)
    const { expand, bench, press, curl } = movements(page)
    const before = await rows(owner.accessToken)
    expect(before).toHaveLength(3)
    const lift = before.find(row => row.component_id === 'lift')!
    const run = before.find(row => row.component_id === 'run')!
    await visit(progress)
    await previous(page).tap()
    await edit(page, 'Track session').tap()
    await yesterday(page)
    await hr(page).fill('159')
    await save(page).tap()
    await expect(form(page)).toHaveCount(0)
    await edit(page, 'Upper push').tap()
    await expand.tap()
    await expect(curl).toHaveValue('8')
    await curl.fill('7')
    await bench.fill('105')
    await yesterday(page)
    const attempts: unknown[] = []
    await page.route('**/rest/v1/rpc/mutate_hyrox_activity*', async route => {
      if (route.request().method() !== 'POST') return route.fallback()
      attempts.push(route.request().postDataJSON().p_request)
      if (attempts.length > 1) return route.fallback()
      const response = await route.fetch()
      expect(response.ok()).toBe(true)
      await route.fulfill({ response, status: 503, json: {} })
    })
    await save(page).tap()
    await expect(form(page).getByRole('alert')).toContainText(/try again/i)
    await expect(curl).toHaveValue('7')
    await save(page).tap()
    await expect(form(page)).toHaveCount(0)
    expect(attempts).toHaveLength(2)
    expect(attempts[1]).toEqual(attempts[0])
    await edit(page, 'Gym').tap()
    await hr(page).fill('125')
    await save(page).tap()
    await expect(form(page)).toHaveCount(0)
    expect(await rows(peer.accessToken)).toEqual([])
    expect((await client.rpcAs('mutate_hyrox_activity', { p_request: {
      action: 'correct', id: oldId, userId: peer.user.id, mutationId: randomUUID(), revision: 2,
      actual: before.find(row => row.id === oldId)!.actual,
    } }, peer.accessToken)).ok).toBe(false)
    await signOut()
    await visit(progress)
    await expect(page).toHaveURL('/welcome')
    await expect(previous(page)).toHaveCount(0)
    await page.evaluate(s => localStorage.setItem('clear.auth.session', JSON.stringify(s)), peer)
    await visit(progress)
    await previous(page).tap()
    await expect(page.getByText('No previous runs or strength workouts yet.')).toBeVisible()
    await expect(edit(page, 'Gym')).toHaveCount(0)
    await signOut()
    const { accessToken, refreshToken, userId } = await client.mintSession(owner.user.email)
    expect(userId).toBe(owner.user.id)
    await page.evaluate(s => localStorage.setItem('clear.auth.session', JSON.stringify(s)),
      { user: owner.user, accessToken, refreshToken, expiresAt: Date.now() + 1800000 })
    await visit(progress)
    await previous(page).tap()
    await expect(edit(page, 'Upper push')).toHaveCount(1)
    await edit(page, 'Upper push').tap()
    await expand.tap()
    await expect(bench).toHaveValue('105')
    await expect(press).toHaveValue('8')
    await expect(curl).toHaveValue('7')
    await expect(note(page)).toHaveValue('Keep this note')
    const after = await rows(accessToken)
    expect(after).toHaveLength(3)
    expect(after.find(row => row.id === run.id)).toMatchObject({ revision: 2, planned: run.planned,
      actual: { date: addDays(today, -1), observations: { hr: 159 } } })
    expect(after.find(row => row.id === lift.id)).toMatchObject({ revision: 3, planned: lift.planned,
      actual: { date: addDays(today, -1), observations: { note: 'Keep this note', movements: [
        { exerciseId: 'bench-press', load: 105, unit: 'lb' },
        { exerciseId: 'strict-press', load: 8, unit: 'kg', basis: 'per hand' },
        { exerciseId: 'bicep-curls', load: 7, unit: 'kg', basis: 'per hand' },
      ] } } })
    expect(after.find(row => row.id === oldId)).toMatchObject({ revision: 2, planned: null,
      actual: { date: addDays(today, -90), observations: { hr: 125 } } })
    expect(traffic).toEqual([])
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
