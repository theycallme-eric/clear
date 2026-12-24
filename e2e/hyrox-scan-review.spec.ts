import { spawn } from 'node:child_process'
import type { Page } from '@playwright/test'
import { LOCAL_BASE_URL, readE2eEnv } from '../scripts/e2e/env.mjs'
import { hyroxActivitySchema } from '../src/state/schemas'
import { addDays } from '../src/ui/hyrox/flexible-plan-model'
import { expect, test } from './fixtures'
import { backend } from './support/backend'
import { both, dateKey, local, logRun, path, provision, runCheck } from './support/hyrox-details'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

const progress = '/hyrox?tab=progress'
const form = (page: Page) => page.getByRole('dialog')
const add = (page: Page) => page.getByRole('button', { name: 'Add past activity', exact: true })
const button = (page: Page, name: string) => form(page).getByRole('button', { name, exact: true })
const hr = (page: Page) => form(page).getByLabel('Avg HR', { exact: true })
const file = (page: Page) => form(page).locator('input[type=file]')
const apply = (page: Page) => button(page, 'Apply suggestions')
const previous = (page: Page) => page.getByRole('button', { name: 'Review or edit previous workouts' })
const edit = (page: Page, title: string) => page.getByRole('button', { name: 'Edit ' + title + ' on ' })

const screenshotDate = (page: Page) => form(page).getByRole('checkbox', { name: /Use screenshot date/ })
const performed = (page: Page) => form(page).getByRole('button', { name: /^Performed on,/ })

async function manualEntry(page: Page, visit: (path: string) => Promise<void>, origin: string, enabled: boolean) {
  const data = await local(page, origin)
  data.status = 200
  let scans = 0
  page.on('worker', () => scans++)
  page.on('request', r => { if (r.url().includes('/ocr/')) scans++ })
  await visit(origin + path + dateKey)
  await logRun(page).tap()
  await expect(file(page)).toHaveCount(enabled ? 1 : 0)
  await expect(form(page).getByText(/upload screenshot/i)).toHaveCount(enabled ? 1 : 0)
  await hr(page).fill('141')
  await button(page, 'Save details').tap()
  await expect(form(page)).toHaveCount(0)
  expect(data.heads[0].actual.observations.hr).toBe(141)
  await visit(origin + progress)
  await add(page).tap()
  await expect(file(page)).toHaveCount(enabled ? 1 : 0)
  await button(page, 'Strength').tap()
  await expect(file(page)).toHaveCount(0)
  await hr(page).fill('128')
  await expect(hr(page)).toHaveValue('128')
  expect(scans).toBe(0)
}

test('Ordinary app supports manual entry without starting the reader', async ({ page, visit, baseURL }) => {
  await manualEntry(page, visit, new URL(baseURL!).origin, true)
})

// Exercise the rollback build on a separate loopback server.
if (!readE2eEnv().usesExternalTarget) test.describe('Reader disabled', () => {
  let origin: string
  let close: () => Promise<void>
  // eslint-disable-next-line no-empty-pattern
  test.beforeAll(async ({}, info) => {
    const project = backend.available ? backend.publicProject() : {
      url: 'https://synthetic-crt-field.supabase.invalid', anonKey: 'synthetic-crt-field-public-placeholder',
    }
    const port = 5860 + info.parallelIndex
    origin = LOCAL_BASE_URL.replace(':5173', ':' + port)
    const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(port),
      '--strictPort', '--mode', 'run-reader-off'], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME,
        VITE_SUPABASE_URL: project.url, VITE_SUPABASE_ANON_KEY: project.anonKey },
      stdio: 'ignore',
    })
    const closed = new Promise<void>(resolve => server.once('exit', () => resolve()))
    close = async () => { server.kill(); await closed }
    await expect.poll(async () => (await fetch(origin).catch(() => null))?.ok, { timeout: 20000 }).toBe(true)
    expect(server.exitCode).toBeNull()
  })
  test.afterAll(async () => { await close?.() })

  test('Off switch keeps manual run and lift logging with no reader requests', async ({ page, visit }) => {
    await manualEntry(page, visit, origin, false)
  })
})

