import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'
import { backend } from './support/backend'

const date = (day: string, n: number) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10)
const run = { id: 'easy', kind: 'run', targetMinutes: 20, purpose: 'Easy' }
const strength = { id: 'lift', kind: 'workout', sessionKind: 'strength', focus: 'upper', variant: 'A',
  chosenMinutes: 30, strengthId: 'HXS-UPPER-A-30' }
function schedule(today: string) {
  return {
    version: 1, contentRevision: 'draft-2026-12-21-bench', preparedForStartDate: today,
    raceDate: date(today, 4), days: [
      { date: today, components: [run, strength] },
      { date: date(today, 1), components: [] },
      { date: date(today, 2), components: [{ ...run, id: 'other' }] },
      { date: date(today, 3), components: [], away: true },
      { date: date(today, 4), components: [{ id: 'event', kind: 'workout', sessionKind: 'race' }] },
    ],
  }
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const today = '2025-04-01'
const path = '/hyrox/day/' + today
async function fixture(page: Page, baseURL: string) {
  await page.clock.setFixedTime(new Date(today + 'T12:00:00Z'))
  await syntheticApp(page, new URL(baseURL).origin, { skin: 'clear', effects: 'off' })
  const row = { user_id: '00000000-0000-4000-8000-000000000061', id: randomUUID(),
    activation_date: today, revision: 1, time_zone: 'UTC', paused: false, plan: schedule(today) }
  const attempts: unknown[] = []
  const headers = { 'access-control-allow-origin': '*' }
  await page.route(/\/rest\/v1\/hyrox_(tracks|activities)\?/, route => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    return route.fulfill({ headers, json: route.request().url().includes('hyrox_tracks') ? [row] : [] })
  })
  await page.route('**/rpc/mutate_hyrox_activity', route => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    const request = route.request().postDataJSON().p_request
    attempts.push(request)
    if (attempts.length === 1) return route.fulfill({ status: 503, headers, json: {} })
    if (request.trackRevision !== row.revision) return route.fulfill({ status: 409, headers, json: {} })
    row.plan = request.plan
    row.revision++
    return route.fulfill({ headers, json: { mutationId: request.mutationId, replayed: false } })
  })
  return { attempts, row }
}

test('@hx-day-edit split previews, blocked dates, cancellation, keyboard and stable retry', async ({
  page, visit, baseURL, checkA11y,
}) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { attempts, row } = await fixture(page, baseURL!)
  await visit(path)
  const edit = button(page, 'Edit plan')
  const save = button(page, 'Save changes')
  await edit.tap()
  await expect(button(page, 'Cancel')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('dialog').locator(':focus')).toHaveCount(1)
  const target = page.getByLabel(/Scheduled date for Run/)
  await target.fill(date(today, 2))
  await expect(page.getByRole('alert')).toContainText(/already/)
  await expect(save).toBeDisabled()
  await target.fill(date(today, 4))
  await expect(page.getByRole('alert')).toContainText(/date/i)
  await page.keyboard.press('Escape')
  await expect(edit).toBeFocused()
  await edit.tap()
  await expect(target).toHaveValue(today)
  await button(page, 'Split day').tap()
  await expect(target).toHaveValue(date(today, 1))
  await checkA11y()
  await button(page, 'Cancel').tap()
  await expect(edit).toBeFocused()
  expect(attempts).toEqual([])
  await edit.tap()
  await button(page, 'Split day').tap()
  await button(page, 'Lower body').tap()
  await button(page, 'B').tap()
  await button(page, '45 min').tap()
  await save.tap()
  await expect(page.getByRole('alert')).toContainText(/retry/i)
  await expect(page.getByRole('alert')).toBeFocused()
  await expect(page.getByRole('alert')).toBeInViewport()
  await page.keyboard.press('Tab')
  await expect(button(page, 'Review latest')).toBeFocused()
  await expect(target).toHaveValue(date(today, 1))
  const resume = await holdRefresh(page)
  await save.tap()
  await expect(edit).toHaveCount(0)
  resume()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(edit).toBeFocused()
  expect(attempts).toEqual([attempts[0], attempts[0]])
  expect(row.plan.days[0].components).toMatchObject([{ ...strength, focus: 'lower', variant: 'B',
    chosenMinutes: 45, strengthId: 'HXS-LOWER-B-45' }])
  expect(row.plan.days[1].components).toEqual([{ ...run, originalScheduledDate: today }])
})

