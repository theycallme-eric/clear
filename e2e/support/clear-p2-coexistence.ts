import AxeBuilder from '@axe-core/playwright'
import { devices, mergeTests, type Page, type ViewportSize } from '@playwright/test'
import { monitor } from './clear-p2-isolation/monitor'
import { sampleTest } from './clear-p2-sample/server'
import { expect, trustedTest } from './clear-p2-trusted'

type VisitSample = (viewport: ViewportSize, exercise: (sample: Page) => Promise<void>) => Promise<void>

// The primary visit fixture belongs to the authenticated page. Give the second
// phone its own empty storage, network guard and full scan, including after reset.
export const test = mergeTests(sampleTest, trustedTest).extend<{ visitSample: VisitSample }>({
  visitSample: async ({ browser, sampleURL, deviceScaleFactor }, use) => {
    await use(async (viewport, exercise) => {
      const context = await browser.newContext({
        ...devices['Pixel 5'], viewport, deviceScaleFactor, reducedMotion: 'reduce', serviceWorkers: 'block',
      })
      try {
        const page = await context.newPage()
        const audit = await monitor(page, sampleURL)
        async function checkSample() {
          await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Day')
          const { violations } = await new AxeBuilder({ page }).analyze()
          expect(violations.map(v => v.id)).toEqual([])
          await audit.clean()
        }
        await page.goto(sampleURL)
        await checkSample()
        await exercise(page)
        await checkSample()
      } finally {
        await context.close()
      }
    })
  },
})
