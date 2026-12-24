import { randomUUID } from 'node:crypto'
import { hyroxActivitySchema } from '../src/state/schemas'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { both, dateKey, local, logLift, logRun, path, provision, liftCheck, strength, revision } from './support/hyrox-details'

const effectiveStrengthRevision = revision + '-5x5'

test('Manual lift keeps credit, validates completed sets and retries the same correction', async ({
  page, visit, baseURL, checkA11y,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 320, height: 490 })
  const data = await local(page, baseURL!)
  data.heads.push({
    ...data.heads[0], id: randomUUID(), component_id: strength.id,
    actual: { title: strength.title, date: dateKey, modality: 'strength', observations: {},
      recipe: { id: strength.strengthId, contentRevision: effectiveStrengthRevision, plannedMinutes: 60 } },
    planned: { date: dateKey, source: 'planned', contentRevision: revision, component: {
      ...strength, instructions: [...strength.instructions],
    }, contentId: strength.strengthId, doseOverrides: strength.doseOverrides },
  })
  const unexpected: string[] = []
  page.on('worker', () => unexpected.push('worker'))
  page.on('request', req => { if (/ocr|tesseract|traineddata|functions\/v1\/generate/i.test(req.url().split('?')[0])) unexpected.push('request') })
  await visit(path + dateKey)
  const mobile = await page.context().newCDPSession(page)
  await mobile.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 16, bottom: 24 } })
  await page.addStyleTag({ content: ':root { font-size: 125% !important; }' })
  await logLift(page).press('Enter')
  const dialog = page.getByRole('dialog', { name: /Workout log.*Upper push/i })
  const save = dialog.getByRole('button', { name: 'Save details' })
  const sets = dialog.getByLabel('Barbell bench press sets')
  const weight = dialog.getByLabel('Barbell bench press weight', { exact: true })
  const effort = dialog.getByRole('radio', { name: 'About right' })
  await expect(dialog.locator('input[type=file]')).toHaveCount(0)
  await expect(dialog.getByText(/scan|sample|screenshot/i)).toHaveCount(0)
  await expect(dialog.getByLabel('Time', { exact: true })).toHaveValue('')
  await expect(dialog.getByLabel('Avg HR')).toBeEditable()
  await expect(dialog.getByText('bpm')).toBeVisible()
  await expect(dialog.getByRole('radio', { checked: true })).toHaveCount(0)
  await expect(dialog.getByRole('radio', { name: 'Too hard' })).toBeVisible()
  await dialog.getByRole('radio', { name: 'Too easy' }).tap()
  await dialog.getByRole('button', { name: /Clear effort/ }).tap()
  await expect(dialog.getByRole('radio', { checked: true })).toHaveCount(0)
  await expect(sets).toHaveAttribute('placeholder', '5')
  await expect(dialog.getByText('5 reps', { exact: true })).toBeVisible()
  await weight.fill('100')
  await expect(sets).toHaveValue('5')
  await dialog.getByRole('button', { name: 'Cancel' }).tap()
  await expect(logLift(page)).toBeFocused()
  await expect(liftCheck(page)).toBeChecked()
  await logLift(page).tap()
  await expect(sets).toHaveValue('')
  await expect(weight).toHaveValue('')
  await effort.tap()
  await expect(dialog.getByLabel('Cable row sets')).toHaveCount(0)
  await dialog.getByRole('button', { name: /Other movements/ }).tap()
  await expect(dialog.getByLabel('Cable row sets')).toHaveValue('')
  await expect(dialog.getByLabel('Dead bug weight')).toHaveCount(0)
  await dialog.getByLabel('Dead bug sets').fill('2')
  await dialog.getByLabel('Add exercise').selectOption({ label: 'Front squat' })
  await dialog.getByLabel('Front squat sets').fill('1')
  await checkA11y()
  await weight.fill('100')
  const unit = dialog.getByRole('combobox', { name: 'Barbell bench press weight unit' })
  await weight.press('Tab')
  await expect(unit).toBeFocused()
  await expect(unit.locator('option')).toHaveText(['LB', 'KG'])
  await expect(unit).toHaveValue('lb')
  expect(await unit.evaluate(element => {
    const cap = element.closest('.clr-field__unit')
    return !!cap && cap.children.length === 1 && cap.firstElementChild === element &&
      element.clientWidth >= cap.clientWidth - 1 && element.clientHeight >= cap.clientHeight - 1
  })).toBe(true)
  await unit.selectOption('kg')
  expect(Number(await weight.inputValue())).toBeCloseTo(45.359237)
  await expect(dialog.getByLabel('Cable row weight unit')).toHaveValue('lb')
  await unit.selectOption('lb')
  await expect(weight).toHaveValue('100')
  await expect(sets).toHaveValue('5')
  await page.setViewportSize({ width: 320, height: 360 })
  await expect.poll(() => dialog.evaluate(el => {
    const rect = el.getBoundingClientRect()
    return rect.top >= 16 && rect.bottom <= window.innerHeight - 24
  })).toBe(true)
  await expect(dialog.locator('[data-fitted-scroll-edge]')).toHaveCount(2)
  const scroller = dialog.locator('.clr-scroll-region__scroller')
  await expect.poll(() => scroller.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await expect(save).toBeInViewport({ ratio: 1 })
  const bounds = await save.boundingBox()
  for (const bad of ['0', '1.2']) {
    await sets.fill(bad)
    await save.tap()
    await expect(dialog.getByRole('alert')).toContainText(/sets/i)
    await expect(dialog.getByRole('alert')).toBeFocused()
    await expect(sets).toHaveValue(bad)
    expect(await save.boundingBox()).toEqual(bounds)
  }
  expect(data.requests).toHaveLength(0)
  await sets.fill('3')
  await save.tap()
  await expect(dialog.getByRole('alert')).toContainText(/try again/i)
  await expect(sets).toHaveValue('3')
  data.status = 200
  await save.tap()
  await expect(logLift(page)).toBeFocused()
  expect(data.requests[0]).toEqual(data.requests[1])
  expect(data.heads[1].actual.observations).toMatchObject({ effort: 'about_right', movements: [
    { exerciseId: 'bench-press', sets: 3, load: 100, basis: 'total', prescribed: { text: '5', assumed: true } },
    { exerciseId: 'dead-bugs', sets: 2, prescribed: { text: '6–8 per side', assumed: true } },
    { exerciseId: 'front-squat', sets: 1 },
  ] })
  expect(data.heads[1].actual.observations.movements![1]).not.toHaveProperty('load')
  await page.reload()
  await logLift(page).tap()
  await expect(sets).toHaveValue('3')
  await expect(sets).toHaveAttribute('placeholder', '5')
  await expect(effort).toBeChecked()
  await expect(dialog.getByLabel('Front squat sets')).toHaveValue('1')
  await dialog.getByRole('button', { name: /Other movements/ }).tap()
  await expect(dialog.getByLabel('Dead bug sets')).toHaveValue('2')
  const confirmed = data.heads[1].actual.observations.movements
  await dialog.getByRole('button', { name: /Clear effort/ }).tap()
  await dialog.getByLabel('Avg HR').fill('136')
  await save.tap()
  await expect(logLift(page)).toBeFocused()
  expect(data.heads[1].actual.observations).toEqual({ movements: confirmed, hr: 136 })
  expect(unexpected).toEqual([])
})