test('@hx-day-edit rest additions survive a revision conflict and preserve concurrent changes', async ({
  page, visit, baseURL,
}) => {
  const { row } = await fixture(page, baseURL!)
  await visit('/hyrox/day/' + date(today, 1))
  await button(page, 'Edit plan').tap()
  await button(page, 'Add run').tap()
  await page.getByLabel('Planned minutes').fill('25')
  await button(page, 'Add strength').tap()
  row.revision++
  Object.assign(row.plan, { goal: 'Changed elsewhere' })
  const save = button(page, 'Save changes')
  await save.tap()
  await expect(page.getByRole('alert')).toBeVisible()
  await save.tap()
  await button(page, 'Review latest').tap()
  await expect(page.getByRole('dialog')).toContainText('Review your draft')
  await expect(page.getByRole('dialog').getByRole('status')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(save).toBeFocused()
  await save.tap()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(row.plan).toMatchObject({ goal: 'Changed elsewhere' })
  expect(row.plan.days[1].components).toMatchObject([{ kind: 'run', targetMinutes: 25 }, { sessionKind: 'strength' }])
})
test('@hx-day-edit hosted undo and move commit once and retain observations', async ({
  page, visit, checkA11y,
}) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120000)
  const client = backend.client()
  const ids: string[] = []
  async function account() {
    const email = 'clear-e2e-' + namespaceId() + '-hx13-' + randomUUID().slice(0, 10) + '@example.com'
    const { id } = await client.ensureConfirmedUser(email)
    ids.push(id)
    const session = await client.mintSession(email)
    expect(session.userId).toBe(id)
    const result = await client.rpcAs('complete_onboarding', {
      p_location_name: 'Day gym', p_location_tier: 'home', p_equipment: ['bodyweight', 'dumbbells'],
      p_experience_level: 'some', p_goal_preset: 'balanced', p_sections: ['warmup', 'primary_lift', 'cooldown'],
      p_avoid_patterns: [], p_note: null,
    }, session.accessToken)
    expect(result.ok).toBe(true)
    return { id, email, session }
  }
  try {
    const user = await account()
    const other = await account()
    expect(other.id).not.toBe(user.id)
    const token = user.session.accessToken
    const filter = { user_id: 'eq.' + user.id }
    const today = new Date().toISOString().slice(0, 10)
    const plan = schedule(today)
    const inserted = await client.insertAs('hyrox_tracks', { activation_date: today, time_zone: 'UTC', plan }, token)
    expect(inserted.status).toBe(201)
    const [{ id: trackId }] = inserted.body as { id: string }[]
    const record = { mutationId: randomUUID(), action: 'record', userId: user.id, id: randomUUID(),
      actual: { title: 'Run', date: today, modality: 'run', observations: { elapsedSeconds: 1432 } }, link: { trackId, componentId: 'easy', trackRevision: 1, source: 'planned' } }
    expect((await client.rpcAs('mutate_hyrox_activity', { p_request: record }, token)).ok).toBe(true)
    const outside = { id: randomUUID(), mutationId: randomUUID(), action: 'record', userId: user.id,
      actual: { title: 'Dance', date: today, modality: 'other', observations: { note: 'Evening' } } }
    expect((await client.rpcAs('mutate_hyrox_activity', { p_request: outside }, token)).ok).toBe(true)
    const matched = { ...outside, id: randomUUID(), mutationId: randomUUID(),
      link: { ...record.link, source: 'outside', componentId: 'lift' },
      actual: { ...outside.actual, title: 'Class' } }
    expect((await client.rpcAs('mutate_hyrox_activity', { p_request: matched }, token)).ok).toBe(true)
    for (const table of ['hyrox_tracks', 'hyrox_activities']) {
      const denied = await client.selectAs(table, filter, other.session.accessToken)
      expect(denied.status).toBe(200)
      expect(denied.body).toEqual([])
    }
    await visit('/welcome')
    await page.evaluate(value => localStorage.setItem('clear.auth.session', value), JSON.stringify({
      accessToken: token, refreshToken: user.session.refreshToken, expiresAt: Date.now() + 1800000,
      user: { id: user.id, email: user.email },
    }))
    await visit('/hyrox/day/' + today)
    await button(page, 'Edit plan').tap()
    const target = page.getByLabel(/Scheduled date for Run/)
    await expect(target).toHaveCount(0)
    await expect(button(page, 'Lower body')).toHaveCount(0)
    await button(page, 'Undo Class').tap()
    await button(page, 'Lower body').tap()
    await button(page, 'Undo completion').tap()
    await expect(button(page, 'Undo Dance')).toBeDisabled()
    await target.fill(date(today, 1))
    await checkA11y()
    expect((await client.selectAs('hyrox_activities', filter, token)).body).toMatchObject(Array(3).fill({ voided: false }))
    await button(page, 'Save changes').tap()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('heading', { name: /Lower body · A/ })).toBeVisible()
    await expect(page.getByRole('heading', { name: /Run · Easy/ })).toHaveCount(0)
    await button(page, 'Edit plan').tap()
    await button(page, 'Undo Dance').tap()
    await expect(button(page, 'Lower body')).toBeDisabled()
    await button(page, 'Save changes').tap()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await visit('/hyrox/day/' + date(today, 1))
    await expect(page.getByRole('heading', { name: /Run · Easy/ })).toBeVisible()
    expect((await client.selectAs('hyrox_tracks', filter, token)).body).toMatchObject([{ revision: 2 }])
    expect((await client.selectAs('hyrox_activities', filter, token)).body).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: record.id, voided: true, actual: record.actual }),
      expect.objectContaining({ id: matched.id, voided: true, actual: matched.actual }),
      expect.objectContaining({ id: outside.id, voided: true, actual: outside.actual }),
    ]))
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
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

