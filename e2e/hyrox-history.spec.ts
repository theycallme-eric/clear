import { randomUUID } from 'node:crypto'
import { makeSessionRow } from '../src/test/factories'
import { local, logRun } from './support/hyrox-details'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import type { HyroxActivity } from '../src/state/schemas'
import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'
import { backend } from './support/backend'

// Hosted activation and performed dates are created in UTC.
test.use({ timezoneId: 'UTC' })

const current = 'draft-2026-12-21-bench'
const previous = 'draft-2026-12-21-catalog'
const date = '2023-12-26'
const lift = {
  kind: 'workout', sessionKind: 'strength', id: 'lift', title: 'Upper push',
  strengthId: 'HXS-UPPER-A-60', chosenMinutes: 60, focus: 'upper', variant: 'A',
  doseOverrides: { mainSetsCap: 1, omitOptionalPractice: true },
} as const
const path = '/hyrox/workout/' + lift.strengthId
const progress = '/hyrox?tab=progress&view=week&date=' + date
function plan(start: string, raceDate: string) {
  return { version: 1, contentRevision: current, preparedForStartDate: start, raceDate,
    days: [{ date: start, components: [lift] },
      { date: raceDate, components: [{ id: 'race', kind: 'workout', sessionKind: 'race' }] }] }
}

test('@hx-history short phone opens exact archived dose, preserves context and rejects invalid pairs', async ({
  page, visit, baseURL, checkA11y,
}) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'))
  await syntheticApp(page, new URL(baseURL!).origin, { skin: 'mono', effects: 'off' })
  const track = { id: randomUUID(), user_id: '00000000-0000-4000-8000-000000000061',
    revision: 1, paused: true, activation_date: date, time_zone: 'UTC', plan: plan(date, '2023-12-27') }
  const rows: HyroxActivity[] = []
  const writes: string[] = []
  page.on('request', req => {
    if (/generate|mutate_hyrox_activity/.test(req.url())) writes.push(req.method())
  })
  await page.route(/\/rest\/v1\/hyrox_(tracks|activities)/, route => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    if (route.request().method() !== 'GET') writes.push(route.request().method())
    return route.fulfill({ headers: { 'access-control-allow-origin': '*' },
      json: route.request().url().includes('hyrox_tracks') ? [track] : rows })
  })
  const history = page.getByRole('button', { name: 'Workout history' })
  const list = page.getByRole('region', { name: 'Workout history' })
  await visit(progress)
  await history.press('Enter')
  await expect(list).toContainText('Complete a session')
  const id = randomUUID()
  rows.push({ id, user_id: track.user_id, track_id: track.id, component_id: lift.id, revision: 1,
    voided: false, actual: { title: 'Yesterday’s lift', modality: 'strength', date: '2023-12-25',
      observations: { note: 'Steady', loads: [{ exercise: 'Press', load: 25, unit: 'kg' }] } },
    planned: { date, source: 'planned', component: lift, contentId: lift.strengthId,
      contentRevision: previous, doseOverrides: lift.doseOverrides } },
  { id: randomUUID(), user_id: track.user_id, track_id: null, component_id: null, revision: 2,
    voided: true, planned: null, actual: { title: 'Park', modality: 'run', date: '2023-12-24',
      observations: { elapsedSeconds: 1500, distance: 5, distanceUnit: 'km', hr: 145, purpose: 'Easy' } } })
  await page.reload()
  await expect(history).toHaveAttribute('aria-expanded', 'true')
  for (const value of ['Undone', '5 km', '145 bpm', 'Easy', '2023-12-25', 'strength', 'Steady',
    'Press · 25 kg', 'Upper push · ' + date]) await expect(list).toContainText(value)
  await list.getByRole('button', { name: 'View logged workout' }).tap()
  await expect(page).toHaveURL(new RegExp(path + '.*activity=' + id))
  await page.reload()
  const recipe = page.locator('[data-content-revision]')
  await expect(recipe).toHaveAttribute('data-content-revision', previous)
  await expect(recipe).toContainText('Barbell floor press')
  await expect(recipe.locator('.hx-dose').first()).toHaveText('1 × 5')
  await expect(recipe.locator('.hx-practice')).toHaveCount(0)
  await checkA11y()
  await page.getByRole('button', { name: 'Back to Progress' }).tap()
  await expect(history).toHaveAttribute('aria-expanded', 'true')
  await expect(page).toHaveURL(new RegExp('view=week&date=' + date))
  await list.getByRole('button', { name: 'Open day ' + date }).tap()
  await expect(page).toHaveURL(new RegExp('/hyrox/day/' + date))
  await expect(page.getByText(/Track paused/).first()).toBeVisible()
  track.paused = false
  track.activation_date = '2023-12-24'
  track.plan = plan(track.activation_date, '2023-12-25')
  rows[0].planned!.date = track.activation_date
  await visit(progress)
  await history.tap()
  await expect(list).toContainText('Steady')
  await checkA11y()
  await visit(path + '?from=' + track.activation_date)
  await expect(recipe).toHaveAttribute('data-content-revision', current + '-5x5')
  await expect(recipe.locator('.hx-dose').first()).toHaveText('5 × 5')
  await page.getByRole('button', { name: 'Back to Day' }).tap()
  await expect(page.getByText(/Preparation ended/).first()).toBeVisible()
  for (const url of [path + '?activity=', path + '?activity=' + id + '&activity=' + id,
    path.replace('60', '30') + '?activity=' + id, path + '?activity=' + id + '&revision=' + current]) {
    await visit(url)
    await expect(page.getByText('Workout unavailable')).toBeVisible()
    await expect(recipe).toHaveCount(0)
  }
  for (const changes of [{ contentRevision: 'missing' }, { contentRevision: current, source: 'outside' as const }]) {
    Object.assign(rows[0].planned!, changes)
    await visit(path + '?activity=' + id + '&back=progress')
    await expect(page.getByText('Workout unavailable')).toBeVisible()
    await expect(recipe).toHaveCount(0)
    await page.getByRole('button', { name: 'Back to Progress' }).tap()
    await expect(history).toBeVisible()
  }
  expect(writes).toEqual([])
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

