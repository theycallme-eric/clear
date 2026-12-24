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
      unit: dialog.getByRole('combobox', { name: name + ' weight unit' }),
      sets: dialog.getByLabel(name + ' sets'),
    }
  }
  return {
    dialog, bench: movement('Barbell bench press'), curl: movement('Dumbbell curl'),
    cable: movement('Cable row'), bug: movement('Dead bug'),
    expand: dialog.getByRole('button', { name: /Other movements/ }),
    save: dialog.getByRole('button', { name: 'Save details' }),
    cancel: dialog.getByRole('button', { name: 'Cancel' }),
  }
}

async function enterMixed(page: Page) {
  const { bench, curl, cable, bug, expand } = workout(page)
  await bench.unit.selectOption('kg')
  await expect(bench.weight).toHaveValue('')
  await expect(bench.sets).toHaveValue('')
  await bench.weight.fill('20')
  await bench.sets.fill('3')
  await expand.tap()
  await cable.weight.fill('100')
  await cable.sets.fill('2')
  await curl.unit.selectOption('lb')
  await curl.weight.fill('8.25')
  await curl.sets.fill('1')
  await bug.sets.fill('2')
  await expect(bug.weight).toHaveCount(0)
  await expect(bug.unit).toHaveCount(0)
}

async function reopen(page: Page, corrected: boolean) {
  const { bench, curl, cable, bug, expand } = workout(page)
  await logLift(page).tap()
  await expand.tap()
  await expect(bench.weight).toHaveValue('20')
  await expect(bench.unit).toHaveValue('kg')
  await expect(bench.sets).toHaveValue('3')
  await expect(cable.weight).toHaveValue(corrected ? '45.359237' : '100')
  await expect(cable.unit).toHaveValue(corrected ? 'kg' : 'lb')
  await expect(cable.sets).toHaveValue('2')
  await expect(curl.weight).toHaveValue('8.25')
  await expect(curl.unit).toHaveValue('lb')
  await expect(curl.sets).toHaveValue('1')
  await expect(bug.sets).toHaveValue('2')
  await expect(bug.unit).toHaveCount(0)
}