test('One scheduled lift reopens with three completed sets after sign-out, fresh sign-in and reload', async ({
  page, visit,
}) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  try {
    const owner = await provision(client, ids, 'hx16')
    const peer = await provision(client, ids, 'hx16')
    const now = Date.now()
    const [yesterday, date, race] = [-1, 0, 1].map(n => new Date(now + n * 86400000).toISOString().slice(0, 10))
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
    const generations: string[] = []
    page.on('request', request => {
      if (request.url().includes('/functions/v1/generate')) generations.push('generate')
    })
    await visit('/welcome')
    await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify(value)), owner)
    await visit(path + date)
    await expect(logLift(page)).toBeDisabled()
    await liftCheck(page).tap()
    await expect(logLift(page)).toBeEnabled()
    await expect(logRun(page)).toBeDisabled()
    const [before] = await rows(owner.accessToken)
    expect(before.actual.observations).toEqual({})
    await logLift(page).tap()
    const dialog = page.getByRole('dialog', { name: /Workout log/i })
    await expect(dialog.locator('input[type=file]')).toHaveCount(0)
    const save = dialog.getByRole('button', { name: 'Save details' })
    await dialog.getByLabel('Avg HR').fill('137')
    await save.tap()
    await expect(logLift(page)).toBeFocused()
    expect((await rows(owner.accessToken))[0].actual.observations).toEqual({ hr: 137 })
    await logLift(page).tap()
    await expect(dialog.getByLabel('Avg HR')).toHaveValue('137')
    const performed = dialog.getByRole('button', { name: /Performed on/ })
    await performed.tap()
    await dialog.getByRole('group', { name: 'Calendar picker' }).getByRole('button', { pressed: true }).press('ArrowLeft')
    await page.keyboard.press('Enter')
    await expect(performed).toBeFocused()
    const dateLabel = await performed.getAttribute('aria-label')
    const sets = dialog.getByLabel('Barbell bench press sets')
    await expect(sets).toHaveAttribute('placeholder', '5')
    await expect(sets).toHaveValue('')
    await dialog.getByLabel('Time', { exact: true }).fill('25:00')
    await dialog.getByLabel('Barbell bench press weight unit').selectOption('kg')
    await dialog.getByLabel('Barbell bench press weight', { exact: true }).fill('20')
    await sets.fill('3')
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
    expect(await rows(accessToken)).toMatchObject([{
      id: before.id, revision: 3, planned: before.planned, component_id: 'lift',
      actual: { date: yesterday, recipe: { plannedMinutes: 60, contentRevision: effectiveStrengthRevision },
        observations: { elapsedSeconds: 1500, hr: 137, movements: [
          { exerciseId: 'bench-press', sets: 3, load: 20, unit: 'kg', prescribed: { text: '5', assumed: true } },
        ] } },
    }])
    await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify(value)),
      { user: owner.user, accessToken, refreshToken, expiresAt: Date.now() + 1800000 })
    await visit(path + date)
    await page.reload()
    await expect(liftCheck(page)).toBeChecked()
    await logLift(page).tap()
    await expect(performed).toHaveAttribute('aria-label', dateLabel!)
    await expect(dialog.getByLabel('Avg HR')).toHaveValue('137')
    await expect(dialog.getByLabel('Time', { exact: true })).toHaveValue('25:00')
    await expect(sets).toHaveValue('3')
    await expect(sets).toHaveAttribute('placeholder', '5')
    await expect(dialog.getByText('5 reps', { exact: true })).toBeVisible()
    expect(generations).toEqual([])
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})