// Exercise the ordinary app. Keep synthetic uploads on the local server only.
if (!readE2eEnv().usesExternalTarget) test.describe('Private run reader', () => {
  test.describe.configure({ mode: 'default', timeout: 60_000 })
  const origin = LOCAL_BASE_URL

  // Watch the whole journey, including failure, Save, navigation and retry.
  // Record only a count. No request body, filename or error value is attached.
  let leaks = 0
  test.beforeEach(async ({ page }) => {
    leaks = 0
    const marker = /privatequartz|outdoor run|data:image|iVBORw0KGgo|\/9j\/|average cadence:|image\/(?:png|jpeg)/i
    const inspect = (value: string) => { if (marker.test(value)) leaks++ }
    page.on('console', msg => inspect(msg.text()))
    page.on('pageerror', error => inspect(error.message))
    page.on('websocket', socket => socket.on('framesent', ({ payload }) => inspect(String(payload))))
    page.context().on('request', req => {
      inspect(req.url())
      inspect(req.postData() ?? '')
      inspect(req.headers()['content-type'] ?? '')
      if (/sentry|posthog|analytics|telemetry|replay|logrocket|fullstory/i.test(new URL(req.url()).pathname)) leaks++
    })
  })
  test.afterEach(async ({ page }) => {
    expect(leaks).toBe(0)
    if (page.url() !== 'about:blank') await checkStorage(page)
  })

  test('Day, reopened plan and Previous workouts review before correcting the same run', async ({
    page, visit, checkA11y,
  }) => {
    const data = await local(page, origin)
    const [row] = data.heads
    const planned = structuredClone(row.planned)
    await page.setViewportSize({ width: 320, height: 490 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await visit(origin + path + dateKey)
    const mobile = await page.context().newCDPSession(page)
    await mobile.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 16, bottom: 24 } })
    await page.addStyleTag({ content: ':root { font-size: 125% !important; }' })
    await logRun(page).press('Enter')
    await hr(page).fill('153')
    await form(page).getByLabel('Activity note').fill('Manual')
    await scanAndDiscard(page, 'jpeg')
    await scan(page, 'png')
    await expect(screenshotDate(page)).not.toBeChecked()
    await expect(hr(page)).toHaveValue('153')
    await expect(form(page).getByText(/Linked session.*2023-12-26/)).toBeVisible()
    await screenshotDate(page).check()
    await expect(apply(page)).toBeDisabled()
    const choice = form(page).getByLabel('Choose average heart rate')
    await choice.selectOption('use')
    await expect(apply(page)).toBeEnabled()
    await hr(page).fill('154')
    await expect(apply(page)).toBeDisabled()
    await choice.selectOption('keep')
    await page.setViewportSize({ width: 320, height: 360 })
    await apply(page).focus()
    await expect.poll(() => form(page).evaluate(el => {
      const rect = el.getBoundingClientRect()
      const scroller = el.querySelector('.clr-scroll-region__scroller')!
      return rect.top >= 16 && rect.bottom <= innerHeight - 24 &&
        scroller.scrollTop > 0 && scroller.scrollWidth <= scroller.clientWidth + 1
    })).toBe(true)
    await checkA11y()
    await apply(page).press('Enter')
    await expect(hr(page)).toHaveValue('154')
    await expect(form(page).getByLabel('Time', { exact: true })).toHaveValue('25:10')
    expect(data.requests).toHaveLength(0)
    data.status = 409
    row.revision++
    row.actual.observations.hr = 129
    await button(page, 'Save details').tap()
    await expect(form(page).getByRole('alert')).toContainText('hr 129')
    await expect(button(page, 'Save details')).toBeDisabled()
    await button(page, 'Use my draft').tap()
    data.status = 200
    await button(page, 'Save details').tap()
    await expect(logRun(page)).toBeFocused()
    expect(row).toMatchObject({ planned, revision: 3, actual: { date: '2023-12-24' } })
    expect(row.actual.observations).toEqual({ ...metrics, purpose: 'speed', hr: 154, note: 'Manual' })
    await page.reload()
    await logRun(page).tap()
    await expect(hr(page)).toHaveValue('154')
    await scanAndDiscard(page, 'png')
    await scan(page, 'jpeg')
    await expect(screenshotDate(page)).toHaveCount(0)
    await form(page).getByLabel('Choose average heart rate').selectOption('use')
    await apply(page).tap()
    await button(page, 'Save details').tap()
    await expect(form(page)).toHaveCount(0)
    await visit(origin + progress)
    await previous(page).tap()
    await edit(page, 'Track session').tap()
    await expect(hr(page)).toHaveValue('145')
    await scanAndDiscard(page, 'jpeg')
    await scan(page, 'png')
    await apply(page).tap()
    await hr(page).fill('155')
    await button(page, 'Save details').tap()
    await expect(form(page)).toHaveCount(0)
    expect(data.heads).toHaveLength(1)
    expect(row).toMatchObject({ planned, revision: 5 })
    expect(row.actual.observations).toEqual({ ...metrics, purpose: 'speed', hr: 155, note: 'Manual' })
  })

  test('Failure, timeout, cancellation, navigation and a switch to Strength preserve manual drafts', async ({
    page, visit,
  }) => {
    const data = await local(page, origin)
    await visit(origin + progress)
    await add(page).tap()
    await hr(page).fill('152')
    const status = form(page).getByRole('status')
    await file(page).setInputFiles({ name: 'bad.gif', mimeType: 'image/gif', buffer: Buffer.from('bad') })
    await expect(status).toContainText('PNG or JPEG')
    await choose(page, 'png', 'blank')
    await expect(status).toContainText('No run measurements')
    await choose(page, 'jpeg', 'wrong')
    await expect(status).toContainText('another activity')
    await page.route('**/ocr/v7/reader.js', route => route.abort())
    await choose(page)
    await expect(status).toContainText('unavailable')
    await page.unroute('**/ocr/v7/reader.js')
    await page.route('**/ocr/v7/reader.js', route => route.fulfill({ contentType: 'text/javascript',
      body: 'onmessage = () => {}' }))
    await page.clock.install()
    for (const action of ['timeout', 'cancel', 'navigate', 'switch']) {
      const worker = page.waitForEvent('worker')
      await choose(page)
      const closed = (await worker).waitForEvent('close')
      await expect(status).toContainText('Reading')
      await expect(hr(page)).toHaveValue('152')
      if (action === 'timeout') {
        await page.clock.fastForward(61_000)
        await expect(status).toContainText('unavailable')
      } else if (action === 'cancel') await button(page, 'Cancel reading').tap()
      else if (action === 'navigate') await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide')))
      else await button(page, 'Strength').tap()
      await closed
    }
    await expect(file(page)).toHaveCount(0)
    await expect(form(page).getByText(/scan|reading|upload|suggestions/i)).toHaveCount(0)
    await expect(hr(page)).toHaveValue('')
    await expect(form(page).getByLabel('Time', { exact: true })).toHaveValue('')
    await hr(page).fill('120')
    await button(page, 'Run').tap()
    await expect(hr(page)).toHaveValue('152')
    await button(page, 'Strength').tap()
    await expect(hr(page)).toHaveValue('120')
    expect(data.requests).toHaveLength(0)
  })

  test('Protected reader accepts only the local language asset and reads small paired rows', async ({ page, visit }) => {
    const data = await past(page, origin)
    await visit(origin + progress)
    await add(page).tap()
    const language = origin + '/ocr/v7/eng.traineddata.gz'
    let denied = 0
    let redirects = 0
    let granted = 0
    await page.route(origin + '/reader-sign-in', route => { redirects++; return route.abort() })
    await page.route(language, async route => {
      const req = route.request()
      if (await req.headerValue('cookie') !== 'reader_test=synthetic') {
        denied++
        return route.fulfill({ status: 302, headers: { Location: '/reader-sign-in' } })
      }
      expect(req.method()).toBe('GET')
      expect(req.postData()).toBeNull()
      expect(await req.headerValue('referer')).toBeNull()
      granted++
      await route.continue()
    })
    await choose(page)
    await expect(form(page).getByRole('status')).toContainText('unavailable')
    expect(denied).toBe(1)
    expect(redirects).toBe(0)
    await page.context().addCookies([{ name: 'reader_test', value: 'synthetic', httpOnly: true, url: language }])
    for (const format of ['jpeg', 'png']) {
      await scan(page, format, 'paired')
      await expect(screenshotDate(page)).toHaveCount(0)
      await apply(page).tap()
      await expect(performed(page)).toHaveAccessibleName(/Dec 25/)
      await form(page).getByLabel('Run type').selectOption('tempo')
      await expect(form(page).getByRole('status')).toContainText('Suggestions applied.')
      for (const [label, value] of [['Time', '25:10'], ['Distance', '5'], ['Avg cadence', '172'],
        ['Avg pace', '5:02'], ['Avg HR', '145']]) {
        await expect(form(page).getByLabel(label, { exact: true })).toHaveValue(value)
      }
      await button(page, 'Cancel').tap()
      await expect(form(page)).toHaveCount(0)
      await add(page).tap()
    }
    expect(granted).toBe(2)
    expect(data.requests).toHaveLength(0)
  })

  test('Past run can discard, revise purpose and exclude a suggested value before Save', async ({ page, visit }) => {
    const data = await past(page, origin)
    await visit(origin + progress)
    await add(page).tap()
    const type = form(page).getByLabel('Run type', { exact: true })
    await type.selectOption('easy')
    await hr(page).fill('151')
    await scan(page, 'png')
    await button(page, 'Discard suggestions').tap()
    await expect(button(page, 'Upload screenshot')).toBeFocused()
    await expect(hr(page)).toHaveValue('151')
    await expect(form(page).getByLabel('Time', { exact: true })).toHaveValue('')
    await scan(page, 'jpeg')
    await screenshotDate(page).check()
    await form(page).getByLabel('Choose average heart rate').selectOption('keep')
    await form(page).getByRole('checkbox', { name: /Use average cadence/ }).uncheck()
    await type.selectOption('long')
    await expect(apply(page)).toBeEnabled()
    await apply(page).tap()
    expect(data.requests).toHaveLength(0)
    await button(page, 'Save activity').tap()
    await expect(form(page)).toHaveCount(0)
    expect(data.requests).toHaveLength(1)
    expect(data.heads[0].actual).toEqual({ title: 'Long run', modality: 'run', date: '2023-12-24',
      observations: { elapsedSeconds: 1510, distance: 5, distanceUnit: 'km', paceSeconds: 302,
        paceUnit: 'km', purpose: 'long', hr: 151 } })
    await page.reload()
    await previous(page).tap()
    await edit(page, 'Long run').tap()
    await expect(hr(page)).toHaveValue('151')
    await expect(form(page).getByLabel('Avg cadence')).toHaveValue('')
  })

  test('Past scan leaves manual Strength independent through Save and correction', async ({ page, visit }) => {
    const data = await past(page, origin)
    await visit(origin + progress)
    await add(page).tap()
    await scan(page, 'jpeg')
    await screenshotDate(page).check()
    await expect(apply(page)).toBeEnabled()
    await apply(page).tap()
    await expect(performed(page)).toHaveAccessibleName(/Dec 24/)
    await expect(form(page).getByLabel('Run type')).toHaveValue('')
    await expect(form(page).getByRole('status')).toContainText('Choose a run type to save.')
    await button(page, 'Save activity').tap()
    await expect(form(page).getByRole('alert')).toContainText('Choose a run type.')
    expect(data.requests).toHaveLength(0)
    await form(page).getByLabel('Run type').selectOption('tempo')
    await expect(form(page).getByRole('status')).toHaveCount(0)
    await expect(hr(page)).toHaveValue('145')
    let requests = 0
    page.on('worker', () => requests++)
    await page.route('**/ocr/**', route => { requests++; return route.abort() })
    await button(page, 'Strength').tap()
    await expect(file(page)).toHaveCount(0)
    await expect(hr(page)).toHaveValue('')
    await expect(form(page).getByLabel('Time', { exact: true })).toHaveValue('')
    await expect(form(page).getByRole('button', { name: /^Performed on,/ })).toHaveAccessibleName(/Dec 25/)
    await hr(page).fill('119')
    await button(page, 'Save activity').tap()
    await expect(form(page)).toHaveCount(0)
    await previous(page).tap()
    await edit(page, 'Strength workout').tap()
    await expect(file(page)).toHaveCount(0)
    await hr(page).fill('120')
    await button(page, 'Save details').tap()
    await expect(form(page)).toHaveCount(0)
    expect(data.heads).toHaveLength(1)
    expect(data.heads[0].actual).toEqual({ title: 'Strength workout', date: '2023-12-25',
      modality: 'strength', observations: { hr: 120 } })
    expect(requests).toBe(0)
  })

  test('Hosted past run replays one reviewed mutation and reopens privately after sign-in', async ({ page, visit }) => {
    test.skip(!backend.available, backend.reason)
    test.setTimeout(120_000)
    const client = backend.client()
    const ids: string[] = []
    try {
      const owner = await provision(client, ids, 'hx25')
      const peer = await provision(client, ids, 'hx25')
      const today = new Date().toISOString().slice(0, 10)
      expect((await client.insertAs('hyrox_tracks', { activation_date: today, time_zone: 'UTC',
        plan: both(today, addDays(today, 1)) }, owner.accessToken)).status).toBe(201)
      await visit(origin + '/welcome')
      await page.evaluate(s => localStorage.setItem('clear.auth.session', JSON.stringify(s)), owner)
      await visit(origin + path + today)
      await runCheck(page).tap()
      await expect(runCheck(page)).toBeChecked()
      await logRun(page).tap()
      await scan(page, 'png')
      await expect(screenshotDate(page)).not.toBeChecked()
      await apply(page).tap()
      await button(page, 'Save details').tap()
      await expect(form(page)).toHaveCount(0)
      await visit(origin + progress)
      await add(page).tap()
      await scan(page, 'jpeg')
      await screenshotDate(page).check()
      await form(page).getByLabel('Run type').selectOption('tempo')
      await apply(page).tap()
      const attempts: unknown[] = []
      await page.route('**/rest/v1/rpc/mutate_hyrox_activity*', async route => {
        if (route.request().method() !== 'POST') return route.fallback()
        attempts.push(route.request().postDataJSON().p_request)
        if (attempts.length > 1) return route.fallback()
        const response = await route.fetch()
        expect(response.ok()).toBe(true)
        await route.fulfill({ response, status: 503, json: {} })
      })
      await button(page, 'Save activity').tap()
      await button(page, 'Retry save').tap()
      await expect(form(page)).toHaveCount(0)
      expect(attempts).toHaveLength(2)
      expect(attempts[0]).toEqual(attempts[1])
      const filter = { user_id: 'eq.' + owner.user.id }
      expect((await client.selectAs('hyrox_activities', filter, peer.accessToken)).body).toEqual([])
      await visit(origin + '/settings')
      await page.getByRole('button', { name: 'Sign out', exact: true }).tap()
      await expect(page).toHaveURL(origin + '/welcome')
      await visit(origin + progress)
      await expect(page).toHaveURL(origin + '/welcome')
      await expect(file(page)).toHaveCount(0)
      const { accessToken, refreshToken, userId } = await client.mintSession(owner.user.email)
      expect(userId).toBe(owner.user.id)
      await page.evaluate(s => localStorage.setItem('clear.auth.session', JSON.stringify(s)),
        { user: owner.user, accessToken, refreshToken, expiresAt: Date.now() + 1800000 })
      await visit(origin + progress)
      await previous(page).tap()
      await edit(page, 'Tempo run').tap()
      await expect(hr(page)).toHaveValue('145')
      const rows = hyroxActivitySchema.array().parse((await client.selectAs('hyrox_activities', filter, accessToken)).body)
      expect(rows).toHaveLength(2)
      expect(rows.find(row => !row.planned)?.actual).toEqual({ title: 'Tempo run', modality: 'run',
        date: '2023-12-24', observations: { ...metrics, purpose: 'tempo' } })
      expect(rows.find(row => row.component_id === 'run')?.actual).toMatchObject({
        date: today, observations: { ...metrics, purpose: 'speed' } })
    } finally {
      await Promise.all(ids.map(id => client.deleteUser(id)))
    }
  })
})

