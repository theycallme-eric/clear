import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'

const start = '2024-03-01'
const raceDate = '2024-03-03'
const zone = 'Pacific/Kiritimati'
const contentRevision = 'draft-2026-12-21-bench'
const owner = '00000000-0000-4000-8000-000000000061'
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
const meter = (page: Page) => page.getByRole('progressbar', { name: /required sessions/i })

async function account(page: Page, baseURL: string, now = '2024-02-29T12:00:00Z') {
  await page.clock.setFixedTime(new Date(now))
  await syntheticApp(page, new URL(baseURL).origin, { skin: 'clear', effects: 'off' })
  const run = { kind: 'run', id: 'easy', title: 'Easy miles', purpose: 'easy', targetMinutes: 20 }
  const extra = { ...run, id: 'extra', optional: true }
  const race = { kind: 'workout', sessionKind: 'race', id: 'race' }
  const track = {
    id: randomUUID(), user_id: owner, time_zone: zone, activation_date: start, revision: 1, paused: false,
    plan: { version: 1, contentRevision, preparedForStartDate: '2024-02-29', lateEntryDates: [start], raceDate,
      days: [
        { date: '2024-02-29', components: [{ ...run, id: 'before', optional: false }] },
        { date: start, components: [run] },
        { date: '2024-03-02', components: [extra] },
        { date: raceDate, components: [race] },
      ] },
  }
  function credit(component: typeof run | typeof race, date: string) {
    return { id: randomUUID(), user_id: owner, track_id: track.id, revision: 1, voided: false,
      component_id: component.id, planned: { component, date, source: 'planned', contentRevision },
      actual: { title: component.id, modality: component.kind === 'run' ? 'run' : 'race', date, observations: {} } }
  }
  const data = { tracks: [track], heads: [credit(run, start)], extra: credit(extra, '2024-03-02'),
    race: credit(race, raceDate), failTrack: false, failActivity: false }
  await page.route(/\/rest\/v1\/hyrox_(tracks|activities)/, route => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fallback()
    expect(req.method()).toBe('GET')
    const tracks = req.url().includes('hyrox_tracks')
    const failed = tracks ? data.failTrack : data.failActivity
    return route.fulfill({ headers: { 'access-control-allow-origin': '*' },
      status: failed ? 503 : 200, json: failed ? {} : tracks ? data.tracks : data.heads })
  })
  return data
}

