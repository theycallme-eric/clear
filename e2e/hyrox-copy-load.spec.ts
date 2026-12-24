import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { hyroxActivitySchema } from '../src/state/schemas'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { both, dateKey, liftCheck, local, logLift, path, provision, revision, strength } from './support/hyrox-details'

function workout(page: Page) {
  const dialog = page.getByRole('dialog', { name: /Workout log/i })
  function movement(name: string) {
    return {
      weight: dialog.getByLabel(name + ' weight', { exact: true }),
      sets: dialog.getByLabel(name + ' sets'),
      unit: dialog.getByRole('combobox', { name: name + ' weight unit' }),
    }
  }
  return {
    dialog, press: movement('Standing dumbbell strict press'), curl: movement('Dumbbell curl'),
    hammer: movement('Hammer curl'), rdl: movement('Dumbbell RDL'), goblet: movement('Goblet squat'),
    cable: movement('Cable row'), bench: movement('Barbell bench press'),
    add: dialog.getByLabel('Add exercise'), copy: dialog.getByRole('button', { name: /^Copy /i }),
    expand: dialog.getByRole('button', { name: /^Other movements/ }),
    save: dialog.getByRole('button', { name: 'Save details' }),
    cancel: dialog.getByRole('button', { name: 'Cancel' }),
  }
}

async function prepare(page: Page) {
  const { expand, press, curl, hammer, rdl, goblet, copy, add } = workout(page)
  await logLift(page).tap()
  await expand.tap()
  await expect(press.weight).toHaveValue('')
  for (const label of ['Goblet squat', 'Hammer curl', 'Dumbbell RDL']) await add.selectOption({ label })
  await goblet.weight.fill('40')
  await expect(copy).toHaveCount(0)
  await goblet.weight.clear()
  await press.unit.selectOption('kg')
  await press.weight.fill('0')
  await expect(copy).toHaveCount(0)
  await press.weight.fill('8.25')
  await curl.sets.fill('1')
  await hammer.sets.fill('3')
  await rdl.weight.fill('22')
  await rdl.sets.fill('2')
  const offer = copy.filter({ hasText: /8.25 kg/i })
  await expect(offer).toHaveAccessibleName(/Copy .*8.25 kg per hand.*Standing dumbbell strict press/i)
  await expect(offer).toHaveAccessibleDescription('Dumbbell curl, Hammer curl')
  return offer
}

async function verify(page: Page, edited: boolean) {
  const { press, curl, hammer, rdl, goblet, copy, cable, bench } = workout(page)
  await expect(copy).toHaveCount(0)
  await expect(press.weight).toHaveValue('8.25')
  await expect(press.unit).toHaveValue('kg')
  await expect(curl.weight).toHaveValue('8.25')
  await expect(curl.unit).toHaveValue('kg')
  await expect(curl.sets).toHaveValue('1')
  await expect(hammer.weight).toHaveValue(edited ? '15' : '8.25')
  await expect(hammer.unit).toHaveValue(edited ? 'lb' : 'kg')
  await expect(hammer.sets).toHaveValue('3')
  await expect(rdl.weight).toHaveValue('22')
  await expect(rdl.unit).toHaveValue('lb')
  await expect(rdl.sets).toHaveValue('2')
  for (const row of [bench, cable, goblet]) await expect(row.weight).toHaveValue('')
}

async function edit(page: Page) {
  const { hammer, goblet } = workout(page)
  await hammer.unit.selectOption('lb')
  await hammer.weight.fill('15')
  await goblet.sets.fill('1')
  await verify(page, true)
}

