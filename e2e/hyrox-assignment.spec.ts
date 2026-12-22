import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import type { HyroxActivityMutation, HyroxTrack } from '../src/state/schemas'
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
  kind: 'workout', sessionKind: 'strength', id: 'lift', title: 'Upper push',
  strengthId: 'HXS-UPPER-A-60', chosenMinutes: 60, focus: 'upper', variant: 'A',
  doseOverrides: { mainSetsCap: 1, omitOptionalPractice: true },
} as const
const practice = {
  kind: 'workout', sessionKind: 'hybrid', id: 'pairs', hybridId: 'practice', embeddedRunning: true,
  roundsOrSegments: 4, instructions: ['Swap after each station.', 'Jog together.'],
  modifier: 'For 30 minutes use at most 2 rounds. For 45 use at most 3. For 60 at most 5.',
} as const
const race = { kind: 'workout', sessionKind: 'race', id: 'race' } as const
const day = '/hyrox/day/2023-12-'
const button = (page: Page, minutes: number) => page.getByRole('button', { name: new RegExp(minutes + ' minutes$') })
const workout = (page: Page) => page.locator('.hx-workout-overview')

async function fixture(page: Page, baseURL: string, skin: 'clear' | 'mono' = 'clear') {
  await page.clock.setFixedTime(new Date('2023-12-26T11:00:00Z'))
  await syntheticApp(page, new URL(baseURL).origin, { skin, effects: 'off' })
  const track: HyroxTrack = {
    id: randomUUID(), user_id: '00000000-0000-4000-8000-000000000061',
    revision: 1, paused: false, activation_date: '2023-12-26', time_zone: 'UTC',
    plan: {
      version: 1, contentRevision: revision, preparedForStartDate: '2023-12-26', raceDate: '2023-12-30',
      days: [
        { date: '2023-12-26', components: [run, strength] },
        { date: '2023-12-27', components: [
          { kind: 'run', id: 'easy', purpose: 'easy', targetMinutes: 15, effort: 'Conversational' },
        ] },
        { date: '2023-12-28', components: [{ ...practice, instructions: [...practice.instructions] }] },
        { date: '2023-12-29', components: [{
          ...practice, instructions: ['Race order.'], hybridId: 'simulation', id: 'sim',
          roundsOrSegments: 8, modifier: 'For 45 minutes use at most 5 segments.',
        }] },
        { date: '2023-12-30', components: [{ ...race, instructions: ['Meet by the start.'] }] },
      ],
    },
  }
  const data = { track, activities: [] as unknown[], edits: [] as HyroxActivityMutation[], fail: 0 }
  const headers = { 'access-control-allow-origin': '*' }
  await page.route(/\/rest\/v1\/(hyrox_(tracks|activities)|rpc\/mutate_hyrox_activity)/, route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fallback()
    if (request.method() === 'GET') {
      return route.fulfill({ headers, json: request.url().includes('hyrox_tracks') ? [track] : data.activities })
    }
    expect(request.url()).toContain('/rpc/mutate_hyrox_activity')
    const edit: HyroxActivityMutation = request.postDataJSON().p_request
    expect(edit).toMatchObject({
      action: 'edit', userId: track.user_id, trackId: track.id, trackRevision: track.revision, voids: [],
    })
    if (edit.action !== 'edit') throw Error('Expected duration edit')
    data.edits.push(edit)
    if (data.fail) return route.fulfill({ headers, status: data.fail, json: {} })
    track.plan = edit.plan
    track.revision++
    return route.fulfill({ headers, json: { mutationId: edit.mutationId, replayed: false } })
  })
  return data
}

test('@hx-assignment Both opens inline, keeps the saved dose through retry and reload', async ({
  page, visit, baseURL, checkA11y,
}) => {
  const data = await fixture(page, baseURL!)
  await visit(day + '26')
  for (const text of ['32 min', '5 km', 'Steady effort', ...Object.values(run.display), 'Upper body · A']) {
    await expect(page.getByText(text, { exact: true })).toBeVisible()
  }
  const rows = workout(page).locator('.hx-movement')
  await expect(rows.first()).toContainText('AnchorBarbell bench press')
  await expect(rows.first()).toContainText('1 × 5')
  await expect(rows.nth(1)).toContainText('1 × 8–12')
  await expect(rows.last()).toContainText('Dead bug')
  await expect(workout(page)).not.toContainText(/Easy carry|Controlled familiar load/)
  await expect(button(page, 60)).toHaveAttribute('aria-pressed', 'true')
  await checkA11y()
  data.fail = 503
  await button(page, 30).tap()
  await expect(page.getByRole('alert')).toContainText(/30/)
  await expect(workout(page)).toHaveAttribute('data-content-id', strength.strengthId)
  await expect(button(page, 60)).toHaveAttribute('aria-pressed', 'true')
  data.fail = 0
  await page.getByRole('button', { name: /retry/i }).tap()
  await expect(workout(page)).toHaveAttribute('data-content-id', 'HXS-UPPER-A-30')
  expect(data.edits[1]).toEqual(data.edits[0])
  await button(page, 45).press('Enter')
  await expect(workout(page)).toHaveAttribute('data-content-id', 'HXS-UPPER-A-45')
  await page.reload()
  await expect(button(page, 45)).toHaveAttribute('aria-pressed', 'true')
  await expect(rows.first()).toContainText('1 × 5')
  await expect(rows.last()).toContainText('2 × 6–8 per side')
  await checkA11y()
  await button(page, 60).tap()
  await expect(workout(page)).toHaveAttribute('data-content-id', strength.strengthId)
  expect(data.track.plan.days[0].components).toEqual([run, strength])
  await page.screenshot({ path: test.info().outputPath('day-clear.png'), scale: 'css' })
})