signedOut('@hx-history signed out cannot read a linked workout', async ({ page, visit }) => {
  let requests = 0
  await page.route(/\/rest\/v1\/(hyrox_|rpc\/mutate_hyrox_activity)/, route => {
    requests++
    return route.abort()
  })
  await visit('/history')
  await expect(page).toHaveURL(/\/welcome/)
  await expect(page.getByRole('list', { name: 'Workout history' })).toHaveCount(0)
  await visit(path + '?activity=' + randomUUID())
  expect(requests).toBe(0)
})

test('@hx-history authenticated owner can read saved dose while peer cannot', async ({
  page, visit, checkA11y,
}) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  async function provision() {
    const email = 'clear-e2e-' + namespaceId() + '-hx35-' + randomUUID().slice(0, 10) + '@example.com'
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
    const start = new Date(now).toISOString().slice(0, 10)
    const race = new Date(now + 86400000).toISOString().slice(0, 10)
    async function seed(account: typeof owner) {
      const created = await client.insertAs('hyrox_tracks', {
        activation_date: start, time_zone: 'UTC', plan: plan(start, race),
      }, account.accessToken)
      expect(created.status).toBe(201)
      const [{ id: trackId }] = created.body as { id: string }[]
      const id = randomUUID()
      const result = await client.rpcAs('mutate_hyrox_activity', { p_request: {
        action: 'record', mutationId: randomUUID(), userId: account.user.id, id,
        actual: { title: 'Private lift', modality: 'strength', date: start, observations: {} },
        link: { trackId, trackRevision: 1, componentId: lift.id, source: 'planned' },
      } }, account.accessToken)
      expect(result.ok).toBe(true)
      return id
    }
    const id = await seed(owner)

    const read = (token: string) => client.selectAs('hyrox_activities', { id: 'eq.' + id }, token)
    const before = await read(owner.accessToken)
    expect(before.body).toMatchObject([{ id, planned: { contentRevision: current, doseOverrides: lift.doseOverrides } }])
    expect(await read(peer.accessToken)).toMatchObject({ status: 200, body: [] })
    await visit('/welcome')
    const login = (account: typeof owner) => page.evaluate(value =>
      localStorage.setItem('clear.auth.session', JSON.stringify(value)), account)
    await login(owner)
    await visit('/hyrox?tab=progress')
    await page.getByRole('button', { name: 'Workout history' }).tap()
    await page.getByRole('button', { name: 'View logged workout' }).tap()
    await expect(page.locator('.hx-dose').first()).toHaveText('1 × 5')
    await expect(page.getByText(/Barbell bench press/)).toBeVisible()
    await checkA11y()
    expect((await read(owner.accessToken)).body).toEqual(before.body)
    const list = page.getByRole('list', { name: 'Workout history' })
    const history = async (visible: boolean) => {
      await visit('/history')
      if (visible) {
        await expect(list.getByRole('button', { name: /Private lift/ })).toHaveCount(1)
        await expect(page.getByText('1-day streak')).toBeVisible()
      } else {
        await expect(page.getByText('No workouts yet')).toBeVisible()
        await expect(list).toHaveCount(0)
      }
    }
    await history(true)
    const change = async (action: 'void' | 'restore', revision: number, mutationId = randomUUID(), replayed = false) => {
      const result = await client.rpcAs('mutate_hyrox_activity', { p_request: {
        action, id, mutationId, revision, userId: owner.user.id,
      } }, owner.accessToken)
      expect(result.body).toMatchObject({ replayed })
    }
    const undo = randomUUID()
    await change('void', 1, undo)
    await history(false)
    await change('restore', 2)
    await change('void', 1, undo, true)
    await history(true)
    const restored = await read(owner.accessToken)
    expect(restored.body).toMatchObject([{ id, revision: 3, voided: false }])
    await login(peer)
    await history(false)
    await seed(peer)
    await visit(path + '?activity=' + id)
    await expect(page.getByText('Workout unavailable')).toBeVisible()
    await expect(page.locator('[data-content-revision]')).toHaveCount(0)
    await expect(page.getByText('Private lift')).toHaveCount(0)
    expect((await read(owner.accessToken)).body).toEqual(restored.body)
    expect(restored.body).toEqual((before.body as object[]).map(row => ({ ...row, revision: 3 })))
    const fresh = await client.mintSession(owner.user.email)
    await login({ ...owner, accessToken: fresh.accessToken, refreshToken: fresh.refreshToken })
    await history(true)
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})

