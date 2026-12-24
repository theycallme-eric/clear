import { randomUUID } from 'node:crypto'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import type { HyroxActivity } from '../src/state/schemas'
import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'
import { backend } from './support/backend'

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
    const email = 'clear-e2e-' + namespaceId() + '-hx18-' + randomUUID().slice(0, 10) + '@example.com'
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
    await seed(peer)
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
    await login(peer)
    await visit(path + '?activity=' + id)
    await expect(page.getByText('Workout unavailable')).toBeVisible()
    await expect(page.locator('[data-content-revision]')).toHaveCount(0)
    await expect(page.getByText('Private lift')).toHaveCount(0)
    expect((await read(owner.accessToken)).body).toEqual(before.body)
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