async function past(page: Page, origin: string) {
  const data = await local(page, origin)
  data.status = 200
  data.heads.length = 0
  await page.route('**/rest/v1/rpc/mutate_hyrox_activity*', async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    const intent = route.request().postDataJSON().p_request
    if (intent.action !== 'record') return route.fallback()
    data.requests.push(intent)
    data.heads.push({ id: intent.id, user_id: data.track.user_id, track_id: null, component_id: null,
      planned: null, actual: intent.actual, revision: 1, voided: false })
    await route.fulfill({ headers: { 'access-control-allow-origin': '*' },
      json: { mutationId: intent.mutationId, replayed: false } })
  })
  return data
}

const metrics = { elapsedSeconds: 1510, distance: 5, distanceUnit: 'km', cadenceSpm: 172,
  paceSeconds: 302, paceUnit: 'km', hr: 145 }

// Generate only in memory, without sending pixels or recognition output to the test runner.
async function choose(page: Page, format = 'png', kind = 'run') {
  await file(page).evaluate(async (input: HTMLInputElement, { format, kind }) => {
    const canvas = kind === 'paired' ? new OffscreenCanvas(600, 1100) : new OffscreenCanvas(960, 760)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = 'black'
    ctx.font = '48px Arial'
    if (kind === 'paired') {
      ctx.font = '32px Arial'
      const rows = [['Outdoor Run'], ['Workout Details'], ['Workout Time', 'Distance'],
        ['25:10', '5 km'], ['Active Calories', 'Total Calories'], ['221 CAL', '269 CAL'],
        ['Avg. Cadence', 'Avg. Pace'], ['172 SPM', '5:02 / km'], ['Avg. Heart Rate'], ['145 BPM'],
        ['Splits'], ['PRIVATEQUARTZ']]
      rows.forEach((row, i) => row.forEach((cell, j) => ctx.fillText(cell, 25 + j * 295, 65 + i * 83)))
    } else if (kind !== 'blank') {
      const lines = [kind === 'wrong' ? 'Cycling' : 'Outdoor Run', 'Date: 2023-12-24',
        'Workout Time: 25:10', 'Distance: 5 km', 'Average Cadence: 172 spm',
        'Average Pace: 5:02 / km', 'Average Heart Rate: 145 bpm', 'PRIVATEQUARTZ']
      lines.forEach((line, i) => ctx.fillText(line, 36, 70 + i * 88))
    }
    const type = 'image/' + format
    const transfer = new DataTransfer()
    transfer.items.add(new File([await canvas.convertToBlob({ type })], 'privatequartz.' + format, { type }))
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, { format, kind })
  await expect(file(page)).toHaveValue('')
}

async function scanAndDiscard(page: Page, format: string) {
  await scan(page, format)
  await button(page, 'Discard suggestions').tap()
}

async function scan(page: Page, format: string, kind = 'run') {
  const activity = { unexpected: [] as string[], errors: 0, workers: 0, stopped: 0, requests: 0 }
  page.on('pageerror', () => activity.errors++)
  page.on('worker', worker => {
    activity.workers++
    worker.on('close', () => activity.stopped++)
  })
  let reading = true
  page.on('request', req => {
    const url = new URL(req.url())
    if (!reading) return
    if (url.origin !== locationOrigin || req.method() !== 'GET' || url.search || req.postDataBuffer() !== null ||
        !/^\/ocr\/v7\/(reader\.js|worker\.min\.js|tesseract-core-lstm\.wasm\.js|eng\.traineddata\.gz)$/.test(url.pathname)) {
      // Keep the failure diagnosable without storing URLs or payloads.
      activity.unexpected.push((url.origin === locationOrigin ? 'local ' : 'external ') + req.resourceType())
    }
    activity.requests++
  })
  const locationOrigin = new URL(page.url()).origin
  await expect(button(page, 'Upload screenshot')).toBeVisible()
  await choose(page, format, kind)
  await expect(apply(page)).toBeVisible({ timeout: 20000 })
  reading = false
  await expect(form(page).getByRole('checkbox', { name: /Confirm (date|run type)/ })).toHaveCount(0)
  await expect.poll(() => activity.stopped).toBe(1)
  expect(activity).toEqual({ unexpected: [], errors: 0, workers: 1, stopped: 1, requests: 4 })
  await checkStorage(page)
}

async function checkStorage(page: Page) {
  expect(await page.evaluate(async () => ({
    privateData: /privatequartz|outdoor run|data:image|average cadence:/i.test(
      JSON.stringify([localStorage, sessionStorage]) + document.body.innerText),
    databases: (await indexedDB.databases()).length, caches: (await caches.keys()).length,
  }))).toEqual({ privateData: false, databases: 0, caches: 0 })
}
