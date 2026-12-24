import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import { syntheticApp } from './effects/crt-live/harness'
import { test, expect } from './fixtures'
import { twoPhones } from './hyrox-activation/second-phone'
import { backend } from './support/backend'

const start = '2024-03-01'
const zone = 'Pacific/Kiritimati'
const revision = 'draft-2026-12-21-bench'
function schedule(today: string) {
  const date = (offset: number) => new Date(Date.parse(today) + offset * 86400000).toISOString().slice(0, 10)
  return {
    version: 1, contentRevision: revision, preparedForStartDate: date(-1), lateEntryDates: [today],
    raceDate: date(4), goal: 'Finish <strong>together</strong>', anchors: [{ componentId: 'pair', date: today }],
    days: [
      { date: date(-1), components: [{ kind: 'run', id: 'earlier', title: 'Before start', purpose: 'easy', targetKm: 3 }] },
      { date: today, shared: true, components: [{
        id: 'pair', kind: 'workout', sessionKind: 'hybrid', hybridId: 'practice', title: 'Partner transitions',
        roundsOrSegments: 3, embeddedRunning: true, instructions: ['Follow marked course.'],
      }] },
      { date: date(1), components: [
        { id: 'easy', kind: 'run', purpose: 'easy', targetMinutes: 20, optional: true },
        { id: 'lift', kind: 'workout', sessionKind: 'strength', strengthId: 'HXS-UPPER-A-30',
          focus: 'upper', variant: 'A', chosenMinutes: 30 },
      ] },
      { date: date(2), components: [{ id: 'practice', kind: 'workout', sessionKind: 'hybrid', hybridId: 'simulation',
        roundsOrSegments: 6, modifier: 'Stop at 30 min', embeddedRunning: false }] },
      { date: date(3), components: [] },
      { date: date(4), components: [{ id: 'event', kind: 'workout', sessionKind: 'race' }] },
    ],
  }
}

const plan = schedule(start)
const row = {
  id: '00000000-0000-4000-8000-000000000065', user_id: '00000000-0000-4000-8000-000000000061',
  revision: 1, paused: false, activation_date: start, time_zone: zone, plan,
}
const choose = (page: Page) => page.getByRole('button', { name: 'Choose plan file' })
const confirmStart = (page: Page) => page.getByRole('checkbox', { name: /confirm/i })
const activate = (page: Page) => page.getByRole('button', { name: 'Activate plan' })
async function pick(page: Page, value: unknown = plan) {
  const picker = page.waitForEvent('filechooser')
  await choose(page).tap()
  await (await picker).setFiles({
    name: 'raw-marker.json', mimeType: 'application/json',
    buffer: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value, null, 2)),
  })
}

async function local(page: Page, baseURL: string, skin: 'clear' | 'mono' = 'clear') {
  await page.clock.setFixedTime(new Date('2024-02-29T12:00:00Z'))
  const app = await syntheticApp(page, new URL(baseURL).origin, { skin, effects: 'off' })
  const store = { writes: [] as unknown[], rows: [] as typeof row[], status: 201, wait: Promise.resolve() }
  await page.route('**/rest/v1/hyrox_tracks*', async route => {
    const method = route.request().method()
    if (method === 'OPTIONS') return route.fallback()
    const headers = { 'access-control-allow-origin': '*' }
    if (method === 'GET') return route.fulfill({ json: store.rows, headers })
    expect(method).toBe('POST')
    const body = route.request().postDataJSON()
    store.writes.push(body)
    await store.wait
    if (store.status !== 201) return route.fulfill({ status: store.status, json: { message: 'Private error' }, headers })
    store.rows = [{ ...row, ...body[0] }]
    await route.fulfill({ status: 201, json: store.rows, headers })
  })
  return { store, app }
}

