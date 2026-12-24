import type { Page } from '@playwright/test'
import { hyroxActivitySchema, hyroxActivityMutationSchema } from '../src/state/schemas'
import { addDays } from '../src/ui/hyrox/flexible-plan-model'
import { test, expect } from './fixtures'
import { backend } from './support/backend'
import { both, local, provision } from './support/hyrox-details'

const path = '/hyrox?tab=progress'
const add = (page: Page) => page.getByRole('button', { name: 'Add past activity', exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const save = (page: Page) => dialog(page).getByRole('button', { name: 'Save activity' })
const type = (page: Page, name: string) => dialog(page).getByRole('group', { name: 'Activity type' })
  .getByRole('button', { name, exact: true })
const hr = (page: Page) => dialog(page).getByLabel('Avg HR')
const noCredit = (page: Page) => expect(page.getByRole('progressbar', { name: /required sessions/ }))
  .toHaveAccessibleName('0 of 3 required sessions')

async function setup(page: Page, baseURL: string, loseFirst = false) {
  const { heads, requests, track } = await local(page, baseURL)
  heads.length = 0
  track.paused = false
  await page.route('**/rest/v1/rpc/mutate_hyrox_activity*', async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    const request = hyroxActivityMutationSchema.parse(route.request().postDataJSON().p_request)
    if (request.action !== 'record' || request.link || request.userId !== track.user_id) throw Error('Expected independent record')
    requests.push(request)
    const replayed = heads.some(row => row.id === request.id)
    if (!replayed) heads.push({ id: request.id, user_id: track.user_id, track_id: null, component_id: null,
      planned: null, actual: request.actual, revision: 1, voided: false })
    await route.fulfill({ status: loseFirst && !replayed ? 503 : 200, headers: { 'access-control-allow-origin': '*' }, json: { mutationId: request.mutationId, replayed } })
  })
  return { heads, requests }
}

async function reopen(page: Page, title: string) {
  await noCredit(page)
  await page.getByRole('button', { name: 'Workout history' }).tap()
  const edit = page.getByRole('button', { name: 'Edit details for ' + title, exact: true })
  await expect(edit).toHaveCount(1)
  await edit.press('Enter')
  await expect(dialog(page)).toBeVisible()
}

test('Pre-plan run and recipe lift retain independent dates, measurements and duration', async ({
  page, baseURL, visit, checkA11y,
}) => {
  const { requests, heads } = await setup(page, baseURL!)
  await visit(path)
  await expect(page.getByText(/before your plan/i)).toBeVisible()
  await add(page).press('Enter')
  const form = dialog(page)
  const date = form.getByRole('button', { name: /^Performed on,/ })
  await date.tap()
  await expect(form.getByRole('button', { name: 'Wed, Dec 27, 2023', exact: true })).toBeDisabled()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await expect(date).toBeFocused()
  await expect(date).toHaveAccessibleName(/Dec 24/)
  await form.getByLabel('Run type').selectOption('tempo')
  await hr(page).fill('157')
  await form.getByLabel('Avg cadence').fill('171')
  await form.getByLabel('Distance', { exact: true }).fill('3')
  await type(page, 'Strength').tap()
  await expect(hr(page)).toHaveValue('')
  await expect(date).toHaveAccessibleName(/Dec 25/)
  await hr(page).fill('121')
  await form.getByLabel('Workout', { exact: true }).selectOption({ label: 'Upper body · A' })
  const duration = form.getByRole('button', { name: '45 min' })
  await duration.tap()
  const weight = form.getByLabel('Barbell bench press weight', { exact: true })
  await weight.fill('95')
  await type(page, 'Run').press('Enter')
  await expect(date).toHaveAccessibleName(/Dec 24/)
  await expect(hr(page)).toHaveValue('157')
  await expect(form.getByLabel('Run type')).toHaveValue('tempo')
  await expect(form.getByLabel('Avg cadence')).toHaveValue('171')
  await type(page, 'Strength').tap()
  await expect(duration).toHaveAttribute('aria-pressed', 'true')
  await expect(weight).toHaveValue('95')
  await expect(hr(page)).toHaveValue('121')
  await checkA11y()
  await save(page).tap()
  await expect(form).toHaveCount(0)
  expect(requests).toHaveLength(1)
  expect(heads[0].actual).toMatchObject({ date: '2023-12-25', modality: 'strength',
    recipe: { id: 'HXS-UPPER-A-45', plannedMinutes: 45, contentRevision: 'draft-2026-12-21-bench-5x5' },
    observations: { hr: 121, movements: [{ load: 95, unit: 'lb' }] } })
  await page.reload()
  await page.getByRole('region', { name: 'Trends' }).getByRole('button', { name: 'Strength' }).tap()
  const trends = page.getByRole('region', { name: 'Trends' })
  await expect(trends).toContainText('95 lb total')
  await expect(trends).toContainText('Dec 25, 2023')
  await expect(trends).toContainText('Add one more entry')
  await expect(trends.getByRole('slider')).toHaveCount(0)
  await reopen(page, 'Upper body · A · 45 min')
  await expect(form.getByText('Main lift')).toBeVisible()
  await expect(weight).toHaveValue('95')
  await form.getByRole('button', { name: 'Cancel' }).tap()
  await expect(form).toHaveCount(0)
  expect(requests).toHaveLength(1)
})

test('Manual HR alone on a short phone, cancellation and keyboard scrolling', async ({
  page, baseURL, visit, checkA11y,
}) => {
  await page.setViewportSize({ width: 320, height: 490 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => Object.defineProperty(window, 'Worker', { value: undefined }))
  const traffic: string[] = []
  page.on('worker', () => traffic.push('worker'))
  page.on('request', req => {
    if (/ocr|tesseract|traineddata|run-reader|functions\/v1\/generate/i.test(req.url().split('?')[0])) traffic.push('scan')
  })
  const { heads, requests } = await setup(page, baseURL!)
  await visit(path)
  const mobile = await page.context().newCDPSession(page)
  await mobile.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 16, bottom: 24 } })
  await page.addStyleTag({ content: ':root { font-size: 125% !important; }' })
  const form = dialog(page)
  await add(page).tap()
  await hr(page).fill('166')
  await form.getByRole('button', { name: 'Cancel' }).tap()
  await expect(add(page)).toBeFocused()
  expect(requests).toHaveLength(0)
  await add(page).press('Enter')
  await expect(hr(page)).toHaveValue('')
  await type(page, 'Strength').tap()
  await expect(form.locator('input[type=file]')).toHaveCount(0)
  await expect(form.getByText(/scan|sample|screenshot|upload/i)).toHaveCount(0)
  await expect(form.getByLabel('Workout', { exact: true })).toHaveValue('')
  await hr(page).fill('251')
  await page.setViewportSize({ width: 320, height: 360 })
  await expect.poll(() => form.evaluate(el => {
    const bounds = el.getBoundingClientRect()
    return bounds.top >= 16 && bounds.bottom <= window.innerHeight - 24
  })).toBe(true)
  await expect(save(page)).toBeInViewport({ ratio: 1 })
  await save(page).tap()
  await expect(form.getByRole('alert')).toBeFocused()
  expect(requests).toHaveLength(0)
  await hr(page).fill('132')
  await form.getByLabel('Activity note').focus()
  await expect.poll(() => form.locator('.clr-scroll-region__scroller').evaluate(el =>
    el.scrollTop > 0 && el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await checkA11y()
  await save(page).press('Enter')
  await expect(form).toHaveCount(0)
  expect(heads).toHaveLength(1)
  expect(heads[0].actual.observations).toEqual({ hr: 132 })
  await page.reload()
  await reopen(page, 'Strength workout')
  await expect(hr(page)).toHaveValue('132')
  await expect(form.getByLabel('Time', { exact: true })).toHaveValue('')
  expect(traffic).toEqual([])
})

async function runWithLostReply(page: Page, hosted = false) {
  await add(page).tap()
  await dialog(page).getByLabel('Run type').selectOption('tempo')
  await hr(page).fill('163')
  await dialog(page).getByLabel('Avg cadence').fill('170')
  let lost = false
  if (hosted) await page.route('**/rest/v1/rpc/mutate_hyrox_activity*', async route => {
    if (lost || route.request().method() !== 'POST') return route.fallback()
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    lost = true
    await route.fulfill({ response, status: 503, json: {} })
  })
  await save(page).tap()
  await expect(dialog(page).getByRole('alert')).toContainText(/retry/i)
  await expect(type(page, 'Strength')).toBeDisabled()
  await expect(hr(page)).toBeDisabled()
  await dialog(page).getByRole('button', { name: 'Retry save' }).tap()
  await expect(dialog(page)).toHaveCount(0)
}

async function verifyRun(page: Page) {
  await page.getByLabel('Metric').selectOption({ label: 'Avg cadence' })
  await expect(page.getByRole('region', { name: 'Trends' })).toContainText('170 spm')
  await reopen(page, 'Tempo run')
  await expect(hr(page)).toHaveValue('163')
  await expect(dialog(page).getByLabel('Avg cadence')).toHaveValue('170')
}

test('Past run records once and enters purpose trends', async ({ page, baseURL, visit }) => {
  const { heads, requests } = await setup(page, baseURL!, true)
  await visit(path)
  await runWithLostReply(page)
  expect(requests).toHaveLength(2)
  expect(requests[1]).toEqual(requests[0])
  expect(heads).toHaveLength(1)
  expect(heads[0].actual.observations).toEqual({ purpose: 'tempo', hr: 163, cadenceSpm: 170 })
  await page.reload()
  await verifyRun(page)
})

test('Hosted pre-plan save replays once, stays private and survives fresh login', async ({ page, visit }) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  try {
    const owner = await provision(client, ids, 'hx20')
    const peer = await provision(client, ids, 'hx20')
    const today = new Date().toISOString().slice(0, 10)
    expect((await client.insertAs('hyrox_tracks', { activation_date: today, time_zone: 'UTC',
      plan: both(today, addDays(today, 1)) }, owner.accessToken)).status).toBe(201)
    await visit('/welcome')
    await page.evaluate(s => localStorage.setItem('clear.auth.session', JSON.stringify(s)), owner)
    await visit(path)
    await runWithLostReply(page, true)
    await add(page).tap()
    await type(page, 'Strength').tap()
    await hr(page).fill('123')
    await save(page).tap()
    await expect(dialog(page)).toHaveCount(0)
    const filter = { user_id: 'eq.' + owner.user.id }
    const records = await client.selectAs('hyrox_activities', filter, owner.accessToken)
    const rows = hyroxActivitySchema.array().parse(records.body)
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row).toMatchObject({ track_id: null, planned: null, component_id: null,
      revision: 1, actual: { date: addDays(today, -1) } })
    expect(rows.find(row => row.actual.modality === 'strength')?.actual.observations).toEqual({ hr: 123 })
    const denied = await client.selectAs('hyrox_activities', filter, peer.accessToken)
    expect(denied.status).toBe(200)
    expect(denied.body).toEqual([])
    await visit('/settings')
    await page.getByRole('button', { name: 'Sign out', exact: true }).tap()
    await expect(page).toHaveURL('/welcome')
    await visit(path)
    await expect(page).toHaveURL('/welcome')
    await expect(add(page)).toHaveCount(0)
    const { accessToken, refreshToken, userId } = await client.mintSession(owner.user.email)
    expect(userId).toBe(owner.user.id)
    await page.evaluate(s => localStorage.setItem('clear.auth.session', JSON.stringify(s)),
      { user: owner.user, accessToken, refreshToken, expiresAt: Date.now() + 1800000 })
    await visit(path)
    await verifyRun(page)
    await dialog(page).getByRole('button', { name: 'Cancel' }).tap()
    await page.getByRole('button', { name: 'Edit details for Strength workout' }).tap()
    await expect(hr(page)).toHaveValue('123')
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
