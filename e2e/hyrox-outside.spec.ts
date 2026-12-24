import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import { hyroxActivitySchema, type HyroxActivity, type HyroxActivityMutation } from '../src/state/schemas'
import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'
import { backend } from './support/backend'

const revision = 'draft-2026-12-21-bench'
const run = {
  kind: 'run', id: 'run', title: 'Track session', purpose: 'speed', targetMinutes: 32, targetKm: 5,
  effort: 'Steady effort', display: {
    zone: 'Zone 3', intervals: '4 × 800 m', recovery: '90 s jog', pace: '5:30 / km',
    warmup: '8 min easy', cooldown: 'Walk home',
  },
} as const
const strength = {
  kind: 'workout', sessionKind: 'strength', id: 'lift', title: 'Upper push', instructions: ['Use the bench.'],
  strengthId: 'HXS-UPPER-A-60', chosenMinutes: 60, focus: 'upper', variant: 'A',
  doseOverrides: { mainSetsCap: 1, omitOptionalPractice: true },
} as const
const race = { kind: 'workout', sessionKind: 'race', id: 'race' } as const

const runCheck = (page: Page) => page.getByRole('checkbox', { name: 'Track session complete' })
const liftCheck = (page: Page) => page.getByRole('checkbox', { name: 'Upper push complete' })
const path = '/hyrox/day/'
const dateKey = '2023-12-26'
function both(date: string, rest: string, raceDate: string) {
  return {
    version: 1, contentRevision: revision, preparedForStartDate: date, raceDate,
    days: [{ date, components: [run, strength] }, { date: rest, components: [] }, { date: raceDate, components: [race] }],
  }
}

async function local(page: Page, baseURL: string, today = dateKey) {
  await page.clock.setFixedTime(new Date(today + 'T11:00:00Z'))
  await syntheticApp(page, new URL(baseURL).origin, { skin: 'mono', effects: 'off' })
  const track = {
    id: randomUUID(), user_id: '00000000-0000-4000-8000-000000000061',
    revision: 1, paused: false, activation_date: dateKey, time_zone: 'UTC',
    plan: both(dateKey, '2023-12-27', '2023-12-28'),
  }
  const requests: HyroxActivityMutation[] = []
  const heads: HyroxActivity[] = []
  const headers = { 'access-control-allow-origin': '*' }
  const state = { status: 503, requests, heads, track }
  await page.route(/\/rest\/v1\/(hyrox_(tracks|activities)|rpc\/mutate_hyrox_activity)/, async route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fallback()
    if (request.method() === 'GET') {
      return route.fulfill({ headers, json: request.url().includes('hyrox_tracks') ? [track] : heads })
    }
    const intent: HyroxActivityMutation = request.postDataJSON().p_request
    requests.push(intent)

    if (state.status !== 200) return route.fulfill({ headers, status: state.status, json: {} })
    if (intent.action === 'correct') {
      const head = heads.find(h => h.id === intent.id)!
      expect(head.revision).toBe(intent.revision)
      const { strengthVersion, summaryVersion, ...actual } = intent.actual
      expect(strengthVersion).toBe(intent.actual.modality === 'strength' ? 1 : undefined)
      expect(summaryVersion).toBeUndefined()
      head.actual = actual
      head.revision++
      return route.fulfill({ headers, json: { mutationId: intent.mutationId, replayed: false } })
    }
    if (intent.action !== 'record') throw Error('Expected record')
    heads.push({
      id: intent.id, user_id: track.user_id, revision: 1, voided: false, actual: intent.actual,
      track_id: intent.link ? track.id : null, component_id: intent.link?.componentId ?? null,
      planned: intent.link ? { date: dateKey, source: 'outside', component: { ...strength, instructions: [...strength.instructions] }, contentRevision: revision,
        contentId: strength.strengthId, doseOverrides: strength.doseOverrides } : null,
    })
    return route.fulfill({ headers, json: { mutationId: intent.mutationId, replayed: false } })
  })
  return state
}

