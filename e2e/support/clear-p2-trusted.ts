import { randomUUID } from 'node:crypto'
import AxeBuilder from '@axe-core/playwright'
import { devices, type Page } from '@playwright/test'
import { hyroxActivitySchema, type HyroxActivity } from '../../src/state/schemas'
import { expect, test as base } from '../fixtures'
import { backend } from './backend'
import { createClearP2Scenario } from './clear-p2-scenarios'
import { withPair } from './clear-p2-trusted/lifecycle'

export { expect } from '../fixtures'
export { trustedLocal } from './clear-p2-trusted/target'

type Client = ReturnType<typeof backend.client>
type Identity = { id: string, email: string }
type Visit = (path: string) => Promise<void>

function change(row: HyroxActivity, hr: number) {
  return { action: 'correct', userId: row.user_id, id: row.id, revision: row.revision, mutationId: randomUUID(),
    actual: { ...row.actual, observations: { ...row.actual.observations, hr } } }
}

async function account(client: Client, user: Identity) {
  const { id } = user
  const scenario = createClearP2Scenario({ ownerId: id, today: new Date().toISOString().slice(0, 10), history: 'empty' })

  async function mint() {
    const { userId, accessToken, refreshToken } = await client.mintSession(user.email)
    if (userId !== id || !accessToken || !refreshToken) throw Error('Synthetic user sign-in failed')
    return { user, accessToken, refreshToken, expiresAt: Date.now() + 1800000 }
  }
  let session = await mint()
  const ready = await client.rpcAs('complete_onboarding', {
    p_location_name: 'Training gym', p_location_tier: 'home', p_equipment: ['bodyweight', 'dumbbells'],
    p_experience_level: 'some', p_goal_preset: 'balanced', p_sections: ['warmup', 'primary_lift', 'cooldown'],
    p_avoid_patterns: [], p_note: null,
  }, session.accessToken)
  expect(ready.ok).toBe(true)
  const { activation_date, time_zone, plan } = scenario.track
  const track = await client.insertAs('hyrox_tracks', { activation_date, time_zone, plan }, session.accessToken)
  expect(track.status).toBe(201)
  const trackId: string = track.body[0].id
  let used = false
  const actor = {
    id, scenario, trackId,
    async rows() {
      const result = await client.selectAs('hyrox_activities', { order: 'id.asc' }, session.accessToken)
      expect(result.status).toBe(200)
      const rows = hyroxActivitySchema.array().parse(result.body)
      expect(rows.every(row => row.user_id === id)).toBe(true)
      return rows
    },
    async record(row: HyroxActivity) {
      expect(row.user_id).toBe(id)
      const result = await client.rpcAs('mutate_hyrox_activity', { p_request: {
        action: 'record', userId: id, id: row.id, mutationId: randomUUID(), actual: row.actual,
        ...(row.component_id && { link: { trackId, trackRevision: 1, componentId: row.component_id, source: 'planned' } }),
      } }, session.accessToken)
      expect(result.status).toBe(200)
    },
    async correct(row: HyroxActivity, hr: number) {
      expect(row.user_id).toBe(id)
      const result = await client.rpcAs('mutate_hyrox_activity', { p_request: change(row, hr) }, session.accessToken)
      expect(result.status).toBe(200)
    },
  }

  return {
    actor,
    token: () => session.accessToken,
    async signIn(page: Page) {
      if (used) session = await mint()
      used = true
      await page.evaluate(value => localStorage.setItem('clear.auth.session', JSON.stringify(value)), session)
    },
  }
}