test('@hx-activation rejects bad files and replaces cancelled review without a write', async ({
  page, visit, baseURL, checkA11y,
}) => {
  const { store, app } = await local(page, baseURL!, 'mono')
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await visit('/hyrox/setup')
  await page.getByLabel('Track time zone').selectOption(zone)
  const editedRun = (change: object) => ({
    ...plan,
    days: [{ ...plan.days[0], components: [{ ...plan.days[0].components[0], ...change }] }, ...plan.days.slice(1)],
  })
  for (const [file, reason] of [
    ['{"private-invalid":', /JSON/],
    [[], /one JSON object/i],
    [{ ...plan, version: 2 }, /^Use version 1/i],
    [{ ...plan, raceDate: '2024-02-31' }, /race date.*YYYY-MM-DD/i],
    [{ ...plan, goal: ' ' }, /omit.*goal.*nonblank/i],
    [{ ...plan, timeZone: 'private-invalid' }, /remove unsupported fields/i],
    [editedRun({ originalScheduledDate: '2024-02-31' }), /day 1.*session 1.*original scheduled date.*YYYY-MM-DD/i],
    [editedRun({ title: ' ' }), /session 1.*title.*nonblank/i],
    [editedRun({ optional: 'private-invalid' }), /optional.*true or false/i],
    [editedRun({ instructions: ['Easy', 77777] }), /instruction 2.*nonblank/i],
    [{ ...plan, days: [] }, /days.*at least one/i],
    [{ ...plan, days: [{ date: start }] }, /day 1.*components.*rest/i],
    [{ ...plan, days: plan.days.slice(1) }, /every day/i],
    [{ ...plan, lateEntryDates: [] }, /start/i],
    [{ ...plan, anchors: [] }, /anchor/i],
    [{ ...plan, contentRevision: 'unknown' }, /revision/i],
  ] as const) {
    await pick(page, file)
    await expect(page.getByRole('alert')).toContainText(reason)
    await expect(page.getByRole('alert')).not.toContainText(/private-invalid|timeZone|2024-02-31|77777/)
    await expect(activate(page)).toHaveCount(0)
    expect(store.writes).toEqual([])
  }
  await pick(page)
  const main = page.getByRole('main')
  for (const text of [plan.goal, 'Version 1', revision, '2024-03-05', '2024-02-29', '2024-03-01', zone,
    'Partner transitions', 'Shared', '3 rounds', '20 min', 'Optional', 'Upper', '6 segments',
    'Stop at 30 min', 'Rest', 'No conflicts']) {
    await expect(main).toContainText(text)
  }
  await expect(main).not.toContainText('Before start')
  await expect(activate(page)).toBeDisabled()
  await checkA11y()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('button', { name: 'Cancel', exact: true }).tap()
  await expect(choose(page)).toBeVisible()
  await expect(main).not.toContainText(plan.goal)
  await pick(page, { ...plan, goal: undefined })
  await expect(activate(page)).toBeDisabled()
  await expect(main).not.toContainText(plan.goal)
  await page.getByRole('button', { name: 'Back to HYROX' }).tap()
  await expect(page.getByRole('button', { name: 'Set up HYROX' })).toBeVisible()
  expect(store.writes).toEqual([])
  expect(app.requested).not.toContain('/__local-prepared-plan')
  app.assertReadOnly()
})

async function saved(page: Page, today: string) {
  await expect(page.getByRole('tabpanel', { name: 'Plan' })).toHaveAttribute('data-date', today)
  const main = page.getByRole('main')
  await expect(main).toContainText(plan.goal)
  await expect(main).toContainText('4 days to race')
  await expect(main).toContainText('0 of 4 required sessions')
  await page.getByRole('tab', { name: 'Progress' }).tap()
  await expect(main).toContainText('Started · ' + today)
  await expect(main).toContainText('5 sessions')
  await page.getByRole('tab', { name: 'Plan' }).tap()
  await expect(main).not.toContainText('Before start')
}

test('@hx-activation keeps the draft on failure, saves once and reopens on local Plan', async ({
  page, baseURL, visit, checkA11y,
}) => {
  const { store, app } = await local(page, baseURL!)
  const leaks: string[] = []
  page.on('request', req => {
    const body = req.postData() ?? ''
    if (body.includes('raw-marker') || body.includes(JSON.stringify(plan, null, 2)) ||
        (!req.url().includes('/rest/v1/hyrox_tracks') && (body.includes('Partner transitions') ||
          decodeURIComponent(req.url()).includes('Partner transitions')))) leaks.push(req.method())
  })
  await visit('/hyrox?tab=progress&date=2024-02-29&view=week')
  await page.getByRole('button', { name: 'Set up HYROX' }).tap()
  await page.getByLabel('Track time zone').selectOption(zone)
  await pick(page)
  await confirmStart(page).focus()
  await page.keyboard.press('Space')
  expect(store.writes).toEqual([])
  store.status = 503
  await activate(page).tap()
  await expect(page.getByRole('alert')).toContainText(/try again/i)
  await expect(page.getByRole('main')).toContainText(plan.goal)
  await expect(page.getByRole('main')).not.toContainText('Private error')
  await expect(confirmStart(page)).toBeChecked()
  expect(store.rows).toHaveLength(0)
  store.status = 201
  let release!: () => void
  store.wait = new Promise<void>(resolve => { release = resolve })
  await activate(page).tap()
  await expect(activate(page)).toBeDisabled()
  await expect.poll(() => store.writes.length).toBe(2)
  release()
  await expect(page).toHaveURL(url => url.pathname === '/hyrox')
  await saved(page, start)
  await page.reload()
  await saved(page, start)
  await checkA11y()
  await visit('/hyrox/setup')
  await expect(choose(page)).toHaveCount(0)
  await expect(page.getByRole('main')).toContainText(/cannot replace/i)
  const payload = [{ time_zone: zone, activation_date: start, plan }]
  expect(store.writes).toEqual([payload, payload])
  expect(leaks).toEqual([])
  app.assertReadOnly()
})

