import { hyroxActivitySchema } from '../src/state/schemas'
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { local, dateKey, path, both, runCheck, liftCheck, logRun, logLift, strength, revision, provision } from './support/hyrox-details'

const save = (page: Page) => page.getByRole('button', { name: 'Save details' })

test('@hx-details paused correction preserves drafts through validation, outage and stale revision', async ({
  page, visit, baseURL, checkA11y,
}) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const data = await local(page, baseURL!)
  await visit(path + dateKey)
  await expect(logLift(page)).toBeDisabled()
  await logRun(page).press('Enter')
  const hr = page.getByLabel('Avg HR')
  const error = page.getByRole('alert')
  await hr.fill('150.5')
  await save(page).tap()
  await expect(error).toContainText(/bpm/i)
  expect(data.requests).toHaveLength(0)
  await hr.fill('150')
  await save(page).tap()
  await expect(error).toContainText(/try again/i)
  await expect(hr).toHaveValue('150')
  data.status = 409
  data.heads[0].revision++
  data.heads[0].actual.observations.note = 'From phone'
  await save(page).tap()
  await expect(error).toContainText(/changed/i)
  expect(data.requests[1]).toEqual(data.requests[0])
  await expect(hr).toHaveValue('150')
  await expect(page.getByLabel('Activity note')).toHaveValue('From phone')
  await page.getByRole('button', { name: 'Use my draft' }).tap()
  data.status = 200
  let release!: () => void
  data.wait = new Promise<void>(resolve => { release = resolve })
  const box = await save(page).boundingBox()
  await save(page).tap()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Cancel' })).toBeDisabled()
  expect(await page.getByRole('dialog').locator('.clr-actions button').last().boundingBox()).toEqual(box)
  release()
  await expect(logRun(page)).toBeFocused()
  await checkA11y()
  expect(data.heads[0].actual.observations).toEqual({ hr: 150, note: 'From phone', purpose: 'speed' })
  await page.reload()
  await expect(runCheck(page)).toBeChecked()
  await logRun(page).tap()
  await expect(hr).toHaveValue('150')
})

test('@hx-details ended Day still allows corrections', async ({ page, visit, baseURL }) => {
  const data = await local(page, baseURL!, '2023-12-28')
  data.track.paused = false
  data.status = 200
  await visit(path + dateKey)
  await expect(page.getByText(/Preparation ended/).first()).toBeVisible()
  await logRun(page).tap()
  await page.getByLabel('Activity note').fill('Historical')
  await save(page).tap()
  await expect(logRun(page)).toBeFocused()
  expect(data.heads[0].actual.observations).toEqual({ note: 'Historical', purpose: 'speed' })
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

signedOut('@hx-details signed out cannot read or change assignments', async ({ page, visit }) => {
  let requests = 0
  await page.route(/\/rest\/v1\/(hyrox_|rpc\/mutate_hyrox_activity)/, route => {
    requests++
    return route.abort()
  })
  await visit(path + dateKey)
  expect(requests).toBe(0)
})

test('@hx-details hosted owner corrects the same run and workout', async ({
  page, visit, checkA11y,
}) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  try {
    const owner = await provision(client, ids)
    const peer = await provision(client, ids)
    const now = Date.now()

    const [date, raceDate] = [0, 1].map(index => new Date(now + index * 86400000).toISOString().slice(0, 10))
    const plan = both(date, raceDate)
    const created = await client.insertAs('hyrox_tracks', { activation_date: date, time_zone: 'UTC', plan }, owner.accessToken)
    expect(created.status).toBe(201)
    const [{ id: trackId }] = created.body as { id: string }[]
    async function load(token = owner.accessToken) {
      const rows = await client.selectAs('hyrox_activities', { track_id: 'eq.' + trackId }, token)
      expect(rows.status).toBe(200)
      return hyroxActivitySchema.array().parse(rows.body)
    }
    let generations = 0
    page.on('request', request => {
      if (request.url().includes('/functions/v1/generate')) generations++
    })
    await visit('/welcome')
    await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify(value)), owner)
    await visit(path + date)
    await expect(logRun(page)).toBeDisabled()
    await expect(logLift(page)).toBeDisabled()
    await runCheck(page).tap()
    await logRun(page).tap()
    const [before] = await load()
    await enterRun(page)
    const rows = await load()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: before.id, revision: 2, planned: before.planned, actual: {
      date: new Date(now - 86400000).toISOString().slice(0, 10), observations: { distance: 5, distanceUnit: 'km', paceSeconds: 483, paceUnit: 'mi',
        hr: 144, purpose: 'easy', elapsedSeconds: 1500, note: 'On trail' },
    } })
    expect(await load(peer.accessToken)).toEqual([])
    expect((await client.rpcAs('mutate_hyrox_activity', { p_request: {
      action: 'correct', id: before.id, userId: peer.user.id, mutationId: randomUUID(), revision: 2, actual: before.actual,
    } }, peer.accessToken)).ok).toBe(false)
    await page.reload()
    await logRun(page).tap()
    await expect(page.getByLabel('Avg pace')).toHaveValue('8:03')
    await page.getByRole('button', { name: 'Cancel', exact: true }).tap()
    await liftCheck(page).tap()
    await logLift(page).tap()
    const lift = (await load()).find(row => row.component_id === 'lift')!
    await enterLift(page)
    await checkA11y()
    await page.reload()
    await logLift(page).tap()
    await expect(page.getByLabel('Barbell bench press weight', { exact: true })).toHaveValue('20')
    const result = await load()
    expect(result).toHaveLength(2)
    expect(result.find(r => r.id === lift.id)).toMatchObject({ revision: 2, planned: lift.planned,
      actual: { observations: { hr: 131, movements: [{ exerciseId: 'bench-press', exercise: 'Barbell bench press', sets: 3, load: 20, unit: 'kg' }] } } })
    expect(generations).toBe(0)
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})