test('AC-067 AC-068 Merge Both, filter, open Day and edit an earlier run by identity', async ({
  page, visit, baseURL, checkA11y,
}) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const data = await local(page, baseURL!)
  data.status = 200
  const row = data.heads[0]
  const past: HyroxActivity = { ...row, id: randomUUID(), track_id: null, component_id: null, planned: null,
    actual: { title: 'Park run', date: '2023-12-24', modality: 'run', observations: { purpose: 'easy', hr: 140 } } }
  data.heads.push({ ...row, id: randomUUID(), component_id: lift.id, planned: {
    date, source: 'planned', component: lift, contentId: lift.strengthId, contentRevision: current,
  }, actual: { title: lift.title, modality: 'strength', date, observations: {} } },
  past, { ...past, id: randomUUID(), voided: true }, { ...past, id: randomUUID(),
    actual: { ...past.actual, date: '2023-12-27' } }, { ...past, id: randomUUID(),
    actual: { ...past.actual, modality: 'other', observations: { note: 'Passive' } } })
  const clear = makeSessionRow({ title: 'Gym', user_id: row.user_id, date: '2023-12-25',
    completed_at: '2023-12-25T11:00:00Z' })
  await page.route(/\/rest\/v1\/workout_sessions/, route => route.request().method() !== 'GET' ? route.fallback() :
    route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: [clear] }))
  await visit(progress)
  const enter = page.getByRole('button', { name: 'View CLEAR history' })
  await enter.press('Enter')
  await page.addStyleTag({ content: 'html{font-size:125%!important} main.clr-screen{--shell-inset-bottom:2rem}' })
  const list = page.getByRole('list', { name: 'Workout history' })
  const sources = page.getByRole('group', { name: 'Workout source' })
  await expect(list.getByRole('listitem')).toHaveCount(4)
  await expect(list.getByRole('listitem')).toHaveText([/Upper push/, /Track session/, /Gym/, /Park run/])
  await expect(page.getByText('3-day streak')).toBeVisible()
  await sources.getByRole('button', { name: 'CLEAR' }).tap()
  await expect(list.getByRole('link', { name: 'Gym' })).toHaveAttribute('href', '/history/' + clear.id)
  await expect(list).not.toContainText('Park run')
  await expect(list).toContainText('CLEAR')
  const hyrox = sources.getByRole('button', { name: 'HYROX' })
  await hyrox.press('Enter')
  await expect(hyrox).toBeFocused()
  await expect(hyrox).toHaveAttribute('aria-pressed', 'true')
  await expect(list.getByText('HYROX', { exact: true })).toHaveCount(3)
  await expect(list).not.toContainText('Gym')
  // Shared inset list dividers extend through the padding to the card edge.
  expect(await list.evaluate(el => {
    const card = el.closest('.clr-card')!
    const bounds = card.getBoundingClientRect()
    return card.scrollWidth <= card.clientWidth && bounds.left >= 0 && bounds.right <= innerWidth &&
      [...el.querySelectorAll('button')].every(button => {
        const box = button.getBoundingClientRect()
        return box.left >= bounds.left && box.right <= bounds.right && button.scrollWidth <= button.clientWidth
      })
  })).toBe(true)
  await checkA11y()
  await list.getByRole('button', { name: /Track session/ }).tap()
  await expect(page).toHaveURL(/\/hyrox\/day\/2023-12-26/)
  await expect(logRun(page)).toBeVisible()
  await page.getByRole('button', { name: 'Back to History' }).tap()
  await list.getByRole('button', { name: /Park run/ }).tap()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /Performed on/ }).tap()
  await dialog.getByRole('button', { name: 'Tue, Dec 26, 2023', exact: true }).press('Enter')
  await dialog.getByRole('button', { name: 'Save details' }).tap()
  await expect(dialog).toHaveCount(0)
  expect(data.requests).toMatchObject([{ action: 'correct', id: past.id, actual: { date } }])
  await sources.getByRole('button', { name: 'All' }).tap()
  await expect(list.getByRole('listitem')).toHaveText([/Park run/, /Upper push/, /Track session/, /Gym/])
  await expect(page.getByText('2-day streak')).toBeVisible()
  await page.getByRole('button', { name: 'Back to HYROX' }).tap()
  await expect(enter).toBeVisible()
})