test('Phone copy targets empty per-hand loads only and keeps each row independent', async ({
  page, baseURL, visit, checkA11y,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 320, height: 490 })
  const data = await local(page, baseURL!)
  data.heads.push({
    ...data.heads[0], id: randomUUID(), component_id: strength.id,
    actual: { title: strength.title, date: dateKey, modality: 'strength', observations: {},
      recipe: { id: strength.strengthId, contentRevision: revision + '-5x5', plannedMinutes: 60 } },
    planned: { date: dateKey, source: 'planned', contentRevision: revision, component: {
      ...strength, instructions: [...strength.instructions],
    }, contentId: strength.strengthId, doseOverrides: strength.doseOverrides },
  })
  await visit(path + dateKey)
  const mobile = await page.context().newCDPSession(page)
  await mobile.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 16, bottom: 24 } })
  await page.addStyleTag({ content: ':root { font-size: 125% !important; }' })
  const { dialog, curl, save, cancel, expand, add } = workout(page)
  const offer = await prepare(page)
  await checkA11y()
  await page.setViewportSize({ width: 320, height: 360 })
  await expect.poll(() => dialog.evaluate(el => {
    const rect = el.getBoundingClientRect()
    return rect.top >= 16 && rect.bottom <= innerHeight - 24
  })).toBe(true)
  const scroller = dialog.locator('.clr-scroll-region__scroller')
  await expect.poll(() => scroller.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await offer.press('Enter')
  await expect(curl.weight).toBeFocused()
  await verify(page, false)
  await cancel.tap()
  await expect(logLift(page)).toBeFocused()
  expect(data.requests).toHaveLength(0)
  await page.setViewportSize({ width: 320, height: 490 })
  await (await prepare(page)).tap()
  await verify(page, false)
  await add.selectOption({ label: 'Dumbbell deadlift' })
  await expect(dialog.getByLabel('Dumbbell deadlift weight', { exact: true })).toHaveValue('')
  await dialog.getByRole('button', { name: 'Remove Dumbbell deadlift' }).tap()
  await edit(page)
  await save.tap()
  await expect(dialog.getByRole('alert')).toContainText(/try again/i)
  await verify(page, true)
  data.status = 200
  await save.tap()
  await expect(logLift(page)).toBeFocused()
  expect(data.requests).toHaveLength(2)
  expect(data.requests[0]).toEqual(data.requests[1])
  await page.reload()
  await logLift(page).tap()
  await expand.tap()
  await verify(page, true)
})

test('Saved copies survive fresh owner sign-in with mixed units and retained counts', async ({ page, visit }) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  try {
    const owner = await provision(client, ids, 'hx18')
    const peer = await provision(client, ids, 'hx18')
    const now = Date.now()
    const [date, race] = [now, now + 86400000].map(n => new Date(n).toISOString().slice(0, 10))
    const created = await client.insertAs('hyrox_tracks', {
      activation_date: date, time_zone: 'UTC', plan: both(date, race),
    }, owner.accessToken)
    expect(created.status).toBe(201)
    const [{ id }] = created.body as { id: string }[]
    async function rows(token: string) {
      const result = await client.selectAs('hyrox_activities', { track_id: 'eq.' + id }, token)
      expect(result.status).toBe(200)
      return hyroxActivitySchema.array().parse(result.body)
    }
    await visit('/welcome')
    await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify(value)), owner)
    await visit(path + date)
    await liftCheck(page).tap()
    await (await prepare(page)).tap()
    const { save, cancel, expand, curl, press } = workout(page)
    await verify(page, false)
    await edit(page)
    await save.tap()
    await expect(logLift(page)).toBeFocused()
    expect(await rows(peer.accessToken)).toEqual([])
    await visit('/settings')
    await page.getByRole('button', { name: 'Sign out', exact: true }).tap()
    await expect(page).toHaveURL('/welcome')
    await visit(path + date)
    await expect(page).toHaveURL('/welcome')
    const { accessToken, refreshToken, userId } = await client.mintSession(owner.user.email)
    expect(userId).toBe(owner.user.id)
    await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify(value)),
      { user: owner.user, accessToken, refreshToken, expiresAt: Date.now() + 1800000 })
    await visit(path + date)
    await logLift(page).tap()
    await expand.tap()
    await verify(page, true)
    const saved = await rows(accessToken)
    expect(saved).toHaveLength(1)
    expect(saved[0].actual.observations.movements).toMatchObject([
      { exerciseId: 'strict-press', basis: 'per hand', load: 8.25, unit: 'kg' },
      { exerciseId: 'bicep-curls', basis: 'per hand', load: 8.25, unit: 'kg', sets: 1 },
      { exerciseId: 'goblet-squat', sets: 1 },
      { exerciseId: 'hammer-curls', basis: 'per hand', load: 15, unit: 'lb', sets: 3 },
      { exerciseId: 'rdl', basis: 'per hand', load: 22, unit: 'lb', sets: 2 },
    ])
    await press.weight.clear()
    await curl.weight.clear()
    await workout(page).copy.filter({ hasText: /15 lb/i }).tap()
    await expect(curl.weight).toHaveValue('15')
    await expect(curl.sets).toHaveValue('1')
    await cancel.tap()
    await expect(logLift(page)).toBeFocused()
    expect(await rows(accessToken)).toEqual(saved)
    await logLift(page).tap()
    await expand.tap()
    await verify(page, true)
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