test('Manual lift keeps legacy loads and current rows distinct on stale correction and in history', async ({
  page, baseURL, visit,
}) => {
  const data = await local(page, baseURL!)
  const legacy = { exercise: 'Bench press', load: 15, unit: 'kg' } as const
  data.heads.push({
    ...data.heads[0], id: randomUUID(), component_id: strength.id,
    actual: { title: strength.title, date: dateKey, modality: 'strength', observations: { loads: [legacy] } },
    planned: { date: dateKey, source: 'planned', contentRevision: revision, component: {
      ...strength, instructions: [...strength.instructions],
    }, contentId: strength.strengthId, doseOverrides: strength.doseOverrides },
  })
  await visit(path + dateKey)
  await logLift(page).tap()
  const dialog = page.getByRole('dialog', { name: /Workout log/i })
  const sets = dialog.getByLabel('Barbell bench press sets')
  const save = dialog.getByRole('button', { name: 'Save details' })
  await expect(sets).toHaveAttribute('placeholder', '1')
  await expect(dialog.getByLabel('Barbell bench press weight', { exact: true })).toHaveValue('')
  await sets.fill('3')
  data.status = 409
  data.heads[1].revision++
  data.heads[1].actual.observations.hr = 135
  await save.tap()
  await expect(dialog.getByRole('alert')).toContainText(/record changed/i)
  await expect(dialog.getByLabel('Avg HR')).toHaveValue('135')
  await expect(sets).toHaveValue('3')
  await dialog.getByRole('button', { name: 'Use my draft' }).tap()
  data.status = 200
  await save.tap()
  await expect(logLift(page)).toBeFocused()
  expect(data.heads[1].actual.observations).toEqual({
    hr: 135, loads: [legacy], movements: [{ exerciseId: 'bench-press', equipment: 'barbell, bench',
      exercise: 'Barbell bench press', sets: 3, prescribed: { text: '5', assumed: true } }],
  })
  expect(data.heads[1].actual.recipe).toBeUndefined()
  await visit('/hyrox?tab=progress&view=week&date=' + dateKey)
  await page.getByRole('button', { name: 'Workout history' }).tap()
  const history = page.getByRole('region', { name: 'Workout history' })
  for (const text of ['Bench press · 15 kg', 'Barbell bench press · 3 sets', 'Counts toward Upper push · ' + dateKey]) {
    await expect(history.getByText(text, { exact: true })).toHaveCount(1)
  }
})

test('Manual lift edits HR alone on an archived prescription without inventing an exercise ID', async ({
  page, baseURL, visit,
}) => {
  const data = await local(page, baseURL!)
  data.status = 200
  data.heads.push({
    ...data.heads[0], id: randomUUID(), component_id: strength.id,
    actual: { title: strength.title, date: dateKey, modality: 'strength', observations: {} },
    planned: { date: dateKey, source: 'planned', contentRevision: 'draft-2026-12-21-catalog', component: {
      ...strength, instructions: [...strength.instructions],
    }, contentId: strength.strengthId, doseOverrides: strength.doseOverrides },
  })
  await visit(path + dateKey)
  await logLift(page).tap()
  const dialog = page.getByRole('dialog', { name: /Workout log/i })
  await expect(dialog.getByText('Barbell floor press')).toBeVisible()
  await expect(dialog.getByText('1 × 5')).toBeVisible()
  await expect(dialog.getByLabel('Barbell bench press sets')).toHaveCount(0)
  await dialog.getByLabel('Avg HR').fill('121')
  await dialog.getByRole('button', { name: 'Save details' }).tap()
  await expect(logLift(page)).toBeFocused()
  expect(data.heads[1].actual.observations).toEqual({ hr: 121 })
  expect(data.heads[1].actual.recipe).toBeUndefined()
})
