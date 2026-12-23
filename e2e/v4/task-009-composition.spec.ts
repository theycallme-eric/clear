/**
 * Workout V4 TASK-016 (#780), completion owner of JOURNEY-004 — REQ-008's route
 * criteria moved from TASK-009, on the actual `/generate` → `/review` routes.
 *
 *   ENTRY-006  an ordinary 45-minute Balanced request → Review shows relevant
 *              concise preparation, the anchor with its prescribed rest, the
 *              first accessory grouping and a substantive conditioning piece,
 *              in the composed order (AC-V4-008-01);
 *   ENTRY-007  a shorter request → the first composition squeezed extras past
 *              the honest budget and was refused once by the existing duration
 *              check; Review shows preparation, the anchor and its rest and the
 *              first accessory grouping, with conditioning omitted rather than a
 *              token finisher and no standalone core (AC-V4-008-02);
 *   ENTRY-008  on Review, one section is regenerated and one movement swapped:
 *              each keeps its role and executable structure and everything
 *              around it is unchanged; the anchor is not regenerated
 *              (AC-V4-008-06);
 *   recovery   an unmeetable section request uses the existing bounded
 *              correction, then the typed error, and leaves the prior workout
 *              in Review.
 *
 * TASK-009 supplies the policy; this proves what the route shows. Generation is
 * the offline generation test double — the shipped `generate-workout` and
 * `generate-section` pipelines (`composition-lane.ts`) playing recorded replies
 * over the committed seed, given the browser's own Accept — so no model is
 * called and nothing is metered. Every other read is answered in the page.
 */
import type { Page } from '@playwright/test'

import {
  GENERATION_V4_ACCEPT,
  generationRequestSchema,
  sessionAcceptanceSchema,
  type SessionAcceptance,
} from '../../src/state/schemas'
import {
  LANE_LOCATION_ID,
  LANE_USER_ID,
  completion,
  promptCandidates,
} from '../../src/test/generation-reliability/composition-lane'
import {
  GUIDE_LANE,
  GUIDE_TITLE,
  ORDINARY_MINUTES,
  SHORT_MINUTES,
  oversizedConditioning,
  ordinaryWorkout,
  regeneratedAccessories,
  sectionReply,
  shortOverrunWorkout,
  shortWorkout,
} from '../../src/test/v4-guide-fixtures'
import { expect } from '../fixtures'
import { installOfflineApp, offlineGenerationTest } from '../support/v4-offline-generation'
import { routeEntrySettled } from '../support/route-entry'

const test = offlineGenerationTest('v4-task-016-composition')
const TOKEN = 'synthetic-v4-task-016-composition'

function app(page: Page, replies: Parameters<typeof completion>[0][]) {
  return installOfflineApp(page, {
    lane: GUIDE_LANE,
    replies: replies.map(completion),
    owner: LANE_USER_ID,
    place: LANE_LOCATION_ID,
    token: TOKEN,
    live: false,
  })
}

/** A first workout: choose the Full body Anchor, the time, and Generate. */
async function generate(page: Page, visit: (path: string) => Promise<void>, minutes: number) {
  await visit('/generate')
  const main = page.locator('main')
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Generate')
  await main.getByRole('group', { name: 'Anchor' }).getByRole('button', { name: /^Full body/ }).tap()
  await main.getByLabel('Time available', { exact: true }).fill(String(minutes))
  await page.getByRole('button', { name: 'Generate workout', exact: true }).tap()
  await expect(page).toHaveURL((url) => url.pathname === '/review', { timeout: 30_000 })
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(GUIDE_TITLE)
  await routeEntrySettled(page)
}

/**
 * Review's content in order: each guide as `Warm-up|~N minutes|names…`, each
 * movement group as `<title>|<its text>`. `textContent`, so a reading never
 * depends on where an entrance transition is.
 */
async function reviewParts(page: Page) {
  await routeEntrySettled(page)
  return page.locator('main [data-preparation-guide], main .clr-movement-group-header').evaluateAll((elements) => {
    const text = (node: Element | null) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
    return elements.map((element) => {
      const guide = element.getAttribute('data-preparation-guide')
      if (guide !== null) {
        const card = element.querySelector('.clr-card')
        const meta = text(card?.querySelector('span.label') ?? null)
        const names = [...element.querySelectorAll('.clr-v4-guide-list li')].map(text)
        return { title: guide, text: [meta, ...names].join('|') }
      }
      const group = element.closest('.clr-movement-group')
      const title = text(element.querySelector('.clr-movement-group-header__title'))
      return {
        title,
        text: text(group).replace(/Regenerate (Accessory|Conditioning|Core)/g, '').trim(),
      }
    })
  })
}

const titles = (parts: Awaited<ReturnType<typeof reviewParts>>) => parts.map((part) => part.title)
const part = (parts: Awaited<ReturnType<typeof reviewParts>>, title: string) => parts.filter((entry) => entry.title === title)