const add = (page: Page) => page.getByRole('button', { name: 'Record outside activity' })
const save = (page: Page) => page.getByRole('button', { name: 'Save activity' })
const match = (page: Page) => page.getByLabel('Strength credit')
const performed = (page: Page) => page.getByRole('button', { name: /Performed on/ })
async function yesterday(page: Page) {
  await performed(page).tap()
  const grid = page.getByRole('group', { name: 'Calendar picker' })
  await grid.getByRole('button', { pressed: true }).press('ArrowLeft')
  await page.keyboard.press('Enter')
  await expect(performed(page)).toBeFocused()
}

async function start(page: Page, title: string, modality: string) {
  await add(page).tap()
  await page.getByLabel('Activity name').fill(title)
  await page.getByLabel('Activity type').selectOption(modality)
}

test('@hx-outside Rest to outside plan keeps independent measurements through retry', async ({
  page, visit, checkA11y, baseURL,
}) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const data = await local(page, baseURL!)
  await visit(path + '2023-12-27')
  await expect(page.getByText('Rest', { exact: true }).last()).toBeVisible()
  await start(page, 'Hill reps', 'run')
  await expect(match(page)).toHaveCount(0)
  await performed(page).tap()
  const picker = page.getByRole('group', { name: 'Calendar picker' })
  await expect(picker.getByRole('button', { name: /Dec 27/ })).toBeDisabled()
  await picker.getByRole('button', { name: /Dec 25/ }).tap()
  await page.getByLabel('Distance', { exact: true }).fill('3.4')
  await page.getByLabel('Distance unit').selectOption('mi')
  await page.getByLabel('Average pace').fill('5:02')
  await page.getByLabel('Pace unit').selectOption('km')
  await page.getByLabel('Avg HR').fill('149.5')
  await save(page).tap()
  await expect(page.getByRole('alert')).toContainText('whole')
  expect(data.requests).toHaveLength(0)
  await page.getByLabel('Avg HR').fill('149')
  await save(page).tap()
  await expect(page.getByRole('alert')).toContainText(/retry/i)
  await checkA11y()
  data.status = 200
  await page.getByRole('button', { name: 'Retry save' }).press('Enter')
  await expect(page).toHaveURL(/day\/2023-12-25/)
  await page.reload()
  await expect(page.getByText('Hill reps', { exact: true })).toHaveCount(1)
  expect(data.requests).toHaveLength(2)
  expect(data.requests[0]).toEqual(data.requests[1])
  expect(data.requests[0]).not.toHaveProperty('link')
  expect(data.requests[0]).toMatchObject({ actual: { date: '2023-12-25', modality: 'run',
    observations: { distance: 3.4, distanceUnit: 'mi', paceSeconds: 302, paceUnit: 'km', hr: 149 } } })
})

test('@hx-outside stale match keeps the draft for an independent save', async ({ page, visit, baseURL }) => {
  const data = await local(page, baseURL!)
  data.status = 409
  await visit(path + dateKey)
  await start(page, 'Barbell circuit', 'strength')
  await page.getByLabel('Add exercise').selectOption({ label: 'Cable row' })
  await page.getByLabel('Cable row weight unit').selectOption('kg')
  await page.getByLabel('Cable row weight', { exact: true }).fill('25')
  await match(page).selectOption('lift')
  await save(page).tap()
  await expect(page.getByRole('alert')).toContainText('without')
  await expect(page.getByLabel('Activity name')).toHaveValue('Barbell circuit')
  data.status = 200
  await match(page).selectOption('')
  await save(page).tap()
  await expect(page.getByText('Barbell circuit', { exact: true })).toBeVisible()
  expect(data.requests[0]).toMatchObject({ link: { componentId: 'lift', trackRevision: 1, source: 'outside' } })
  expect(data.requests[1]).not.toHaveProperty('link')
  expect(data.requests[1]).toMatchObject({ actual: { observations: { movements: [{ exercise: 'Cable row', load: 25, unit: 'kg', basis: 'total' }] } } })
  await expect(liftCheck(page)).not.toBeChecked()
})

