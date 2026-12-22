import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

// The shared visit fixture is bound to the primary page. Pair the second
// phone's launch and scan here so it cannot share that page's storage or cache.
type VisitSecondPhone = (session: string, checkPlan: (page: Page) => Promise<void>) => Promise<void>

export const twoPhones = test.extend<{ visitSecondPhone: VisitSecondPhone }>({
  visitSecondPhone: async ({ browser, baseURL }, use, info) => {
    if (!baseURL) throw Error('No mobile origin')
    await use(async (session, checkPlan) => {
      const context = await browser.newContext({
        ...info.project.use, baseURL,
        storageState: {
          cookies: [],
          origins: [{
            origin: new URL(baseURL).origin,
            localStorage: [{ name: 'clear.auth.session', value: session }],
          }],
        },
      })
      try {
        const page = await context.newPage()
        await page.goto('/hyrox')
        await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('HYROX')
        await checkPlan(page)
        const scan = await new AxeBuilder({ page }).analyze()
        expect(scan.violations.map(v => v.id)).toEqual([])
      } finally {
        await context.close()
      }
    })
  },
})
