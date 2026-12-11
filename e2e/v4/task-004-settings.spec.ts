import type { Locator, Page, Route } from '@playwright/test'

import { namespaceId } from '../../scripts/e2e/namespace.mjs'
import { Constants } from '../../src/data/database.types'
import { EXPERIENCE_LEVELS, GOALS, MOVEMENT_PATTERNS, SECTIONS } from '../../src/state/onboarding'

import { expect, test } from '../fixtures'
import { backend } from '../support/backend'
import { routeEntrySettled } from '../support/route-entry'

/**
 * Workout V4 TASK-004 (#768) — REQ-004 / gallery clear-workout-v4 UI-D02, on
 * the actual `/settings` route, against the disposable backend.
 *
 * JOURNEY-002 (ENTRY-003): a signed-in athlete whose onboarding stored a
 * goal, enabled sections, an experience level and a limitation opens
 * Settings, edits a limitation, saves and reopens it.
 *
 *   AC-V4-004-01  the Goal chooser, section toggles and Experience selector
 *                 are absent; Limitations, Places and equipment ("Training
 *                 places"), Appearance, Workout formats and Session remain as
 *                 shared cards;
 *   AC-V4-004-02  opening and saving leaves the stored goal, sections and
 *                 experience exactly as they were and changes the limitations
 *                 only by the athlete's edit — read back from the database,
 *                 not from the screen — and the saved limitations still remove
 *                 their movements from the candidates generation composes
 *                 from (`generation_candidate_sets`, no model call);
 *   AC-V4-004-03  focus order and accessible names hold, reduced motion is
 *                 respected, and a failed save keeps the edit with the
 *                 existing actionable error.
 *
 * It owns one namespaced user and deletes it even when the walk fails. No
 * generation request is made; nothing here is metered.
 */

const SESSION_STORAGE_KEY = 'clear.auth.session'

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, HEAD, POST, PATCH, DELETE, OPTIONS',
}

/** The cards Settings keeps, in order. */
const CARD_HEADINGS = ['Limitations', 'Appearance', 'Places and equipment', 'Workout formats', 'Session']

/** The legacy values onboarding stores: none is a preset or a default. */
const LEGACY = {
  goal_preset: 'hypertrophy',
  experience_level: 'confident',
  enabled_sections: ['warmup', 'primary_lift', 'accessory', 'cooldown'],
} as const

/** Stored at onboarding, and the athlete's own edit made on Settings. */
const STORED_PATTERN = 'power'
const EDITED_PATTERN = 'conditioning'
const STORED_NOTE = 'Old wrist injury'
const EDITED_NOTE = 'Old wrist injury, and no hard intervals'
const FAILED_DRAFT = 'A draft the failed save must keep'

const patternLabel = (pattern: string) => {
  const option = MOVEMENT_PATTERNS.find((candidate) => candidate.value === pattern)
  if (option === undefined) throw new Error(`no movement pattern "${pattern}"`)
  return option.label
}

/** Unix milliseconds encoded in the access token. */
function expiryOf(accessToken: string): number {
  const payload = accessToken.split('.')[1] ?? ''
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
    exp?: number
  }
  return typeof claims.exp === 'number' ? claims.exp * 1000 : Date.now() + 60 * 60 * 1000
}

const card = (page: Page, name: string) =>
  page
    .locator('main .clr-card')
    .filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })

const noteField = (page: Page) =>
  card(page, 'Limitations').getByRole('textbox', { name: /^Note/ })