test('@hx-outside other activity matches only the chosen strength session', async ({ page, visit, baseURL }) => {
  const data = await local(page, baseURL!)
  data.status = 200
  await visit(path + dateKey)
  await start(page, 'Group session', 'other')
  await expect(match(page)).toHaveValue('')
  await expect(match(page).locator('option')).toHaveCount(2)
  await match(page).selectOption('lift')
  await page.getByRole('textbox', { name: 'Duration' }).fill('40')
  await page.getByLabel('Notes').fill('Steady')
  await save(page).tap()
  await expect(liftCheck(page)).toBeChecked()
  await expect(runCheck(page)).not.toBeChecked()
  await expect(page.getByText('Group session', { exact: true })).toBeVisible()
  expect(data.requests).toHaveLength(1)
  expect(data.requests[0]).toMatchObject({ link: { componentId: 'lift', source: 'outside' },
    actual: { modality: 'other', observations: { elapsedSeconds: 2400, note: 'Steady' } } })
  await page.getByRole('button', { name: 'Log workout' }).tap()
  await yesterday(page)
  await page.getByRole('button', { name: 'Save details' }).tap()
  await expect(page.getByText('Details saved.')).toBeVisible()
  await page.getByRole('button', { name: 'Close details' }).tap()
  await expect(liftCheck(page)).toBeChecked()
  expect(data.heads).toMatchObject([{ revision: 2, planned: { date: dateKey }, component_id: 'lift',
    actual: { date: '2023-12-25', observations: { elapsedSeconds: 2400, note: 'Steady' } } }])
  await start(page, 'Second class', 'external')
  await expect(match(page).locator('option')).toHaveCount(1)
})

test('@hx-outside Manual strength backdates, cancels and corrects HR alone with no scan worker', async ({
  page, visit, baseURL, checkA11y,
}) => {
  await page.setViewportSize({ width: 320, height: 490 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => Object.defineProperty(window, 'Worker', { value: undefined }))
  const traffic: string[] = []
  page.on('worker', () => traffic.push('worker'))
  page.on('request', req => {
    if (/ocr|tesseract|traineddata|run-reader|functions\/v1\/generate/i.test(req.url().split('?')[0])) traffic.push('scan')
  })
  const data = await local(page, baseURL!)
  await visit(path + dateKey)
  const mobile = await page.context().newCDPSession(page)
  await mobile.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 16, bottom: 24 } })
  await page.addStyleTag({ content: ':root { font-size: 125% !important; }' })
  await start(page, 'Garage lifting', 'strength')
  const dialog = page.getByRole('dialog')
  const hr = dialog.getByLabel('Avg HR')
  const edit = page.getByRole('button', { name: 'Edit details for Garage lifting' })
  async function manual() {
    await expect(hr).toBeEditable()
    await expect(dialog.locator('input[type=file]')).toHaveCount(0)
    await expect(dialog.getByText(/scan|sample|screenshot|upload/i)).toHaveCount(0)
    await expect(dialog.getByLabel('Time', { exact: true })).toHaveValue('')
  }
  await manual()
  await yesterday(page)
  await hr.fill('251')
  await page.setViewportSize({ width: 320, height: 360 })
  await expect.poll(() => dialog.evaluate(el => {
    const bounds = el.getBoundingClientRect()
    return bounds.top >= 16 && bounds.bottom <= window.innerHeight - 24
  })).toBe(true)
  await expect.poll(() => dialog.locator('.clr-scroll-region__scroller').evaluate(el =>
    el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await expect(save(page)).toBeInViewport({ ratio: 1 })
  await save(page).tap()
  await expect(dialog.getByRole('alert')).toBeFocused()
  expect(data.requests).toHaveLength(0)
  await hr.fill('138')
  await dialog.getByLabel('Activity type').selectOption('run')
  await expect(hr).toHaveValue('')
  await hr.fill('156')
  await dialog.getByLabel('Activity type').selectOption('strength')
  await expect(hr).toHaveValue('138')
  await checkA11y()
  await save(page).tap()
  await expect(dialog.getByRole('alert')).toContainText(/retry/i)
  await expect(hr).toHaveValue('138')
  await expect(hr).toBeDisabled()
  data.status = 200
  await dialog.getByRole('button', { name: 'Retry save' }).press('Enter')
  await expect(page).toHaveURL(/day\/2023-12-25/)
  expect(data.requests[0]).toEqual(data.requests[1])
  expect(data.heads[0].actual.observations).toEqual({ hr: 138 })
  await page.reload()
  await edit.press('Enter')
  await manual()
  await expect(hr).toHaveValue('138')
  await hr.fill('145')
  await dialog.getByRole('button', { name: 'Cancel' }).tap()
  await expect(edit).toBeFocused()
  expect(data.requests).toHaveLength(2)
  await edit.tap()
  await expect(hr).toHaveValue('138')
  await hr.fill('139')
  await dialog.getByRole('button', { name: 'Save details' }).tap()
  await expect(edit).toBeFocused()
  await page.reload()
  await expect(page.getByText('139 bpm')).toBeVisible()
  expect(data.heads).toHaveLength(1)
  expect(data.heads[0]).toMatchObject({ revision: 2, planned: null, component_id: null, actual: { date: '2023-12-25' } })
  expect(data.heads[0].actual.observations).toEqual({ hr: 139 })
  await visit(path + dateKey)
  await expect(liftCheck(page)).not.toBeChecked()
  await expect(runCheck(page)).not.toBeChecked()
  expect(traffic).toEqual([])
})