async function attachScreen(page: Page, name: string) {
  await routeEntrySettled(page)
  await test.info().attach(`${name}.png`, { body: await page.screenshot({ caret: 'hide', fullPage: true }), contentType: 'image/png' })
}

test.describe('V4 TASK-016 JOURNEY-004 Balanced composition, section regeneration and swap on /review', () => {
  test('ENTRY-006 + ENTRY-008 phone-390: an ordinary session’s composition; a regenerated section and a swapped movement keep their role and everything around them', async ({ page, visit, checkA11y }) => {
    test.setTimeout(180_000)
    await page.setViewportSize({ width: 390, height: 844 })
    const offline = await app(page, [ordinaryWorkout(), sectionReply(regeneratedAccessories())])

    await generate(page, visit, ORDINARY_MINUTES)
    const ordinary = await reviewParts(page)
    // Relevant concise preparation, the anchor and its rest, the first accessory
    // grouping and a substantive conditioning piece, in the order composed; no
    // standalone core and no second accessory grouping earned the time.
    expect(titles(ordinary)).toEqual(['Warm-up', 'Primary lift', 'Accessory', 'Conditioning', 'Cooldown'])
    expect(part(ordinary, 'Warm-up')[0].text).toBe('~3 minutes|cat cow|leg swings|rdl rehearsal')
    expect(part(ordinary, 'Primary lift')[0].text).toMatch(/rdl.*3 × 5 reps.*Rest/i)
    expect(part(ordinary, 'Accessory')[0].text).toMatch(/three point row.*db incline press/i)
    expect(part(ordinary, 'Conditioning')[0].text).toMatch(/farmers carry.*mountain climbers.*jump rope/i)
    expect(part(ordinary, 'Cooldown')[0].text).toBe('~3 minutes|pigeon stretch|childs pose')
    // What composition was given: the one shared policy, with conditioning and
    // core offered, and the V4 reader named by the browser.
    const [full] = offline.lane.providerCalls()
    expect(full.system).toContain('BALANCED COMPOSITION')
    expect(Object.keys(promptCandidates(full.user))).toEqual(expect.arrayContaining(['conditioning', 'core', 'accessory']))
    expect(offline.generations[0]).toMatchObject({ accept: GENERATION_V4_ACCEPT, body: { goal: 'balanced', focus: 'full_body', requested_duration_mins: 45 } })
    await attachScreen(page, 'review-ordinary-phone-390')
    await checkA11y()

    // No regeneration is offered for the guides or the anchor's section.
    const main = page.locator('main')
    await expect(main.getByRole('button', { name: /^Regenerate (Warm-up|Cooldown|Primary lift)$/ })).toHaveCount(0)
    await expect(main.getByRole('button', { name: 'Regenerate Accessory', exact: true })).toBeVisible()
    await expect(main.getByRole('button', { name: 'Regenerate Conditioning', exact: true })).toBeVisible()

    // ENTRY-008: regenerate the accessory section.
    await main.getByRole('button', { name: 'Regenerate Accessory', exact: true }).tap()
    // The tap starts a request. Wait for its result before comparing the other sections.
    await expect.poll(async () => part(await reviewParts(page), 'Accessory')[0]?.text)
      .toMatch(/goblet reverse lunges.*arnold press/i)
    const regenerated = await reviewParts(page)
    expect(titles(regenerated)).toEqual(titles(ordinary))
    for (const title of ['Warm-up', 'Primary lift', 'Conditioning', 'Cooldown']) {
      expect(part(regenerated, title), title).toEqual(part(ordinary, title))
    }
    // Its role and executable structure: still the accessory superset, 3 rounds.
    expect(part(regenerated, 'Accessory')[0].text).toMatch(/superset/i)
    // The request carried the composition Review held and the section, as the V4 reader.
    expect(offline.sections).toHaveLength(1)
    const sent = offline.sections[0]
    expect(sent).toMatchObject({ accept: GENERATION_V4_ACCEPT, status: 200, body: { mode: 'section', section_index: 2 } })
    const held = sessionAcceptanceSchema.parse(sent.body.acceptance) as SessionAcceptance
    expect(held.workout.sections.map((section) => section.section_type)).toEqual(['warmup', 'primary_lift', 'accessory', 'conditioning', 'cooldown'])
    // The same system prompt (one policy) and only the section's own pool.
    const section = offline.lane.providerCalls()[1]
    expect(section.system).toBe(full.system)
    expect(Object.keys(promptCandidates(section.user))).toEqual(['accessory'])
    await attachScreen(page, 'review-regenerated-accessories-phone-390')
    // The regenerated section's own card, its regeneration control inside it, for UAT.
    const accessoryCard = main.locator('.clr-card').filter({ has: page.getByRole('button', { name: 'Regenerate Accessory', exact: true }) })
    await accessoryCard.scrollIntoViewIfNeeded()
    await test.info().attach('review-accessory-card-phone-390.png', { body: await accessoryCard.screenshot(), contentType: 'image/png' })
    await checkA11y()

    // ENTRY-008: swap one accessory movement; its group and everything else stay.
    await main.getByRole('button', { name: 'Swap arnold press', exact: true }).tap()
    const dialog = page.getByRole('dialog', { name: 'Swap arnold press' })
    const option = dialog.getByRole('list', { name: 'Alternatives' }).getByRole('button').first()
    await expect(option).toBeVisible()
    await option.tap()
    await expect(dialog).toHaveCount(0)
    await expect(main.getByRole('button', { name: 'Swap arnold press', exact: true })).toHaveCount(0)
    const swapped = await reviewParts(page)
    expect(titles(swapped)).toEqual(titles(ordinary))
    for (const title of ['Warm-up', 'Primary lift', 'Conditioning', 'Cooldown']) {
      expect(part(swapped, title), title).toEqual(part(ordinary, title))
    }
    expect(part(swapped, 'Accessory')[0].text).toMatch(/goblet reverse lunges/i)
    expect(part(swapped, 'Accessory')[0].text).not.toMatch(/arnold press/i)
    // A swap composes nothing: no further model call.
    expect(offline.lane.providerCalls()).toHaveLength(2)
    await checkA11y()

    expect(offline.unexpected, 'Every request has an explicit synthetic disposition').toEqual([])
    expect(offline.guard.blockedGenerations(), 'No generation reached the model route').toBe(0)
    expect(offline.lane.providerOverruns()).toBe(0)
  })

  test('ENTRY-007 phone-320: a shorter session keeps preparation, the anchor and its rest and the first accessory grouping, and omits conditioning rather than a token finisher', async ({ page, visit, checkA11y }) => {
    test.setTimeout(150_000)
    await page.setViewportSize({ width: 320, height: 568 })
    const offline = await app(page, [shortOverrunWorkout(), shortWorkout()])

    await generate(page, visit, SHORT_MINUTES)
    const short = await reviewParts(page)
    expect(titles(short)).toEqual(['Warm-up', 'Primary lift', 'Accessory', 'Cooldown'])
    expect(part(short, 'Primary lift')[0].text).toMatch(/3 × 5 reps.*Rest/i)
    expect(part(short, 'Conditioning')).toEqual([])
    expect(part(short, 'Core')).toEqual([])

    // The first composition overran the honest budget; the existing check refused
    // it once (the tolerance is a limit, never a target) and the corrected
    // composition dropped the extras and conditioning — protected rest intact.
    const calls = offline.lane.providerCalls()
    expect(calls).toHaveLength(2)
    expect(calls[1].user).toContain('RETRY CORRECTION')
    expect(calls[1].user).toContain(`against a ${SHORT_MINUTES} min target`)
    expect(calls[1].user).toContain('Compose less work in that block rather than less rest.')
    expect(generationRequestSchema.parse(offline.generations[0].body).requested_duration_mins).toBe(SHORT_MINUTES)
    await expect(page.locator('main dl[aria-label="Workout facts"]')).toContainText(String(SHORT_MINUTES))
    await attachScreen(page, 'review-short-phone-320')
    await checkA11y()

    expect(offline.unexpected).toEqual([])
    expect(offline.guard.blockedGenerations()).toBe(0)
    expect(offline.lane.providerOverruns()).toBe(0)
  })

  test('recovery phone-390: an unmeetable section request uses the bounded correction, then the typed error, and the prior workout stays in Review', async ({ page, visit, checkA11y }) => {
    test.setTimeout(150_000)
    await page.setViewportSize({ width: 390, height: 844 })
    const offline = await app(page, [ordinaryWorkout(), sectionReply(oversizedConditioning()), sectionReply(oversizedConditioning())])

    await generate(page, visit, ORDINARY_MINUTES)
    const before = await reviewParts(page)
    const main = page.locator('main')
    await main.getByRole('button', { name: 'Regenerate Conditioning', exact: true }).tap()

    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Couldn’t regenerate that section' })
    await expect(dialog).toBeVisible({ timeout: 30_000 })
    await attachScreen(page, 'review-section-failed-phone-390')
    // One corrected retry, then the typed failure; no third call.
    const calls = offline.lane.providerCalls()
    expect(calls).toHaveLength(3)
    expect(calls[2].user).toContain('RETRY CORRECTION')
    expect(calls[2].user).toContain('With this section the whole session no longer fits.')
    expect(offline.sections[0]).toMatchObject({ status: 500 })
    await checkA11y()

    await dialog.getByRole('button').first().tap()
    await expect(dialog).toHaveCount(0)
    // The prior workout is still the one in Review, and Start is available.
    expect(await reviewParts(page)).toEqual(before)
    await expect(page.getByRole('button', { name: 'Start workout', exact: true })).toBeEnabled()

    expect(offline.unexpected).toEqual([])
    expect(offline.guard.blockedGenerations()).toBe(0)
    expect(offline.lane.providerOverruns()).toBe(0)
  })
})