test('@hx-activation rechecks the start and protects an account changed during review', async ({
  page, baseURL, visit,
}) => {
  const { store } = await local(page, baseURL!)
  await visit('/hyrox/setup')
  await page.getByLabel('Track time zone').selectOption(zone)
  await pick(page)
  await confirmStart(page).check()
  await page.clock.setFixedTime(new Date('2024-02-29T09:59:00Z'))
  await activate(page).tap()
  await expect(page.getByRole('alert')).toContainText(/date|start/i)
  expect(store.writes).toHaveLength(0)
  await page.clock.setFixedTime(new Date('2024-02-29T12:00:00Z'))
  await page.reload()
  await page.getByLabel('Track time zone').selectOption(zone)
  await pick(page)
  await confirmStart(page).check()
  store.rows = [{ ...row, paused: true, plan: { ...plan, goal: 'Already saved' } }]
  await activate(page).tap()
  await expect(page.getByRole('alert')).toContainText(/already|conflict/i)
  expect(store.writes).toHaveLength(0)
  await page.getByRole('button', { name: 'Open saved plan' }).tap()
  await expect(page.getByRole('main')).toContainText('Already saved')
  expect(store.rows[0].paused).toBe(true)
})
test('@hx-activation detects another device before showing the confirmation', async ({ page, baseURL, visit }) => {
  const { store } = await local(page, baseURL!)
  await visit('/hyrox/setup')
  await page.getByLabel('Track time zone').selectOption(zone)
  store.rows = [row]
  await pick(page)
  await expect(page.getByRole('alert')).toContainText(/already/i)
  await expect(activate(page)).toHaveCount(0)
  expect(store.writes).toEqual([])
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

signedOut('@hx-activation signed-out Setup never opens the picker', async ({ page, visit }) => {
  await visit('/hyrox/setup')
  await expect(choose(page)).toHaveCount(0)
})

twoPhones('@hx-activation hosted owner activation reopens on a second phone and stays private', async ({
  page, visit, checkA11y, visitSecondPhone,
}) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(90000)
  const client = backend.client()
  const ids: string[] = []
  async function provision() {
    const email = 'clear-e2e-' + namespaceId() + '-hx9-' + randomUUID().slice(0, 10) + '@example.com'
    const { id } = await client.ensureConfirmedUser(email)
    ids.push(id)
    const session = await client.mintSession(email)
    expect(session.userId).toBe(id)
    const result = await client.rpcAs('complete_onboarding', {
      p_location_name: 'Activation gym', p_location_tier: 'home', p_equipment: ['bodyweight', 'dumbbells'],
      p_experience_level: 'some', p_goal_preset: 'balanced', p_sections: ['warmup', 'primary_lift', 'cooldown'],
      p_avoid_patterns: [], p_note: null,
    }, session.accessToken)
    expect(result.ok).toBe(true)
    return { id, email, session }
  }
  function sessionState(user: Awaited<ReturnType<typeof provision>>, session = user.session) {
    expect(session.userId).toBe(user.id)
    return JSON.stringify({
      accessToken: session.accessToken, refreshToken: session.refreshToken,
      expiresAt: Date.now() + 1800000, user: { id: user.id, email: user.email },
    })
  }
  async function signIn(user: Awaited<ReturnType<typeof provision>>) {
    await page.evaluate(value => localStorage.setItem('clear.auth.session', value), sessionState(user))
    await visit('/hyrox')
  }
  try {
    const owner = await provision()
    const other = await provision()
    await visit('/welcome')
    await signIn(owner)
    await page.getByRole('button', { name: 'Set up HYROX' }).tap()
    await page.getByLabel('Track time zone').selectOption('UTC')
    const today = new Date().toISOString().slice(0, 10)
    const authored = schedule(today)
    await pick(page, authored)
    await expect(activate(page)).toBeDisabled()
    const filter = { user_id: 'eq.' + owner.id }
    const before = await client.selectAs('hyrox_tracks', filter, owner.session.accessToken)
    expect(before.status).toBe(200)
    expect(before.body).toEqual([])
    await confirmStart(page).check()
    await activate(page).tap()
    await saved(page, today)
    await page.reload()
    await saved(page, today)
    await checkA11y()

    const denied = await client.selectAs('hyrox_tracks', filter, other.session.accessToken)
    expect(denied.status).toBe(200)
    expect(denied.body).toEqual([])
    await signIn(other)
    await expect(page.getByRole('button', { name: 'Set up HYROX' })).toBeVisible()
    await expect(page.getByRole('main')).not.toContainText(authored.goal)

    // An independently authenticated client reads the exact persisted row.
    // Boot a new app document with only that session after the other user.
    const second = await client.mintSession(owner.email)
    const persisted = await client.selectAs('hyrox_tracks', filter, second.accessToken)
    expect(persisted.status).toBe(200)
    expect(persisted.body).toEqual([expect.objectContaining({
      activation_date: today, time_zone: 'UTC', revision: 1, paused: false, plan: authored,
    })])
    await visitSecondPhone(sessionState(owner, second), phone => saved(phone, today))
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