test('@hx-outside pause keeps Day read only', async ({ page, visit, baseURL }) => {
  const data = await local(page, baseURL!)
  data.track.paused = true
  await visit(path + dateKey)
  await expect(page.getByText(/Track paused/).last()).toBeVisible()
  await expect(add(page)).toHaveCount(0)
})

test('@hx-outside ended track keeps Day read only', async ({ page, visit, baseURL }) => {
  await local(page, baseURL!, '2023-12-29')
  await visit(path + dateKey)
  await expect(page.getByText(/Preparation ended/).last()).toBeVisible()
  await expect(add(page)).toHaveCount(0)
})

const signedOut = test.extend({
  checkA11y: async ({ page, checkA11y }, use) => {
    await use(async () => {
      await expect(page).toHaveURL('/welcome')
      await expect(page.getByRole('button', { name: 'Get started' })).toBeVisible()
      await checkA11y()
    })
  },
})

signedOut('@hx-outside signed out cannot read or change assignments', async ({ page, visit }) => {
  let requests = 0
  await page.route(/\/rest\/v1\/(hyrox_|rpc\/mutate_hyrox_activity)/, route => {
    requests++
    return route.abort()
  })
  await visit(path + dateKey)
  expect(requests).toBe(0)
})

test('@hx-outside owner saves outside work and recovers from duplicate credit', async ({
  page, visit, checkA11y,
}) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  async function provision() {
    const email = 'clear-e2e-' + namespaceId() + '-hx19-' + randomUUID().slice(0, 10) + '@example.com'
    const { id } = await client.ensureConfirmedUser(email)
    ids.push(id)
    const { accessToken, refreshToken, userId } = await client.mintSession(email)
    expect(userId).toBe(id)
    expect((await client.rpcAs('complete_onboarding', {
      p_location_name: 'Training gym', p_location_tier: 'home', p_equipment: ['bodyweight', 'dumbbells'],
      p_experience_level: 'some', p_goal_preset: 'balanced', p_sections: ['warmup', 'primary_lift', 'cooldown'],
      p_avoid_patterns: [], p_note: null,
    }, accessToken)).ok).toBe(true)
    return { user: { id, email }, accessToken, refreshToken, expiresAt: Date.now() + 1800000 }
  }

  try {
    const owner = await provision()
    const peer = await provision()
    const now = Date.now()

    const [outside, date, rest, race] = [-1, 0, 1, 2].map(i => new Date(now + i * 86400000).toISOString().slice(0, 10))
    const created = await client.insertAs('hyrox_tracks', {
      activation_date: date, time_zone: 'UTC', plan: both(date, rest, race),
    }, owner.accessToken)
    expect(created.status).toBe(201)
    async function load(token = owner.accessToken) {
      const rows = await client.selectAs('hyrox_activities', { user_id: 'eq.' + owner.user.id }, token)
      expect(rows.status).toBe(200)
      return hyroxActivitySchema.array().parse(rows.body)
    }
    await visit('/welcome')
    await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify(value)), owner)
    await visit(path + date)
    await start(page, 'Studio class', 'external')
    await match(page).selectOption('lift')
    await yesterday(page)
    let lostResponse = false
    await page.route('**/rest/v1/rpc/mutate_hyrox_activity*', async route => {
      if (lostResponse || route.request().method() !== 'POST') return route.fallback()
      const response = await route.fetch()
      expect(response.ok()).toBe(true)
      lostResponse = true
      return route.fulfill({ response, status: 503, json: {} })
    })
    await save(page).tap()
    await expect(page.getByRole('alert')).toContainText(/retry/i)
    expect(await load()).toHaveLength(1)
    await page.getByRole('button', { name: 'Retry save' }).tap()
    await expect(page).toHaveURL(new RegExp(path + outside))
    await page.reload()
    await expect(page.getByText('Studio class', { exact: true })).toHaveCount(1)
    const rows = await load()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ component_id: 'lift', planned: { source: 'outside', date },
      actual: { title: 'Studio class', date: outside, modality: 'external', observations: {} } })
    expect(await load(peer.accessToken)).toEqual([])
    expect((await client.rpcAs('mutate_hyrox_activity', { p_request: {
      action: 'record', id: randomUUID(), userId: owner.user.id, mutationId: randomUUID(),
      actual: rows[0].actual, link: { trackId: rows[0].track_id, componentId: 'lift', source: 'outside', trackRevision: 1 },
    } }, owner.accessToken)).ok).toBe(false)
    await visit(path + date)
    await expect(liftCheck(page)).toBeChecked()
    await expect(runCheck(page)).not.toBeChecked()
    await start(page, 'Mixed practice', 'hybrid')
    await expect(match(page)).toHaveCount(0)
    await save(page).tap()
    await expect(page.getByText('Mixed practice', { exact: true })).toBeVisible()
    await expect(runCheck(page)).not.toBeChecked()
    await visit(path + rest)
    await start(page, 'Walk', 'other')
    await expect(match(page).locator('option[value="lift"]')).toHaveCount(0)
    await save(page).tap()
    await expect(page.getByText('Walk', { exact: true })).toBeVisible()
    await visit(path + outside)
    await start(page, 'Jog', 'run')
    await save(page).tap()
    await expect(page.getByText('Jog', { exact: true })).toBeVisible()
    await page.reload()
    await expect(page.getByText('Jog', { exact: true })).toHaveCount(1)
    const saved = await load()
    expect(saved).toHaveLength(4)
    expect(saved.filter(a => a.component_id)).toHaveLength(1)
    await start(page, 'Morning lift', 'strength')
    await page.getByLabel('Avg HR').fill('135')
    await save(page).tap()
    const edit = page.getByRole('button', { name: 'Edit details for Morning lift' })
    await edit.tap()
    await expect(page.getByLabel('Avg HR')).toHaveValue('135')
    await page.getByLabel('Avg HR').fill('141')
    await page.getByRole('button', { name: 'Save details' }).tap()
    await expect(edit).toBeFocused()
    await visit('/settings')
    await page.getByRole('button', { name: 'Sign out', exact: true }).tap()
    await expect(page).toHaveURL('/welcome')
    const session = await client.mintSession(owner.user.email)
    expect(session.userId).toBe(owner.user.id)
    await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify(value)),
      { ...owner, accessToken: session.accessToken, refreshToken: session.refreshToken })
    await visit(path + outside)
    await edit.tap()
    await expect(page.getByLabel('Avg HR')).toHaveValue('141')
    const reopened = await load(session.accessToken)
    expect(reopened).toHaveLength(5)
    expect(reopened.filter(a => a.component_id)).toHaveLength(1)
    const lift = reopened.find(a => a.actual.title === 'Morning lift')!
    expect(lift).toMatchObject({ revision: 2, planned: null, component_id: null, actual: { date: outside } })
    expect(lift.actual.observations).toEqual({ hr: 141 })
    expect(await load(peer.accessToken)).toEqual([])
    await checkA11y()
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
