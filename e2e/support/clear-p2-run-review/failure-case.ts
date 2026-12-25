import { readE2eEnv } from '../../../scripts/e2e/env.mjs'
import { sampleTest as test } from '../clear-p2-sample/server'
import { portrait, watchReader } from './reader'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

if (!readE2eEnv().usesExternalTarget) test('private failure probe', async ({ page, visit, sampleURL }) => {
  const audit = await watchReader(page, sampleURL)
  await visit(sampleURL)
  await page.getByRole('button', { name: 'Add past activity' }).tap()
  await portrait(page.locator('input[type=file]'))
  await page.getByRole('button', { name: 'Apply suggestions' }).waitFor({ timeout: 20_000 })
  await audit.scanned()
  throw Error('Controlled failure after recognition')
})