async function enterRun(page: Page) {
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /Performed on/ }).tap()
  await dialog.getByRole('button', { pressed: true }).first().press('ArrowLeft')
  await page.keyboard.press('Enter')
  await dialog.getByLabel('Time', { exact: true }).fill('25:00')
  await dialog.getByLabel('Run type').selectOption('easy')
  await dialog.getByLabel('Distance', { exact: true }).fill('5')
  await save(page).tap()
  await expect(dialog.getByRole('alert')).toContainText(/unit/i)
  await dialog.getByRole('group', { name: 'Distance unit' }).getByText('km').tap()
  await expect(dialog.getByText(/5:00 \/ km/)).toBeVisible()
  await dialog.getByLabel('Avg pace').fill('8:03')
  await dialog.getByRole('group', { name: 'Pace unit' }).getByText('mi').tap()
  await dialog.getByLabel('Avg HR').fill('144')
  await dialog.getByLabel('Activity note').fill('On trail')
  await save(page).tap()
  await expect(logRun(page)).toBeFocused()
}

async function enterLift(page: Page) {
  await page.getByLabel('Avg HR').fill('131')
  await page.getByLabel('Barbell bench press weight unit').selectOption('kg')
  await page.getByLabel('Barbell bench press weight', { exact: true }).fill('20')
  await page.getByLabel('Barbell bench press sets').fill('3')
  await save(page).tap()
  await expect(logLift(page)).toBeFocused()
}

test('@hx-details active Day saves both forms with independent units', async ({ page, baseURL, visit, checkA11y }) => {
  const data = await local(page, baseURL!)
  data.status = 200
  data.track.paused = false
  data.heads.push({
    ...data.heads[0], id: randomUUID(), component_id: strength.id,
    actual: { title: strength.title, date: dateKey, modality: 'strength', observations: {} },
    planned: { date: dateKey, source: 'planned', contentRevision: revision, component: {
      ...strength, instructions: [...strength.instructions],
    }, contentId: strength.strengthId, doseOverrides: strength.doseOverrides },
  })
  await visit(path + dateKey)
  await logRun(page).tap()
  await enterRun(page)
  expect(data.heads[0].actual.date).toBe('2023-12-25')
  await logLift(page).tap()
  await enterLift(page)
  await checkA11y()
  await logLift(page).tap()
  await expect(page.getByLabel('Barbell bench press sets')).toHaveAttribute('placeholder', '1')
  await expect(page.getByLabel('Barbell bench press sets')).toHaveValue('3')
  await page.getByLabel('Barbell bench press weight unit').selectOption('lb')
  expect(Number(await page.getByLabel('Barbell bench press weight', { exact: true }).inputValue())).toBeCloseTo(44.0925)
  await page.reload()
  await logLift(page).tap()
  await expect(page.getByLabel('Barbell bench press weight', { exact: true })).toHaveValue('20')
  await expect(page.getByLabel('Barbell bench press weight unit')).toHaveValue('kg')
})