/** AC-V4-004-01, on the rendered route. */
async function expectRetainedControlsOnly(page: Page) {
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Settings')

  // The hidden controls: no group, no option, no heading and no sentence.
  for (const name of ['Goal', 'Experience', 'Sections']) {
    await expect(page.getByRole('group', { name, exact: true })).toHaveCount(0)
  }
  await expect(page.getByRole('heading', { name: 'Training', exact: true })).toHaveCount(0)
  for (const option of [...GOALS, ...EXPERIENCE_LEVELS]) {
    await expect(page.getByRole('radio', { name: option.label, exact: true })).toHaveCount(0)
  }
  for (const section of SECTIONS) {
    await expect(page.getByRole('checkbox', { name: section.label, exact: true })).toHaveCount(0)
  }
  await expect(page.getByText(/choose (one|a goal|another goal)/i)).toHaveCount(0)

  // The retained cards, each the shared Card with its bar, none nested.
  const cards = page.locator('main .clr-card')
  await expect(cards).toHaveCount(CARD_HEADINGS.length)
  await expect(page.locator('main .clr-card .clr-card')).toHaveCount(0)
  for (const [index, name] of CARD_HEADINGS.entries()) {
    await expect(cards.nth(index).getByRole('heading', { level: 2, name, exact: true })).toBeVisible()
    await expect(cards.nth(index).locator('.clr-card__bar')).toBeVisible()
    await expect(page.getByRole('region', { name, exact: true })).toHaveCount(1)
  }

  const limitations = card(page, 'Limitations')
  const workAround = limitations.getByRole('group', { name: 'Work around', exact: true })
  await expect(workAround.getByRole('checkbox')).toHaveCount(MOVEMENT_PATTERNS.length)
  for (const pattern of MOVEMENT_PATTERNS) {
    await expect(workAround.getByRole('checkbox', { name: pattern.label, exact: true })).toBeVisible()
  }
  await expect(noteField(page)).toBeVisible()

  const appearance = card(page, 'Appearance')
  await expect(appearance.getByRole('radiogroup')).toHaveCount(1)
  await expect(appearance.getByRole('checkbox', { name: 'Visual effects', exact: true })).toBeVisible()
  await expect(appearance.getByRole('checkbox', { name: 'Reduce motion', exact: true })).toBeVisible()
  await expect(card(page, 'Places and equipment').getByRole('button', { name: 'Manage places' })).toBeVisible()
  await expect(
    card(page, 'Workout formats').getByRole('button', { name: /^Preview formats(?:\s*›)?$/ }),
  ).toBeVisible()
  await expect(card(page, 'Session').getByRole('button', { name: 'Sign out', exact: true })).toBeVisible()

  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    'Settings scrolls sideways',
  ).toBe(true)
}

/** The limitations the screen shows: exactly these patterns ticked, this note. */
async function expectShownLimitations(page: Page, patterns: readonly string[], note: string) {
  const workAround = card(page, 'Limitations').getByRole('group', { name: 'Work around', exact: true })
  for (const pattern of MOVEMENT_PATTERNS) {
    const box = workAround.getByRole('checkbox', { name: pattern.label, exact: true })
    if (patterns.includes(pattern.value)) await expect(box).toBeChecked()
    else await expect(box).not.toBeChecked()
  }
  await expect(noteField(page)).toHaveValue(note)
}

/**
 * Tab from the top of the document reaches each control in `expected`, in
 * that order, without reaching a later one first or wrapping back to an
 * earlier one, and every stop on the way carries an accessible name.
 */
async function expectFocusOrder(page: Page, expected: readonly Locator[]) {
  const handles = await Promise.all(
    expected.map(async (locator) => {
      const handle = await locator.elementHandle()
      if (handle === null) throw new Error(`${locator.toString()} is not on the screen`)
      return handle
    }),
  )
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })

  let presses = 0
  for (let target = 0; target < handles.length; target += 1) {
    for (;;) {
      expect(presses, `Tab never reached ${expected[target].toString()}`).toBeLessThan(120)
      await page.keyboard.press('Tab')
      presses += 1
      await expect(page.locator(':focus'), 'a focus stop has no accessible name').toHaveAccessibleName(/\S/)
      const reached = await page.evaluate(
        (elements) => (elements as Element[]).indexOf(document.activeElement as Element),
        handles,
      )
      if (reached === -1) continue
      expect(reached, `focus reached ${expected[reached].toString()} out of order`).toBe(target)
      break
    }
  }
  await Promise.all(handles.map((handle) => handle.dispose()))
}

interface StoredProfile {
  goal_preset: string | null
  experience_level: string | null
  enabled_sections: string[]
}

interface StoredConstraint {
  scope: string
  action: string
  persistence: string
  target_pattern: string | null
  note: string | null
}

interface CandidateSet {
  section: string
  relaxed: boolean
  candidates: Array<{ exercise_id: string; movement_patterns: string[] }>
}

