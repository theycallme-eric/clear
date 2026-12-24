import { hyroxActivitySchema } from '../src/state/schemas'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { both, dateKey, local, logLift, logRun, path, provision, runCheck } from './support/hyrox-details'

test('Manual run keeps credit on Cancel, retains invalid drafts and retries one correction', async ({
  page, visit, baseURL, checkA11y,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 320, height: 490 })
  const data = await local(page, baseURL!)
  await visit(path + dateKey)
  const mobile = await page.context().newCDPSession(page)
  await mobile.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 16, bottom: 24 } })
  await page.addStyleTag({ content: ':root { font-size: 125% !important; }' })
  await logRun(page).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Log run' })
  const save = dialog.getByRole('button', { name: 'Save details' })
  const time = dialog.getByLabel('Time', { exact: true })
  const cadence = dialog.getByLabel('Avg cadence')
  const distance = dialog.getByLabel('Distance', { exact: true })
  const pace = dialog.getByLabel('Avg pace')
  await time.fill('31:10')
  await dialog.getByRole('button', { name: 'Cancel' }).tap()
  await expect(logRun(page)).toBeFocused()
  await expect(runCheck(page)).toBeChecked()
  await logRun(page).tap()
  await expect(time).toHaveValue('')
  await expect(dialog.getByLabel('Run type')).toHaveValue('speed')
  await checkA11y()
  await page.setViewportSize({ width: 320, height: 360 })
  await expect.poll(() => dialog.evaluate(el => {
    const rect = el.getBoundingClientRect()
    return rect.top >= 16 && rect.bottom <= window.innerHeight - 24
  })).toBe(true)
  await expect(save).toBeInViewport({ ratio: 1 })
  await expect.poll(() => dialog.locator('.clr-scroll-region__scroller').evaluate(el =>
    el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  for (const [input, invalid, message] of [
    [time, '12:60', /mm:ss/], [dialog.getByLabel('Avg HR'), '251', /bpm/],
    [cadence, '1.5', /cadence/], [distance, '-1', /distance/], [pace, '5:61', /pace/],
  ] as const) {
    await input.fill(invalid)
    await save.tap()
    await expect(dialog.getByRole('alert')).toContainText(message)
    await expect(dialog.getByRole('alert')).toBeFocused()
    await expect(input).toHaveValue(invalid)
    await input.clear()
  }
  expect(data.requests).toHaveLength(0)
  await time.fill('1:02:30')
  await distance.fill('5')
  await dialog.getByRole('group', { name: 'Distance unit' }).getByText('mi').tap()
  await expect(dialog.getByText(/Calculated pace 12:30 \/ mi/)).toBeVisible()
  await cadence.fill('175')
  await save.tap()
  await expect(dialog.getByRole('alert')).toContainText(/try again/i)
  await expect(cadence).toHaveValue('175')
  data.status = 200
  await save.tap()
  await expect(logRun(page)).toBeFocused()
  expect(data.requests[1]).toEqual(data.requests[0])
  expect(data.heads[0].actual.observations).toEqual({
    elapsedSeconds: 3750, distance: 5, distanceUnit: 'mi', cadenceSpm: 175, purpose: 'speed',
  })
  await page.reload()
  await logRun(page).tap()
  await expect(pace).toHaveValue('')
  await expect(dialog.getByText(/Calculated pace 12:30 \/ mi/)).toBeVisible()
  await cadence.clear()
  await save.tap()
  await expect(logRun(page)).toBeFocused()
  expect(data.requests[2]).toMatchObject({ actual: { summaryVersion: 2 } })
  expect(data.heads[0].actual.observations).not.toHaveProperty('cadenceSpm')
})

test('One scheduled run reopens with all five values after sign-out, fresh sign-in and reload', async ({
  page, visit,
}) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const client = backend.client()
  const ids: string[] = []
  try {
    const owner = await provision(client, ids)
    const peer = await provision(client, ids)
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
    await expect(logRun(page)).toBeDisabled()
    await runCheck(page).tap()
    await expect(logRun(page)).toBeEnabled()
    await expect(logLift(page)).toBeDisabled()
    const [before] = await rows(owner.accessToken)
    expect(before.actual.observations).toEqual({})
    await logRun(page).tap()
    const dialog = page.getByRole('dialog', { name: 'Log run' })
    await expect(dialog.locator('input[type=file]')).toHaveCount(0)
    const performed = dialog.getByRole('button', { name: /Performed on/ })
    await performed.tap()
    await dialog.getByRole('group', { name: 'Calendar picker' }).getByRole('button', { pressed: true }).press('ArrowLeft')
    await page.keyboard.press('Enter')
    await expect(performed).toBeFocused()
    const dateLabel = await performed.getAttribute('aria-label')
    const fields = [
      ['Time', '25:00'], ['Distance', '5'], ['Avg cadence', '170'], ['Avg pace', '5:12'], ['Avg HR', '144'],
    ]
    await dialog.getByLabel('Run type').selectOption('easy')
    for (const [label, value] of fields) await dialog.getByLabel(label, { exact: true }).fill(value)
    for (const name of ['Distance unit', 'Pace unit']) await dialog.getByRole('group', { name }).getByText('km').tap()
    await dialog.getByRole('button', { name: 'Save details' }).tap()
    await expect(logRun(page)).toBeFocused()
    expect(await rows(peer.accessToken)).toEqual([])
    await visit('/settings')
    await page.getByRole('button', { name: 'Sign out', exact: true }).tap()
    await expect(page).toHaveURL('/welcome')
    await visit(path + date)
    await expect(page).toHaveURL('/welcome')
    const { accessToken, refreshToken, userId } = await client.mintSession(owner.user.email)
    expect(userId).toBe(owner.user.id)
    expect(await rows(accessToken)).toMatchObject([{
      id: before.id, revision: 2, planned: before.planned, component_id: 'run',
      actual: { date: yesterday, observations: { purpose: 'easy', elapsedSeconds: 1500, distance: 5,
        distanceUnit: 'km', cadenceSpm: 170, paceSeconds: 312, paceUnit: 'km', hr: 144 } },
    }])
    await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify(value)),
      { user: owner.user, accessToken, refreshToken, expiresAt: Date.now() + 1800000 })
    await visit(path + date)
    await page.reload()
    await expect(runCheck(page)).toBeChecked()
    await logRun(page).tap()
    await expect(performed).toHaveAttribute('aria-label', dateLabel!)
    await expect(dialog.getByLabel('Run type')).toHaveValue('easy')
    for (const [label, value] of fields) await expect(dialog.getByLabel(label, { exact: true })).toHaveValue(value)
    for (const name of ['Distance unit', 'Pace unit']) {
      await expect(dialog.getByRole('group', { name }).getByText('km')).toHaveAttribute('aria-pressed', 'true')
    }
    await expect(dialog.getByText(/Calculated pace/)).toHaveCount(0)
    expect(generations).toEqual([])
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