test('AC-068 Later page failure publishes no partial data and retry retains unique records', async ({
  page, visit, baseURL,
}) => {
  const data = await local(page, baseURL!)
  const row = data.heads[0]
  const rows = Array.from({ length: 251 }, (_, i) => ({
    ...row, id: randomUUID(), planned: null, track_id: null, component_id: null,
    actual: { ...row.actual, title: 'Run ' + i },
  }))
  let fail = true
  await page.route(/\/rest\/v1\/hyrox_activities/, route => {
    if (route.request().method() !== 'GET') return route.fallback()
    const offset = Number(new URL(route.request().url()).searchParams.get('offset'))
    const broken = fail && offset > 0
    return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, status: broken ? 503 : 200,
      json: broken ? {} : rows.slice(offset, offset + 250) })
  })
  await visit('/history')
  const list = page.getByRole('list', { name: 'Workout history' })
  await expect(page.getByText('History didn’t load')).toBeVisible()
  await expect(list).toHaveCount(0)
  fail = false
  await page.getByRole('button', { name: 'Retry', exact: true }).press('Enter')
  await expect(list.getByRole('button')).toHaveCount(20)
  await expect(list.getByRole('button').first()).toContainText('Run 250')
  await page.getByRole('button', { name: 'Load older workouts' }).tap()
  await expect(list.getByRole('button')).toHaveCount(40)
  await expect(list.getByRole('button').last()).toContainText('Run 211')
  await expect(page.getByText('1-day streak')).toBeVisible()
})