async function setup(page: Page, visit: Visit, client: Client, a: Identity, b: Identity) {
  const { url, anonKey } = backend.publicProject()
  const first = await account(client, a)
  const second = await account(client, b)
  const owner = first.actor
  const peer = second.actor
  return {
    owner, peer, mutationURL: url + '/rest/v1/rpc/mutate_hyrox_activity',
    async signIn(actor: typeof owner) {
      if (actor !== owner && actor !== peer) throw Error('Unknown account')
      await visit('/welcome')
      await expect(page).toHaveURL('/welcome')
      await (actor === owner ? first : second).signIn(page)
    },
    async signOut() {
      await visit('/settings')
      const [logout] = await Promise.all([
        page.waitForResponse(response => response.request().method() === 'POST' &&
          new URL(response.url()).pathname === '/auth/v1/logout'),
        page.getByRole('button', { name: 'Sign out', exact: true }).tap(),
      ])
      expect(logout.ok()).toBe(true)
      await expect(page).toHaveURL('/welcome')
      expect(await page.evaluate(() => localStorage.getItem('clear.auth.session') === null)).toBe(true)
    },
    async assertDenied(row: HyroxActivity) {
      const before = await owner.rows()
      expect(before).toContainEqual(row)
      const where = { id: 'eq.' + row.id, user_id: 'eq.' + owner.id }
      // The anonymous transport has no cookies or user session. PostgREST
      // denies it at the grant. A signed-in peer is filtered by RLS instead.
      for (const signedOut of [false, true]) {
        const token = signedOut ? anonKey : second.token()
        const read = await client.selectAs('hyrox_activities', where, token)
        if (signedOut) expect([401, 403]).toContain(read.status)
        else {
          expect(read.status).toBe(200)
          expect(read.body).toEqual([])
        }
        const request = change(row, row.actual.observations.hr === 135 ? 136 : 135)
        const write = await client.rpcAs('mutate_hyrox_activity', { p_request: request }, token)
        expect([401, 403]).toContain(write.status)
        if (!signedOut) {
          const byId = await client.rpcAs('mutate_hyrox_activity', {
            p_request: { ...request, userId: peer.id, mutationId: randomUUID() },
          }, token)
          expect(byId.status).toBe(409)
        }
        expect(await owner.rows()).toEqual(before)
      }
    },
  }
}

type Trusted = Awaited<ReturnType<typeof setup>> & { checkRecovery: () => Promise<void> }

// Playwright 1.63's artifact fixture attaches a raw page snapshot on failure
// even with tracing off. Replace it only in this suite and pass phone options
// explicitly, since the same internal fixture normally injects those options.
export const trustedTest = base.extend<{ trusted: Trusted, _setupArtifacts: void }>({
  _setupArtifacts: async ({ trace, screenshot, video }, use) => {
    if (trace !== 'off' || screenshot !== 'off' || video !== 'off') throw Error('Private capture must be disabled')
    await use()
  },
  context: async ({ browser, baseURL, viewport, deviceScaleFactor }, use) => {
    const context = await browser.newContext({
      ...devices['Pixel 5'], baseURL, viewport, deviceScaleFactor, serviceWorkers: 'block',
    })
    try { await use(context) } finally { await context.close() }
  },
  checkA11y: async ({ page }, use) => {
    await use(async () => {
      const results = await new AxeBuilder({ page }).analyze()
      expect(results.violations.map(v => v.id)).toEqual([])
    })
  },
  trusted: [async ({ page, baseURL, visit }, use, info) => {
    base.skip(!backend.available, backend.reason)
    await withPair(baseURL, info.file, async (client, a, b, checkRecovery) => {
      const origin = new URL(backend.publicProject().url).origin
      await page.context().route('**/*', route => {
        const target = new URL(route.request().url())
        if (target.origin === baseURL || (target.origin === origin &&
          (target.pathname.startsWith('/rest/v1/') || target.pathname === '/auth/v1/logout' ||
            target.pathname === '/auth/v1/user' || target.pathname === '/auth/v1/token'))) return route.continue()
        return route.abort()
      })
      await use({ ...await setup(page, visit, client, a, b), checkRecovery })
    })
  }, { timeout: 120_000 }],
})