test('Phone movement suffix retains exact typed values, blank fields and independent choices', async ({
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
  await logLift(page).press('Enter')
  const { bench, dialog, cable, curl, save, cancel } = workout(page)
  await bench.weight.tap()
  await expect(bench.weight).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(bench.unit).toBeFocused()
  await expect(bench.unit.locator('option')).toHaveText(['LB', 'KG'])
  expect(await bench.unit.evaluate(el => {
    const cap = el.closest('.clr-field__unit')
    const style = getComputedStyle(el)
    return !!cap && cap.children.length === 1 && cap.firstElementChild === el &&
      el.clientWidth >= cap.clientWidth - 1 && el.clientHeight >= cap.clientHeight - 1 &&
      style.appearance === 'none' && style.outlineStyle !== 'none'
  })).toBe(true)
  await bench.unit.press('End')
  await expect(bench.unit).toHaveValue('kg')
  await expect(bench.weight).toHaveValue('')
  await bench.weight.fill('22.1234567890123')
  await bench.unit.press('Home')
  expect(Number(await bench.weight.inputValue())).toBeCloseTo(22.1234567890123 / 0.45359237, 8)
  await bench.unit.press('End')
  await expect(bench.weight).toHaveValue('22.1234567890123')
  await expect(bench.unit).toHaveAccessibleName('Barbell bench press weight unit, kilograms')
  await expect(bench.weight).toHaveAccessibleDescription('Kilograms')
  await bench.unit.tap({ position: { x: 3, y: 5 } })
  await expect(bench.unit).toBeFocused()
  await bench.unit.selectOption('lb')
  await expect(bench.weight).toHaveAccessibleDescription('Pounds')
  await bench.weight.fill('132.50')
  await bench.unit.selectOption('kg')
  await bench.unit.selectOption('lb')
  await expect(bench.weight).toHaveValue('132.50')
  await bench.weight.clear()
  await enterMixed(page)
  await checkA11y()
  await page.setViewportSize({ width: 320, height: 360 })
  await expect.poll(() => dialog.evaluate(el => {
    const rect = el.getBoundingClientRect()
    return rect.top >= 16 && rect.bottom <= innerHeight - 24
  })).toBe(true)
  const scroller = dialog.locator('.clr-scroll-region__scroller')
  await expect.poll(() => scroller.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await expect(save).toBeInViewport({ ratio: 1 })
  await save.tap()
  await expect.poll(() => data.requests.length).toBe(1)
  await expect(dialog.getByRole('alert')).toContainText(/try again/i)
  await expect(curl.unit).toHaveValue('lb')
  data.status = 200
  await save.tap()
  await expect(logLift(page)).toBeFocused()
  expect(data.requests[0]).toEqual(data.requests[1])
  const original = data.heads[1].actual.observations.movements!
  expect(original).toMatchObject([
    { load: 20, unit: 'kg', basis: 'total', sets: 3 },
    { load: 100, unit: 'lb', basis: 'total', sets: 2 },
    { load: 8.25, unit: 'lb', basis: 'per hand', sets: 1 },
    { exerciseId: 'dead-bugs', sets: 2 },
  ])
  expect(original[3]).not.toHaveProperty('unit')
  await page.reload()
  await reopen(page, false)
  await cable.unit.selectOption('kg')
  await expect(cable.weight).toHaveValue('45.359237')
  await cancel.tap()
  await expect(logLift(page)).toBeFocused()
  expect(data.requests).toHaveLength(2)
  await reopen(page, false)
  await cable.unit.selectOption('kg')
  await save.tap()
  await expect(logLift(page)).toBeFocused()
  expect(data.heads[1].actual.observations.movements).toEqual([
    original[0], { ...original[1], load: 45.359237, unit: 'kg' }, original[2], original[3],
  ])
  await page.reload()
  await reopen(page, true)
})

test('Mixed movement units survive fresh login, cancel and correction independently of body weight', async ({
  page, visit,
}) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  try {
    const owner = await provision(client, ids, 'hx17')
    const peer = await provision(client, ids, 'hx17')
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
    const measurement = { userId: owner.user.id, date, amount: 158, unit: 'lb' }
    expect((await client.rpcAs('save_body_weight', {
      p_request: { action: 'insert', ...measurement },
    }, owner.accessToken)).ok).toBe(true)
    await visit('/welcome')
    await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify(value)), owner)
    await visit(path + date)
    await liftCheck(page).tap()
    await logLift(page).tap()
    const { save, cancel, cable } = workout(page)
    await enterMixed(page)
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
    await reopen(page, false)
    const [before] = await rows(accessToken)
    await cable.unit.selectOption('kg')
    await expect(cable.weight).toHaveValue('45.359237')
    await cancel.tap()
    await expect(logLift(page)).toBeFocused()
    expect(await rows(accessToken)).toEqual([before])
    await reopen(page, false)
    await cable.unit.selectOption('kg')
    await save.tap()
    await expect(logLift(page)).toBeFocused()
    await page.reload()
    await reopen(page, true)
    const original = before.actual.observations.movements!
    expect(original[2].basis).toBe('per hand')
    expect(await rows(accessToken)).toMatchObject([{
      id: before.id, revision: before.revision + 1, actual: { observations: { movements: [
        original[0], { ...original[1], load: 45.359237, unit: 'kg' }, original[2], original[3],
      ] } },
    }])
    const weights = await client.selectAs('body_weights', { measured_on: 'eq.' + date }, accessToken)
    expect(weights.status).toBe(200)
    expect(weights.body).toMatchObject([{ amount: 158, unit: 'lb', revision: 1 }])
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
