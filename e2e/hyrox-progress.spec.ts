import { randomUUID } from 'node:crypto'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import type { HyroxActivity } from '../src/state/schemas'
import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'
import { backend } from './support/backend'

const path = '/hyrox?tab=progress'
const start = '2023-12-25'
const revision = 'draft-2026-12-21-bench'
const run = { kind: 'run', id: 'run', purpose: 'easy', targetMinutes: 30, targetKm: 5 } as const
const strength = { kind: 'workout', sessionKind: 'strength', id: 'lift', strengthId: 'HXS-UPPER-A-60',
  chosenMinutes: 60, focus: 'upper', variant: 'A' } as const

function schedule(date: string) {
  const day = (offset: number) => new Date(Date.parse(date) + offset * 86400000).toISOString().slice(0, 10)
  return {
    version: 1, contentRevision: revision, preparedForStartDate: date, raceDate: day(7),
    days: [
      { date, components: [run, strength] },
      { date: day(1), components: [{ ...run, id: 'extra', optional: true }] },
      ...[2, 3, 4, 5, 6].map(i => ({ date: day(i), components: [] })),
      { date: day(7), components: [{ kind: 'workout', sessionKind: 'race', id: 'race' }] },
    ],
  }
}

test('@hx-progress paused week, retry, exact purpose, sparse values and load conventions', async ({
  page, visit, baseURL, checkA11y,
}) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await page.clock.setFixedTime(new Date('2023-12-31T12:00:00Z'))
  await syntheticApp(page, new URL(baseURL!).origin, { skin: 'mono', effects: 'off' })
  const track = { id: randomUUID(), user_id: '00000000-0000-4000-8000-000000000061', revision: 1,
    paused: true, activation_date: start, time_zone: 'UTC', plan: { ...schedule(start), goal: '  Finish together  ' } }
  const common = { user_id: track.user_id, revision: 1, voided: false,
    track_id: null, component_id: null, planned: null }
  const heads: HyroxActivity[] = [
    { ...common, id: randomUUID(), track_id: track.id, component_id: run.id,
      planned: { component: run, date: start, source: 'planned', contentRevision: revision },
      actual: { title: 'Trail', modality: 'run', date: '2023-12-31',
        observations: { purpose: 'Easy', distance: 5, distanceUnit: 'km', elapsedSeconds: 1500, hr: 140, note: 'Windy' } } },
    { ...common, id: randomUUID(), actual: { title: 'Track', modality: 'run', date: start,
      observations: { purpose: 'Tempo', paceSeconds: 420, paceUnit: 'mi', hr: 162 } } },
    { ...common, id: randomUUID(), actual: { title: 'Hills', modality: 'run', date: '2023-12-26',
      observations: { purpose: 'Easy', paceSeconds: 480, paceUnit: 'mi' } } },
    { ...common, id: randomUUID(), actual: { title: 'Bench', modality: 'strength', date: start,
      observations: { loads: [{ exercise: 'Press per hand', load: 10, unit: 'kg' },
        { exercise: 'Press total', load: 60, unit: 'lb' }] } } },
    { ...common, id: randomUUID(), actual: { title: 'Gym', modality: 'strength', date: '2023-12-31',
      observations: { loads: [{ exercise: 'Press per hand', load: 30, unit: 'lb' }] } } },
  ]
  let fail = true
  await page.route(/\/rest\/v1\/hyrox_(tracks|activities)/, route => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fallback()
    const tracks = req.url().includes('hyrox_tracks')
    return route.fulfill({ headers: { 'access-control-allow-origin': '*' },
      status: !tracks && fail ? 503 : 200, json: tracks ? [track] : heads })
  })
  await page.route('**/rpc/read_body_weights*', route => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    const { from = '', to, after = '' } = route.request().postDataJSON().p_request
    const json = [start, '2023-12-31'].map((measured_on, i) => ({
      measured_on, user_id: track.user_id, amount: 161 + i, unit: 'lb', revision: 1,
      updated_at: measured_on + 'T12:00:00Z',
    })).filter(row => row.measured_on >= from && row.measured_on <= to && row.measured_on > after)
    return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json })
  })
  await visit(path)
  const panel = page.getByRole('region', { name: 'Weekly and comparable progress' })
  await expect(page.getByRole('button', { name: 'Try again' }).first()).toBeVisible()
  await expect(panel).toHaveCount(0)
  fail = false
  await page.getByRole('button', { name: 'Try again' }).first().press('Enter')
  await expect(panel.getByRole('combobox', { name: 'Running sessions' })).toHaveCount(0)
  await expect(panel.getByText('Finish together')).toHaveText('Finish together')
  await expect(panel).toContainText('1 of 2 planned sessions complete')
  await expect(panel).toContainText('Run 1/1 · Workout 0/1')
  await panel.getByLabel('Run purpose').selectOption({ label: 'Easy' })
  await panel.getByText('Run details', { exact: true }).tap()
  await expect(panel).toContainText('2023-12-31')
  await expect(panel).toContainText('5 km')
  await expect(panel).toContainText('25:00')
  await expect(panel).toContainText('Windy')
  await expect(panel).not.toContainText('162 bpm')
  const graph = panel.getByRole('slider', { name: /Easy.*Avg pace/ })
  await expect(graph).toHaveAttribute('aria-valuetext', 'Dec 31, 2023 · 8:03 min/mi')
  await graph.press('Home')
  await expect(graph).toHaveAttribute('aria-valuetext', 'Dec 26, 2023 · 8:00 min/mi')
  await panel.getByLabel('Metric').selectOption({ label: 'Avg HR' })
  await expect(panel).toContainText('140 bpm')
  await expect(panel).toContainText('Add one more entry')
  const range = panel.getByRole('combobox', { name: 'Date range' })
  const weights = panel.getByRole('region', { name: 'Body weight' })
  await expect(weights).toContainText('+1 lb across 2 weigh-ins')
  await range.selectOption('custom')
  await page.getByRole('button', { name: /^From,/ }).tap()
  await page.getByRole('button', { name: 'Sat, Dec 30, 2023', exact: true }).tap()
  await page.getByRole('button', { name: 'Apply dates' }).tap()
  await expect(weights).toContainText('162 lb')
  await expect(weights).not.toContainText('161 lb')
  await expect(panel).not.toContainText('Hills')
  await expect(panel).toContainText('Run 1/1 · Workout 0/1')
  await panel.getByLabel('Run purpose').selectOption({ label: 'Tempo' })
  await expect(panel).toContainText('No runs match')
  await range.selectOption('all')
  await expect(panel).toContainText('162 bpm')
  const strengthTab = panel.getByRole('button', { name: 'Strength', exact: true })
  await strengthTab.tap()
  await panel.getByRole('button', { name: 'Exercise load values' }).tap()
  const loads = panel.getByRole('table').filter({ hasText: 'lb' })
  await expect(loads).toContainText('22')
  await expect(loads).toContainText('30')
  await expect(loads).not.toContainText('60')
  await panel.getByLabel('Exercise', { exact: true }).selectOption('Press total')
  await expect(loads).toContainText('60')
  await expect(loads).not.toContainText('22')
  await panel.getByRole('button', { name: 'Previous week' }).tap()
  await expect(panel).toContainText('No required sessions this week')
  await expect(panel).not.toContainText(/extras/i)
  await panel.getByRole('button', { name: 'Next week' }).tap()
  await expect(panel).toContainText('Run 1/1 · Workout 0/1')
  await range.selectOption('custom')
  await page.getByRole('button', { name: /^From,/ }).tap()
  await page.getByRole('button', { name: 'Tue, Dec 26, 2023', exact: true }).tap()
  await page.getByRole('button', { name: /^Through,/ }).tap()
  await page.getByRole('button', { name: 'Mon, Dec 25, 2023', exact: true }).tap()
  await expect(page.getByRole('button', { name: 'Apply dates' })).toBeDisabled()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('on or after')
  await page.getByRole('button', { name: /^From,/ }).tap()
  await page.getByRole('button', { name: 'Mon, Dec 25, 2023', exact: true }).tap()
  await page.getByRole('button', { name: 'Apply dates' }).tap()
  await panel.getByRole('button', { name: 'Runs', exact: true }).tap()
  await panel.getByLabel('Run purpose').selectOption('Tempo')
  await panel.getByLabel('Metric').selectOption({ label: 'Avg HR' })
  await expect(panel).toContainText('162 bpm')
  await strengthTab.tap()
  await expect(panel.getByRole('slider')).toHaveCount(0)
  await panel.getByRole('button', { name: 'Exercise load values' }).tap()
  await expect(loads.locator('tbody tr')).toHaveCount(1)
  await expect(weights).toContainText('161 lb')
  await expect(weights).not.toContainText('162 lb')
  await expect(loads).toContainText('Dec 25, 2023')
  await expect(loads).toContainText('10 kg')
  await expect(loads).toContainText('22.05')
  await checkA11y()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('@hx-progress authenticated goal edits, corrections and voids survive reload', async ({ page, visit, checkA11y }) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const email = 'clear-e2e-' + namespaceId() + '-hx19-' + randomUUID().slice(0, 10) + '@example.com'
  const { id } = await client.ensureConfirmedUser(email)
  try {
    const { accessToken, refreshToken } = await client.mintSession(email)
    expect((await client.rpcAs('complete_onboarding', {
      p_location_name: 'Training gym', p_location_tier: 'home', p_equipment: ['bodyweight', 'dumbbells'],
      p_experience_level: 'some', p_goal_preset: 'balanced', p_sections: ['warmup', 'primary_lift', 'cooldown'],
      p_avoid_patterns: [], p_note: null,
    }, accessToken)).ok).toBe(true)
    const date = new Date().toISOString().slice(0, 10)
    const plan = schedule(date)
    const inserted = await client.insertAs('hyrox_tracks', { activation_date: date, time_zone: 'UTC', plan }, accessToken)
    expect(inserted.status).toBe(201)
    const [{ id: trackId }] = inserted.body as { id: string }[]
    const activityId = randomUUID()
    async function save(intent: object) {
      const result = await client.rpcAs('mutate_hyrox_activity', { p_request: {
        id: activityId, userId: id, mutationId: randomUUID(), ...intent,
      } }, accessToken)
      expect(result.ok).toBe(true)
    }
    const lift = (load: number) => ({ title: 'Upper', modality: 'strength', date,
      observations: { loads: [{ exercise: 'Press total', load, unit: 'lb' }] } })
    await save({ action: 'record', actual: lift(35), link: { trackId, trackRevision: 1, source: 'planned', componentId: 'lift' } })
    await save({ action: 'record', id: randomUUID(), actual: { title: 'Short run', modality: 'run', date,
      observations: { distance: 3, distanceUnit: 'mi', elapsedSeconds: 1440, purpose: 'Easy' } },
      link: { trackId, trackRevision: 1, source: 'planned', componentId: 'run' } })
    await visit('/welcome')
    await page.evaluate(session => localStorage.setItem('clear.auth.session', JSON.stringify(session)),
      { user: { id, email }, accessToken, refreshToken, expiresAt: Date.now() + 1800000 })
    await visit(path + '&date=' + date)
    const panel = page.getByRole('region', { name: 'Weekly and comparable progress' })
    await expect(panel).toContainText('2 of 2 planned sessions complete')
    await expect(panel).toContainText('Run 1/1 · Workout 1/1')
    await expect(panel).not.toContainText('Preparation goal')
    await expect(panel).toContainText('3 mi')
    const values = panel.getByRole('button', { name: 'Exercise load values' })
    await panel.getByRole('button', { name: 'Strength', exact: true }).tap()
    await values.tap()
    await expect(panel.getByRole('cell', { name: '35', exact: true })).toBeVisible()
    expect((await client.updateAs('hyrox_tracks', { id: 'eq.' + trackId },
      { revision: 2, plan: { ...plan, goal: 'Run together' } }, accessToken)).ok).toBe(true)
    await save({ action: 'correct', revision: 1, actual: lift(45) })
    await page.reload()
    await expect(panel).toContainText('Run together')
    await panel.getByRole('button', { name: 'Strength', exact: true }).tap()
    await values.tap()
    await expect(panel.getByRole('cell', { name: '45', exact: true })).toBeVisible()
    await expect(panel.getByRole('cell', { name: '35' })).toHaveCount(0)
    await save({ action: 'void', revision: 2 })
    await page.reload()
    await expect(panel).toContainText('Run 1/1 · Workout 0/1')
    await panel.getByRole('button', { name: 'Strength', exact: true }).tap()
    await expect(panel).toContainText('Add an exercise load')
    await expect(values).toHaveCount(0)
    await checkA11y()
  } finally {
    await client.deleteUser(id)
  }
})