for (const short of [false, true]) {
  test('Overview keeps one scrolling card and tab focus at ' + (short ? 'short scaled' : 'normal') + ' phone size',
    async ({ page, baseURL, visit, checkA11y }) => {
      if (short) {
        await page.setViewportSize({ width: 320, height: 480 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
      }
      await account(page, baseURL!)
      await visit('/hyrox')
      if (short) await page.addStyleTag({ content: 'html{font-size:125%!important} main.clr-screen{--shell-inset-bottom:2rem}' })
      const content = page.getByRole('region', { name: 'HYROX content' })
      const title = content.getByRole('heading', { name: 'HYROX preparation' })
      await expect(content).toContainText('2 days to race')
      await expect(content.locator('time[datetime="' + raceDate + '"]').first()).toHaveText('Mar 3, 2024')
      await expect(content).not.toContainText(zone)
      await expect(meter(page)).toHaveAttribute('aria-valuenow', '1')
      const original = await title.elementHandle()
      const y = async () => (await title.boundingBox())!.y
      const top = await y()
      await content.evaluate(el => { el.scrollTop = 36 })
      await expect.poll(y).toBeCloseTo(top - 36, 0)
      async function selected(name: string) {
        await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true')
        await expect(tab(page, name)).toBeFocused()
        await expect(page.getByRole('tabpanel', { name })).toBeVisible()
        await expect.poll(() => content.evaluate(el => el.scrollTop)).toBe(36)
        expect(await original.evaluate(el => el.isConnected && !el.closest('[role=tabpanel]'))).toBe(true)
      }
      await tab(page, 'Workouts').tap()
      await selected('Workouts')
      await page.keyboard.press('ArrowRight')
      await selected('Progress')
      const progress = page.getByRole('tabpanel', { name: 'Progress' })
      await expect(progress).toContainText('Started · ' + start + ' · ' + zone)
      await page.keyboard.press('Tab')
      await expect(progress).toBeFocused()
      await expect.poll(() => content.evaluate(el => el.scrollTop)).toBe(36)
      await page.goBack()
      await selected('Workouts')
      await page.goBack()
      await selected('Plan')
      await page.goForward()
      await selected('Workouts')
      await expect(page.getByRole('tablist', { name: 'HYROX preparation' })).toBeVisible()
      expect(await content.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await checkA11y()
      await page.getByRole('button', { name: 'Track settings' }).tap()
      await expect(page.getByRole('button', { name: 'Race date, Sun, Mar 3, 2024', exact: true })).toBeVisible()
    })
}

test('A saved Day checkoff refreshes the existing summary without reload', async ({ page, visit, baseURL }) => {
  const data = await account(page, baseURL!)
  const [record] = data.heads.splice(0)
  await page.route('**/rest/v1/rpc/mutate_hyrox_activity', route => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fallback()
    const { p_request: request } = req.postDataJSON()
    expect(request).toMatchObject({ action: 'record', userId: owner, link: { componentId: 'easy', trackId: record.track_id } })
    data.heads.push({ ...record, id: request.id, actual: request.actual })
    return route.fulfill({ headers: { 'access-control-allow-origin': '*' },
      json: { mutationId: request.mutationId, replayed: false } })
  })
  await visit('/hyrox')
  await expect(meter(page)).toHaveAttribute('aria-valuenow', '0')
  await page.getByRole('button', { name: /Open .*Easy miles/ }).first().tap()
  const check = page.getByRole('checkbox', { name: 'Easy miles complete' })
  await check.tap()
  await expect(check).toBeChecked()
  await page.getByRole('button', { name: 'Back to HYROX' }).tap()
  await expect(meter(page)).toHaveAttribute('aria-valuenow', '1')
})

test('Required credit follows the projected plan, race, pause, undo and end', async ({ page, visit, baseURL }) => {
  const data = await account(page, baseURL!, '2024-03-03T09:55:00Z')
  data.heads.push(data.extra)
  data.tracks[0].paused = true
  await visit('/hyrox?tab=workouts')
  const bar = meter(page)
  await expect(page.getByText(/Track paused/)).toBeVisible()
  await expect(bar).toHaveAttribute('aria-valuemax', '2')
  await expect(bar).toHaveAttribute('aria-valuenow', '1')
  await expect(page.getByText('1 of 2 required sessions')).toBeVisible()
  await expect(bar.locator('span')).toHaveCount(2)
  data.tracks[0].paused = false
  data.heads.push(data.race)
  await page.reload()
  await expect(page.getByText('0 days to race')).toBeVisible()
  await expect(bar).toHaveAttribute('aria-valuenow', '2')
  data.heads[0].voided = true
  await page.clock.setFixedTime(new Date('2024-03-03T10:05:00Z'))
  await page.reload()
  await expect(page.getByText(/Preparation ended/)).toBeVisible()
  await expect(page.getByText('Race date passed')).toBeVisible()
  await expect(bar).toHaveAttribute('aria-valuenow', '1')
})

test('Workouts can retry a failed activity read without reporting false zero credit', async ({ page, visit, baseURL }) => {
  const data = await account(page, baseURL!)
  data.failActivity = true
  await visit('/hyrox?tab=workouts')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(meter(page)).toHaveCount(0)
  data.failActivity = false
  await page.getByRole('button', { name: 'Try again' }).tap()
  await expect(meter(page)).toHaveAttribute('aria-valuenow', '1')
})

test('Gallery exposes a zero-required state without a misleading meter', async ({ page, visit }) => {
  await visit('/gallery/app?component=PreparationSummary')
  await expect(page.getByText('No required sessions')).toBeVisible()
  await expect(meter(page)).toHaveCount(1)
  await expect(meter(page)).toHaveAttribute('aria-valuenow', '1')
})

test('Failed plan can retry, missing plan offers setup and another owner is denied', async ({ page, visit, baseURL }) => {
  const data = await account(page, baseURL!)
  data.failTrack = true
  await visit('/hyrox?tab=progress')
  await expect(page.getByText('Your HYROX plan didn’t load')).toBeVisible()
  data.failTrack = false
  await page.getByRole('button', { name: 'Try again' }).tap()
  await expect(page.getByRole('tabpanel', { name: 'Progress' })).toBeVisible()
  const track = data.tracks.pop()!
  await page.reload()
  await expect(page.getByRole('button', { name: 'Set up HYROX' })).toBeVisible()
  data.tracks.push({ ...track, user_id: randomUUID() })
  await page.reload()
  await expect(page.getByText('HYROX is unavailable for this account')).toBeVisible()
  await expect(page.getByRole('tablist')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
})

test('Attached tabs retain visible rows and centered diagonal cuts in both gallery layouts', async ({ page, visit }) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await visit('/gallery/app?component=FolderTabCard')
  await page.evaluate(() => document.documentElement.style.setProperty('--label-xs-size', '18px', 'important'))
  for (const layout of ['Inset', 'Full bleed']) {
    const list = page.getByRole('tablist', { name: layout + ' 4' })
    const tabs = list.getByRole('tab')
    await tabs.nth(2).tap()
    await expect(tabs.nth(2)).toBeFocused()
    await expect.poll(() => list.evaluate(el => {
      const buttons = [...el.children]
      const frame = el.closest('.folder-tabs')!
      const d = frame.querySelector('path')!.getAttribute('d')!
      const stroke = parseFloat(getComputedStyle(frame).getPropertyValue('--border-width'))
      const height = buttons[2].getBoundingClientRect().height
      const cuts = [...d.matchAll(/M ([\d.]+) ([\d.]+)(?: H ([\d.]+))? L ([\d.]+) ([\d.]+)/g)]
      return buttons[2].getBoundingClientRect().top > buttons[0].getBoundingClientRect().top &&
        cuts.length > 0 && cuts.every(([, start, y, left, x2, y2]) =>
          Math.abs(Math.abs(+y - +y2) + stroke - height) < 1 &&
          Math.abs(Math.abs(Number(left ?? start) - +x2) - Math.abs(+y - +y2)) < 1) &&
        buttons.every(button => {
          const label = button.querySelector('.folder-tabs__label')!
          const a = button.getBoundingClientRect(), b = label.getBoundingClientRect()
          return a.left >= 0 && a.right <= innerWidth && label.scrollWidth <= label.clientWidth + 1 &&
            Math.abs(a.left + a.right - b.left - b.right) < 1 && getComputedStyle(label).textAlign === 'center'
        })
    })).toBe(true)
  }
})