test.describe('V4 TASK-004 — Settings shows retained controls only and preserves stored values', () => {
  test.skip(!backend.available, backend.reason)
  test.describe.configure({ mode: 'serial' })

  let email = ''
  let client: ReturnType<typeof backend.client>
  let actor: { id: string; email: string; token: string; refreshToken: string } | null = null

  /** The database's own answer, read as the athlete (RLS applies). */
  async function readStored() {
    if (actor === null) throw new Error('the Settings user was not provisioned')
    const profiles = await client.selectAs(
      'profiles',
      { select: 'goal_preset,experience_level,enabled_sections', id: `eq.${actor.id}` },
      actor.token,
    )
    expect(profiles.ok, `reading the profile (status ${profiles.status})`).toBe(true)
    const constraints = await client.selectAs(
      'user_constraints',
      { select: 'scope,action,persistence,target_pattern,note', user_id: `eq.${actor.id}` },
      actor.token,
    )
    expect(constraints.ok, `reading the limitations (status ${constraints.status})`).toBe(true)
    const rows = profiles.body as StoredProfile[]
    expect(rows).toHaveLength(1)
    return {
      profile: rows[0],
      constraints: [...(constraints.body as StoredConstraint[])].sort((a, b) =>
        String(a.target_pattern).localeCompare(String(b.target_pattern)),
      ),
    }
  }

  const limitation = (pattern: string, note: string): StoredConstraint => ({
    scope: 'movement_pattern',
    action: 'exclude',
    persistence: 'persistent',
    target_pattern: pattern,
    note,
  })

  /** Every profile write the browser attempts; Settings must make none. */
  function recordProfileWrites(page: Page) {
    const writes: string[] = []
    page.on('request', (request) => {
      const { pathname } = new URL(request.url())
      const method = request.method()
      if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return
      if (pathname.endsWith('/rest/v1/profiles') || pathname.endsWith('/rpc/complete_onboarding')) {
        writes.push(`${method} ${pathname}`)
      }
    })
    return writes
  }

  test.beforeAll(async ({ browserName }, testInfo) => {
    void browserName
    email = `clear-e2e-${namespaceId()}-${testInfo.project.name}-v4-settings@example.com`
    client = backend.client()
    const prior = await client.findUserByEmail(email)
    if (prior) await client.deleteUser(prior.id)

    const created = await client.ensureConfirmedUser(email)
    const session = await client.mintSession(email)
    const onboarded = await client.rpcAs(
      'complete_onboarding',
      {
        p_location_name: `V4 settings gym ${namespaceId()}`,
        p_location_tier: 'home',
        p_equipment: ['bodyweight', 'dumbbells'],
        p_experience_level: LEGACY.experience_level,
        p_goal_preset: LEGACY.goal_preset,
        p_sections: [...LEGACY.enabled_sections],
        p_avoid_patterns: [STORED_PATTERN],
        p_note: STORED_NOTE,
      },
      session.accessToken,
    )
    expect(onboarded.ok, `onboarding the Settings user (status ${onboarded.status})`).toBe(true)

    actor = {
      id: created.id,
      email,
      token: session.accessToken,
      refreshToken: session.refreshToken,
    }
  })

  test.afterAll(async () => {
    if (!client) return
    const provisioned = await client.findUserByEmail(email)
    if (provisioned) await client.deleteUser(provisioned.id)
    expect(await client.findUserByEmail(email), 'the Settings user outlived the run').toBeNull()
  })

  test.beforeEach(async ({ page }) => {
    if (actor === null) throw new Error('the Settings user was not provisioned')

    // Written before any app script runs, and only once: a reload must find
    // the app's own session, not this one written over it.
    await page.addInitScript(
      ({ key, value }) => {
        if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value)
      },
      {
        key: SESSION_STORAGE_KEY,
        value: JSON.stringify({
          accessToken: actor.token,
          refreshToken: actor.refreshToken,
          expiresAt: expiryOf(actor.token),
          user: { id: actor.id, email: actor.email },
        }),
      },
    )
  })

  test('JOURNEY-002 — open, edit a limitation, save and reopen; stored values hold and exclusions still apply', async ({
    page,
    visit,
    checkA11y,
  }, testInfo) => {
    test.setTimeout(120_000)
    const profileWrites = recordProfileWrites(page)

    // The stored starting point, as the database holds it.
    const before = await readStored()
    expect(before.profile).toEqual({ ...LEGACY, enabled_sections: [...LEGACY.enabled_sections] })
    expect(before.constraints).toEqual([limitation(STORED_PATTERN, STORED_NOTE)])

    // ENTRY-003: Settings, opened.
    await visit('/settings')
    await routeEntrySettled(page)
    await expectRetainedControlsOnly(page)
    await expectShownLimitations(page, [STORED_PATTERN], STORED_NOTE)
    await page.screenshot({ path: testInfo.outputPath('settings-v4-opened.png'), fullPage: true })

    // Opening wrote nothing.
    expect(await readStored()).toEqual(before)

    // The athlete's explicit edit: one more movement, and a longer note.
    const added = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith('/rest/v1/user_constraints') &&
        response.request().method() === 'POST',
    )
    await card(page, 'Limitations')
      .getByRole('checkbox', { name: patternLabel(EDITED_PATTERN), exact: true })
      .click()
    expect((await added).ok(), 'the limitation was not stored').toBe(true)
    await expect(card(page, 'Limitations').getByRole('status')).toHaveText('Saved')

    const noted = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith('/rest/v1/user_constraints') &&
        response.request().method() === 'PATCH',
    )
    await noteField(page).fill(EDITED_NOTE)
    await page.keyboard.press('Tab')
    expect((await noted).ok(), 'the note was not stored').toBe(true)
    await expect(card(page, 'Limitations').getByRole('status')).toHaveText('Saved')

    // Reopen: a fresh document reads the same values back.
    await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Settings')
    await routeEntrySettled(page)
    await checkA11y()
    await expectRetainedControlsOnly(page)
    await expectShownLimitations(page, [STORED_PATTERN, EDITED_PATTERN], EDITED_NOTE)
    await page.screenshot({ path: testInfo.outputPath('settings-v4-reopened.png'), fullPage: true })

    // The database: goal, sections and experience untouched; the limitations
    // changed by exactly the athlete's edit; no profile write was attempted.
    const after = await readStored()
    expect(after.profile).toEqual(before.profile)
    expect(after.constraints).toEqual(
      [limitation(EDITED_PATTERN, EDITED_NOTE), limitation(STORED_PATTERN, EDITED_NOTE)].sort((a, b) =>
        String(a.target_pattern).localeCompare(String(b.target_pattern)),
      ),
    )
    expect(profileWrites, 'Settings wrote the profile').toEqual([])

    // The saved limitations still leave their movements out of what
    // generation composes from: candidate retrieval, as the athlete, for
    // every focus. No model call.
    if (actor === null) throw new Error('the Settings user was not provisioned')
    const excluded = [STORED_PATTERN, EDITED_PATTERN]
    let offered = 0
    for (const focus of Constants.public.Enums.session_focus) {
      const sets = await client.rpcAs(
        'generation_candidate_sets',
        { p_user_id: actor.id, p_focus: focus },
        actor.token,
      )
      expect(sets.ok, `candidate retrieval for ${focus} (status ${sets.status})`).toBe(true)
      const rows = sets.body as CandidateSet[]
      expect(rows.length, `no section resolved for ${focus}`).toBeGreaterThan(0)
      for (const row of rows) {
        expect(LEGACY.enabled_sections as readonly string[]).toContain(row.section)
        for (const candidate of row.candidates) {
          offered += 1
          expect(
            candidate.movement_patterns.filter((pattern) => excluded.includes(pattern)),
            `${candidate.exercise_id} (${row.section}, ${focus}) is a limited movement`,
          ).toEqual([])
        }
      }
    }
    expect(offered, 'retrieval offered nothing, so the exclusion proved nothing').toBeGreaterThan(0)
  })

  test('JOURNEY-002 recovery — a failed save keeps the edit with the existing actionable error', async ({
    page,
    visit,
  }, testInfo) => {
    test.setTimeout(90_000)
    const profileWrites = recordProfileWrites(page)
    const before = await readStored()
    const shownNote = before.constraints[0]?.note ?? ''

    await visit('/settings')
    await routeEntrySettled(page)
    await expectShownLimitations(
      page,
      before.constraints.map((row) => row.target_pattern ?? ''),
      shownNote,
    )

    // The note save fails at the network edge; nothing reaches the database.
    const failNoteSave = (route: Route) => {
      const method = route.request().method()
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
      if (method !== 'PATCH') return route.fallback()
      return route.fulfill({
        status: 503,
        headers: CORS,
        json: { code: 'PGRST000', message: 'Controlled TASK-004 save failure.' },
      })
    }
    await page.route('**/rest/v1/user_constraints*', failNoteSave)

    await noteField(page).fill(FAILED_DRAFT)
    await page.keyboard.press('Tab')

    // The existing failure: an interrupting toast that says what to do, with
    // the screen still standing and the athlete's text still in the field.
    const toast = page
      .getByRole('alert')
      .filter({ has: page.getByRole('button', { name: 'Dismiss', exact: true }) })
    await expect(toast).toBeVisible()
    await expect(toast).toContainText(/try again/i)
    await expect(noteField(page)).toHaveValue(FAILED_DRAFT)
    await expect(card(page, 'Limitations').getByRole('status')).not.toHaveText('Saved')
    await page.screenshot({ path: testInfo.outputPath('settings-v4-save-failed.png') })
    expect(await readStored(), 'a failed save changed what is stored').toEqual(before)

    // Trying again with the kept edit saves it.
    await page.unroute('**/rest/v1/user_constraints*', failNoteSave)
    await toast.getByRole('button', { name: 'Dismiss', exact: true }).click()
    const retried = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith('/rest/v1/user_constraints') &&
        response.request().method() === 'PATCH',
    )
    await noteField(page).focus()
    await page.keyboard.press('Tab')
    expect((await retried).ok(), 'the retried note was not stored').toBe(true)
    await expect(card(page, 'Limitations').getByRole('status')).toHaveText('Saved')

    const after = await readStored()
    expect(after.profile).toEqual(before.profile)
    expect(after.constraints).toEqual(before.constraints.map((row) => ({ ...row, note: FAILED_DRAFT })))
    expect(profileWrites, 'Settings wrote the profile').toEqual([])
  })

  test('AC-V4-004-03 — focus order and accessible names hold, and reduced motion is respected', async ({
    page,
    visit,
  }) => {
    test.setTimeout(90_000)

    await visit('/settings')
    await routeEntrySettled(page)
    await expectRetainedControlsOnly(page)

    // Reading order, every stop named: Back, the limitations, the note,
    // appearance, places, formats and sign out. Nothing hidden is a stop.
    const limitations = card(page, 'Limitations')
    const appearance = card(page, 'Appearance')
    await expectFocusOrder(page, [
      page.locator('header').getByRole('button', { name: 'Back', exact: true }),
      ...MOVEMENT_PATTERNS.map((pattern) =>
        limitations.getByRole('checkbox', { name: pattern.label, exact: true }),
      ),
      noteField(page),
      appearance.getByRole('radio', { checked: true }),
      appearance.getByRole('checkbox', { name: 'Visual effects', exact: true }),
      appearance.getByRole('checkbox', { name: 'Reduce motion', exact: true }),
      card(page, 'Places and equipment').getByRole('button', { name: 'Manage places' }),
      card(page, 'Workout formats').getByRole('button', { name: /^Preview formats(?:\s*›)?$/ }),
      card(page, 'Session').getByRole('button', { name: 'Sign out', exact: true }),
    ])

    // Reduced motion: the screen arrives finished, nothing vanished with a
    // silenced animation, and the device setting is shown and honoured.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await visit('/settings')
    await expect
      .poll(() =>
        page.evaluate(() =>
          document
            .getAnimations()
            .filter((animation) => animation.playState === 'running')
            .map((animation) => (animation as Animation & { animationName?: string }).animationName ?? 'unnamed'),
        ),
      )
      .toEqual([])
    const blanked = await page.evaluate(() =>
      // Native checkbox inputs are drawn by their box and label, so the
      // labels stand for them here.
      [...document.querySelectorAll('h1, main h2, main p, main button, main textarea, main label')]
        .filter((element) => {
          const style = getComputedStyle(element)
          return style.opacity === '0' || style.visibility === 'hidden'
        })
        .map((element) => `${element.tagName.toLowerCase()}.${element.className}`),
    )
    expect(blanked).toEqual([])
    await expectRetainedControlsOnly(page)
    const reduce = card(page, 'Appearance').getByRole('checkbox', { name: 'Reduce motion', exact: true })
    await expect(reduce).toBeChecked()
    await expect(reduce).toBeDisabled()
    await expect(reduce).toHaveAccessibleDescription('Your device’s Reduce motion setting is on.')
  })
})