test('@hx-assignment changing duration and reloading preserves the authored strength cap', async ({
  page, baseURL, visit, checkA11y,
}) => {
  const data = await fixture(page, baseURL!)
  const doseOverrides = { mainSetsCap: 3, omitOptionalPractice: true }
  data.track.plan.days[0].components[1] = { ...strength, doseOverrides }
  await visit(day + '26')
  const bench = workout(page).locator('.hx-movement').first()
  await expect(bench).toContainText('3 × 5')
  for (const minutes of [30, 60]) {
    await button(page, minutes).tap()
    await expect(button(page, minutes)).toHaveAttribute('aria-pressed', 'true')
    await page.reload()
    await expect(bench).toContainText(minutes === 30 ? '2 × 5' : '3 × 5')
    await expect(workout(page)).not.toContainText('Easy carry')
    expect(data.track.plan.days[0].components[1]).toMatchObject({ chosenMinutes: minutes, doseOverrides })
    await checkA11y()
  }
})

test('@hx-assignment stale duration cannot overwrite a newer assignment', async ({ page, baseURL, visit }) => {
  const data = await fixture(page, baseURL!)
  await visit(day + '26')
  data.fail = 409
  await button(page, 45).tap()
  await expect(page.getByRole('alert')).toContainText(/reload/i)
  await expect(button(page, 30)).toBeDisabled()
  await expect(workout(page)).toHaveAttribute('data-content-id', strength.strengthId)
  data.track.plan.days[0].components[1] = {
    ...strength, variant: 'B', strengthId: 'HXS-UPPER-B-60',
  }
  data.track.revision++
  data.fail = 0
  await page.getByRole('button', { name: 'Reload schedule' }).tap()
  await expect(workout(page)).toContainText('Standing barbell strict press')
  await expect(page.getByText('Upper body · B')).toBeVisible()
  await button(page, 30).tap()
  await expect(workout(page)).toHaveAttribute('data-content-id', 'HXS-UPPER-B-30')
  expect(data.edits).toHaveLength(2)
})

test('@hx-assignment narrow phone omits absent run facts and race dose', async ({ page, baseURL, visit }) => {
  const { edits } = await fixture(page, baseURL!, 'mono')
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await visit(day + '27')
  await expect(page.getByText('Conversational')).toBeVisible()
  await expect(page.getByText('15 min')).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText(/pace|bpm|intervals|recovery|zone|warm-up|cool-down|none/i)
  await visit(day + '30')
  await expect(page.getByText('Meet by the start.')).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText(/min\b|sets|anchor|rounds/i)
  await expect(workout(page)).toHaveCount(0)
  expect(edits).toEqual([])
})

test('@hx-assignment performed revision and dose, missing version and outside credit', async ({
  page, baseURL, visit, checkA11y,
}) => {
  const data = await fixture(page, baseURL!, 'mono')
  await page.setViewportSize({ width: 320, height: 480 })
  const planned = {
    source: 'planned', date: '2023-12-26', component: strength, contentId: strength.strengthId,
    contentRevision: 'draft-2026-12-21-barbell', doseOverrides: { mainSetsCap: 2, omitOptionalPractice: true },
  }
  const record = {
    id: randomUUID(), user_id: data.track.user_id, track_id: data.track.id, component_id: 'lift',
    revision: 1, voided: false, planned,
    actual: { modality: 'strength', title: 'Lifting', date: '2023-12-27', observations: {} },
  }
  data.activities = [record]
  await visit(day + '26')
  await expect(workout(page)).toContainText('Barbell floor press')
  await expect(workout(page).locator('.hx-movement').first()).toContainText('2 × 5')
  await expect(workout(page)).not.toContainText(/bench press|Easy carry/)
  await expect(button(page, 30)).toHaveCount(0)
  await checkA11y()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await workout(page).scrollIntoViewIfNeeded()
  await page.screenshot({ path: test.info().outputPath('day-mono.png'), scale: 'css' })
  planned.contentRevision = 'unknown'
  await page.reload()
  await expect(page.getByRole('alert')).toContainText(/version is unavailable/)
  await expect(workout(page)).toHaveCount(0)
  data.activities = [{ ...record, planned: { ...planned, source: 'outside', contentRevision: revision },
    actual: { ...record.actual, modality: 'external', title: 'Team class' } }]
  await page.reload()
  await expect(page.getByText(/Team class/).first()).toBeVisible()
  await expect(button(page, 45)).toHaveCount(0)
  await expect(workout(page)).toHaveCount(0)
  expect(data.edits).toEqual([])
})