signedOut('@hx-day-edit signed-out users cannot reach the editor', async ({ visit, page }) => {
  await visit(path)
  await expect(page).toHaveURL('/welcome')
  await expect(button(page, 'Edit plan')).toHaveCount(0)
})

test('@hx-day-edit shared edits apply to one occurrence and respect away dates', async ({
  page, visit, baseURL,
}) => {
  const { row } = await fixture(page, baseURL!)
  Object.assign(row.plan.days[0], { shared: true })
  Object.assign(row.plan, { anchors: [run, strength].map(c => ({ componentId: c.id, date: today })) })
  await visit(path)
  await button(page, 'Edit plan').tap()
  await expect(page.getByRole('dialog')).toContainText('this occurrence only')
  await expect(button(page, 'Split day')).toHaveCount(0)
  await page.getByLabel(/Scheduled date for Upper/).fill(date(today, 3))
  await expect(page.getByRole('alert')).toContainText(/lifting/)
  await expect(button(page, 'Save changes')).toBeDisabled()
  await page.getByLabel(/Scheduled date for Upper/).fill(date(today, 1))
  await button(page, 'Save changes').tap()
  await expect(page.getByRole('alert')).toContainText(/retry/i)
  await button(page, 'Save changes').tap()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(row.plan).toMatchObject({ anchors: [{ componentId: run.id, date: today }] })
  expect(row.plan.days[0].components).toEqual([run])
  expect(row.plan.days[1].components).toEqual([{ ...strength, originalScheduledDate: today }])
})


// Keep the actual query loading state visible until the old trigger unmounts.
async function holdRefresh(page: Page) {
  let resume!: () => void
  const pending = new Promise<void>(resolve => { resume = resolve })
  await page.route(/\/rest\/v1\/hyrox_tracks\?/, async route => {
    if (route.request().method() === 'GET') await pending
    await route.fallback()
  })
  return resume
}

for (const leave of [false, true]) {
  test('@hx-day-edit review dismissal ' + (leave ? 'respects navigation' : 'returns focus after refresh'), async ({
    page, visit, baseURL,
  }) => {
    const { attempts } = await fixture(page, baseURL!)
    await visit(path)
    const edit = button(page, 'Edit plan')
    await edit.tap()
    await button(page, 'Split day').tap()
    await button(page, 'Save changes').tap()
    await button(page, 'Review latest').tap()
    await expect(page.getByRole('dialog')).toContainText('Review your draft')
    const resume = await holdRefresh(page)
    await button(page, 'Cancel').tap()
    await expect(edit).toHaveCount(0)
    if (leave) {
      await button(page, 'Back to HYROX').tap()
      await expect(page).toHaveURL(/\/hyrox\?/)
    }
    resume()
    if (leave) {
      await page.goBack()
      await expect(page).toHaveURL(new RegExp(path))
      await expect(edit).toBeVisible()
      await expect(edit).not.toBeFocused()
    } else {
      await expect(edit).toBeFocused()
    }
    expect(attempts).toHaveLength(1)
  })
}
