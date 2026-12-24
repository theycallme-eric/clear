import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { hyroxActivityMutationSchema, hyroxActivitySchema } from '../src/state/schemas'
import { addDays } from '../src/ui/hyrox/flexible-plan-model'
import { test, expect } from './fixtures'
import { backend } from './support/backend'
import { both, dateKey, local, provision } from './support/hyrox-details'

const path = '/hyrox?tab=progress'
const dialog = (p: Page) => p.getByRole('dialog')
const add = (p: Page) => p.getByRole('button', { name: 'Add past activity', exact: true })
const action = (p: Page, name: string) => dialog(p).getByRole('button', { name, exact: true })
const choice = (p: Page) => dialog(p).getByLabel('Save as', { exact: true })
const hr = (p: Page) => dialog(p).getByLabel('Avg HR')

async function start(page: Page, today = false, lift = false) {
  await add(page).tap()
  if (lift) await action(page, 'Strength').tap()
  if (today) {
    await dialog(page).getByRole('button', { name: /^Performed on,/ }).tap()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
  }
  if (!lift) await dialog(page).getByLabel('Run type').selectOption('tempo')
  await hr(page).fill('156')
  await action(page, 'Save activity').press('Enter')
  await expect(dialog(page).getByRole('alert')).toBeFocused()
  await expect(choice(page)).toHaveValue('')
}

test('Logged candidates require an explicit identity, recheck revision and cancel safely', async ({
  page, visit, baseURL, checkA11y,
}) => {
  await page.setViewportSize({ width: 320, height: 490 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const data = await local(page, baseURL!, '2023-12-27')
  data.status = 200
  const first = data.heads[0]
  first.actual.observations = { hr: 123 }
  const second = { ...first, id: randomUUID(), planned: null, component_id: null, track_id: null,
    actual: { ...first.actual, observations: { hr: 140 } } }
  data.heads.push(second)
  await visit(path)
  const mobile = await page.context().newCDPSession(page)
  await mobile.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 16, bottom: 24 } })
  await page.addStyleTag({ content: ':root { font-size: 125% !important; }' })
  await start(page)
  await expect(dialog(page)).toContainText('123 bpm')
  await expect(dialog(page)).toContainText('140 bpm')
  await expect(dialog(page)).toContainText('Scheduled ' + dateKey)
  await page.setViewportSize({ width: 320, height: 360 })
  await choice(page).focus()
  await expect.poll(() => dialog(page).evaluate(el => {
    const bounds = el.getBoundingClientRect()
    const region = el.querySelector('.clr-scroll-region__scroller')!
    return bounds.top >= 16 && bounds.bottom <= window.innerHeight - 24 &&
      region.scrollWidth <= region.clientWidth + 1 && region.scrollTop > 0
  })).toBe(true)
  await checkA11y()
  await action(page, 'Cancel').tap()
  await expect(add(page)).toBeFocused()
  expect(data.requests).toHaveLength(0)
  await start(page)
  await choice(page).selectOption('edit:' + second.id)
  second.revision++
  second.actual.observations.hr = 141
  await action(page, 'Edit workout').tap()
  await expect(dialog(page).getByRole('alert')).toContainText('changed')
  await expect(choice(page)).toHaveValue('')
  await expect(dialog(page)).toContainText('141 bpm')
  await expect(hr(page)).toHaveValue('156')
  expect(data.requests).toHaveLength(0)
  await choice(page).selectOption('edit:' + second.id)
  await action(page, 'Edit workout').tap()
  await expect(hr(page)).toHaveValue('141')
  await dialog(page).getByLabel('Run type').selectOption('tempo')
  await hr(page).fill('158')
  await action(page, 'Save details').press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  expect(data.requests).toHaveLength(1)
  expect(data.requests[0]).toMatchObject({ id: second.id, revision: 2, action: 'correct' })
  expect(first.actual.observations.hr).toBe(123)
  expect(second.actual.observations.hr).toBe(158)
})

test('Scheduled run on a different day rechecks credit and allows a distinct entry', async ({
  page, visit, baseURL,
}) => {
  const { heads, requests, track } = await local(page, baseURL!, '2023-12-28')
  track.paused = false
  track.plan = both(dateKey, '2023-12-29')
  track.plan.days.splice(1, 0, { date: '2023-12-27', components: [] }, { date: '2023-12-28', components: [] })
  const [concurrent] = heads.splice(0)
  await page.route('**/rest/v1/rpc/mutate_hyrox_activity*', async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    const req = hyroxActivityMutationSchema.parse(route.request().postDataJSON().p_request)
    if (req.action !== 'record') throw Error('Expected record')
    requests.push(req)
    if (req.link) heads.push({ ...concurrent, id: req.id, actual: req.actual })
    else heads.push({ ...concurrent, id: req.id, actual: req.actual, planned: null, track_id: null, component_id: null })
    await route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { mutationId: req.mutationId, replayed: false } })
  })
  await visit(path)
  await start(page)
  await expect(dialog(page)).toContainText('Track session')
  await expect(dialog(page)).toContainText('32 min')
  await expect(dialog(page)).not.toContainText('Upper push')
  await choice(page).selectOption('link:run')
  track.revision++
  await action(page, 'Save activity').tap()
  await expect(dialog(page).getByRole('alert')).toContainText('changed')
  expect(requests).toHaveLength(0)
  await choice(page).selectOption('link:run')
  await action(page, 'Save activity').tap()
  await expect(dialog(page)).toHaveCount(0)
  expect(requests[0]).toMatchObject({ link: { componentId: 'run', source: 'planned', trackRevision: 2 },
    actual: { date: '2023-12-27', observations: { hr: 156, purpose: 'tempo' } } })
  await start(page)
  await expect(choice(page).locator('option[value="link:run"]')).toHaveCount(0)
  await choice(page).selectOption('independent')
  await action(page, 'Save activity').tap()
  await expect(dialog(page)).toHaveCount(0)
  expect(requests).toHaveLength(2)
  expect(requests[1]).not.toHaveProperty('link')
  expect(heads[1].id).not.toBe(heads[0].id)
  await page.reload()
  await page.getByRole('button', { name: 'Workout history' }).tap()
  await expect(page.getByText('Counts toward Track session · ' + dateKey)).toHaveCount(1)
  await expect(page.getByText('Performed 2023-12-27 · run')).toHaveCount(2)
})