test('@hx-assignment practice and simulation cap only their authored choices', async ({
  page, visit, baseURL, checkA11y,
}) => {
  const data = await fixture(page, baseURL!)
  await visit(day + '28')
  const count = page.locator('.hx-prescription-fact strong')
  await expect(count).toHaveText('4')
  await button(page, 30).tap()
  await expect(count).toHaveText('2')
  await page.reload()
  await expect(count).toHaveText('2')
  await expect(button(page, 30)).toHaveAttribute('aria-pressed', 'true')
  for (const line of practice.instructions) await expect(page.getByText(line)).toBeVisible()
  await button(page, 60).tap()
  await expect(count).toHaveText('4')
  expect(data.track.plan.days[2].components).toEqual([{ ...practice, hybridId: 'practice-60' }])
  await visit(day + '29')
  await expect(count).toHaveText('8')
  await expect(button(page, 30)).toHaveCount(0)
  await button(page, 45).tap()
  await expect(count).toHaveText('5')
  await expect(page.getByText('Race order.')).toBeVisible()
  await checkA11y()
  const [component] = data.track.plan.days[3].components
  data.activities = [{
    id: randomUUID(), user_id: data.track.user_id, track_id: data.track.id, component_id: 'sim',
    revision: 1, voided: false,
    planned: { source: 'planned', date: '2023-12-29', component, contentId: 'simulation-45', contentRevision: revision },
    actual: { modality: 'hybrid', date: '2023-12-29', title: 'Simulation', observations: {} },
  }]
  await page.reload()
  await expect(count).toHaveText('5')
  await expect(page.getByText('45 min', { exact: true })).toBeVisible()
  await expect(button(page, 45)).toHaveCount(0)
  data.track.paused = true
  await visit(day + '26')
  await expect(workout(page)).toBeVisible()
  await expect(button(page, 30)).toHaveCount(0)
  expect(data.edits).toHaveLength(3)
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

signedOut('@hx-assignment signed out cannot read or change assignments', async ({ page, visit }) => {
  let requests = 0
  await page.route(/\/rest\/v1\/(hyrox_|rpc\/mutate_hyrox_activity)/, route => {
    requests++
    return route.abort()
  })
  await visit(day + '26')
  expect(requests).toBe(0)
})

test('@hx-assignment hosted owner changes both doses, peer cannot see or overwrite them', async ({
  page, visit, checkA11y,
}) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  async function provision() {
    const email = 'clear-e2e-' + namespaceId() + '-hx12-' + randomUUID().slice(0, 10) + '@example.com'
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
    const [date, next, raceDate] = [0, 1, 2].map(index => new Date(now + index * 86400000).toISOString().slice(0, 10))
    const plan = {
      version: 1, contentRevision: revision, preparedForStartDate: date, raceDate,
      days: [{ date, components: [run, strength] }, { date: next, components: [practice] }, { date: raceDate, components: [race] }],
    }
    const created = await client.insertAs('hyrox_tracks', { activation_date: date, time_zone: 'UTC', plan }, owner.accessToken)
    expect(created.status).toBe(201)
    const [{ id: trackId }] = created.body as { id: string }[]
    await visit('/welcome')
    await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify(value)), owner)
    await visit('/hyrox/day/' + date)
    await button(page, 45).tap()
    await expect(workout(page)).toHaveAttribute('data-content-id', 'HXS-UPPER-A-45')
    await visit('/hyrox/day/' + next)
    await button(page, 30).tap()
    await expect(page.locator('.hx-prescription-fact strong')).toHaveText('2')
    const where = { id: 'eq.' + trackId }
    const other = await client.selectAs('hyrox_tracks', where, peer.accessToken)
    expect(other.status).toBe(200)
    expect(other.body).toEqual([])
    const edit = { mutationId: randomUUID(), action: 'edit', userId: peer.user.id, trackId, trackRevision: 3, plan, voids: [] }
    expect((await client.rpcAs('mutate_hyrox_activity', { p_request: edit }, peer.accessToken)).ok).toBe(false)
    const saved = await client.selectAs('hyrox_tracks', where, owner.accessToken)
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject([{ revision: 3, plan: { days: [
      { components: [run, { ...strength, chosenMinutes: 45, strengthId: 'HXS-UPPER-A-45' }] },
      { components: [{ ...practice, hybridId: 'practice-30' }] }, { components: [race] },
    ] } }])
    const result = await client.rpcAs('mutate_hyrox_activity', { p_request: {
      userId: owner.user.id, mutationId: randomUUID(), action: 'record', id: randomUUID(),
      actual: { date, title: 'Press', modality: 'strength', observations: {} },
      link: { source: 'planned', trackId, trackRevision: 3, componentId: strength.id },
    } }, owner.accessToken)
    expect(result.ok).toBe(true)
    await visit('/hyrox/day/' + date)
    await expect(workout(page)).toHaveAttribute('data-content-id', 'HXS-UPPER-A-45')
    await expect(workout(page).locator('.hx-movement').first()).toContainText('1 × 5')
    await expect(button(page, 30)).toHaveCount(0)
    await checkA11y()
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