test('Strength link refreshes a newly claimed session before writing', async ({ page, visit, baseURL }) => {
  const { track, heads, requests } = await local(page, baseURL!)
  track.paused = false
  await visit(path)
  await start(page, true, true)
  await expect(dialog(page)).toContainText('Upper push')
  await choice(page).selectOption('link:lift')
  const lift = track.plan.days[0].components.find(c => c.kind === 'workout' && c.sessionKind === 'strength')
  if (!lift || lift.kind !== 'workout' || lift.sessionKind !== 'strength') throw Error('Missing strength fixture')
  heads.push({ ...heads[0], id: randomUUID(), component_id: 'lift',
    planned: { source: 'outside', date: dateKey, component: { ...lift, instructions: [...lift.instructions] },
      contentId: lift.strengthId, contentRevision: track.plan.contentRevision, doseOverrides: lift.doseOverrides },
    actual: { date: dateKey, title: 'Gym', modality: 'strength', observations: { hr: 131 } } })
  await action(page, 'Save activity').tap()
  await expect(dialog(page).getByRole('alert')).toContainText('changed')
  await expect(choice(page)).toHaveValue('')
  await expect(choice(page).locator('option[value="link:lift"]')).toHaveCount(0)
  await expect(dialog(page)).toContainText('131 bpm')
  await choice(page).selectOption('edit:' + heads[1].id)
  await action(page, 'Edit workout').tap()
  await expect(hr(page)).toHaveValue('131')
  await action(page, 'Cancel').tap()
  await expect(add(page)).toBeFocused()
  expect(requests).toHaveLength(0)
})

test('Hosted strength credit survives lost reply, logged edit and fresh sign-in, isolated from peer', async ({
  page, visit,
}) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  try {
    const owner = await provision(client, ids, 'hx22')
    const peer = await provision(client, ids, 'hx22')
    const today = new Date().toISOString().slice(0, 10)
    expect((await client.insertAs('hyrox_tracks', { activation_date: today, time_zone: 'UTC',
      plan: both(today, addDays(today, 1)) }, owner.accessToken)).status).toBe(201)
    await visit('/welcome')
    await page.evaluate(s => localStorage.setItem('clear.auth.session', JSON.stringify(s)), owner)
    await visit(path)
    await start(page, true, true)
    await expect(dialog(page)).toContainText('Upper push')
    await choice(page).selectOption('link:lift')
    let lost = false
    await page.route('**/rest/v1/rpc/mutate_hyrox_activity*', async route => {
      if (lost || route.request().method() !== 'POST') return route.fallback()
      const response = await route.fetch()
      expect(response.ok()).toBe(true)
      lost = true
      await route.fulfill({ response, status: 503, json: {} })
    })
    await action(page, 'Save activity').tap()
    await expect(dialog(page).getByRole('alert')).toContainText('Retry')
    await expect(choice(page)).toBeDisabled()
    await action(page, 'Retry save').tap()
    await expect(dialog(page)).toHaveCount(0)
    const filter = { user_id: 'eq.' + owner.user.id }
    const read = async () => hyroxActivitySchema.array().parse((await client.selectAs('hyrox_activities', filter, owner.accessToken)).body)
    const [one] = await read()
    expect(one).toMatchObject({ component_id: 'lift', planned: { date: today, source: 'outside' },
      actual: { date: today, observations: { hr: 156 } }, revision: 1 })
    await start(page, true, true)
    await choice(page).selectOption('edit:' + one.id)
    await action(page, 'Edit workout').tap()
    await expect(action(page, 'Save details')).toBeVisible()
    await hr(page).fill('142')
    await action(page, 'Save details').tap()
    await expect(dialog(page)).toHaveCount(0)
    expect(await read()).toMatchObject([{ id: one.id, revision: 2, component_id: 'lift', actual: { observations: { hr: 142 } } }])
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
    await page.getByRole('button', { name: 'Workout history' }).tap()
    await expect(page.getByText('Counts toward Upper push · ' + today)).toHaveCount(1)
    await expect(page.getByText('142 bpm', { exact: true })).toBeVisible()
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
