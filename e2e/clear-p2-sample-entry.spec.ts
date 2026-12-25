import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect } from './fixtures'
import { readE2eEnv } from '../scripts/e2e/env.mjs'
import { sampleTest as test } from './support/clear-p2-sample/server'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

if (!readE2eEnv().usesExternalTarget) test.describe('@clear-p2-sample-entry', () => {
  test('AC-022 rejects forbidden transitive inputs before writing a build', () => {
    const dir = mkdtempSync(resolve('e2e/support/clear-p2-sample/fixture-'))
    try {
      writeFileSync(resolve(dir, 'entry.js'), "import './nested.js'")
      for (const [kind, code] of Object.entries({
        unlisted: "window.anotherModule = true",
        backend: "import '../../../../src/data/supabase.ts'",
        credential: 'window.value = import.meta.env.VITE_EXAMPLE',
        secret: "window.apiKey = 'synthetic-only'",
        literal: "window.anonKey = 'local-demo'",
        bracket: "window.value = process['env']['EXAMPLE']",
        clientSecret: 'window.config = {client_secret: "synthetic-only"}',
        camelSecret: 'window.config = {clientSecret: "synthetic-only"}',
        computedKey: 'window.config = {["client" + "_secret"]: "synthetic-only"}',
        telemetry: "navigator.sendBeacon('/events')",
        dataLayer: 'window.dataLayer.push({event: "sample_opened"})',
        computedLayer: 'window["data" + "Layer"].push({event: "sample_opened"})',
        dynamicImport: "void import('../../../../src/data/history.ts')",
        remoteParts: 'new Image().src = "https:" + "//" + "example.invalid/pixel"',
        escapedURL: String.raw`window.asset = "h\x74tps:\/\/example.invalid/file"`,
        emittedCredential: 'window.example = {client_secret: "synthetic-only"}',
        emittedTelemetry: 'window.dataLayer.push({event: "synthetic"})',
        emittedURL: 'window.asset = "https://example.invalid/pixel"',
        emittedOpaque: 'console.log("synthetic-only")',
        emittedAsset: 'window.asset = "https://example.invalid/pixel"',
        remote: "import('https://example.invalid/client.js')",
        resource: "new Image().src = '//example.invalid/pixel'",
        stylesheet: "import './style.css'",
        nested: "import './inline.css'",
      })) {
        const emitted = kind.startsWith('emitted') ? code : ''
        writeFileSync(resolve(dir, 'nested.js'), emitted ? 'window.ready = true' : code)
        writeFileSync(resolve(dir, 'inline.css'), "@import './style.css'")
        writeFileSync(resolve(dir, 'style.css'), "@import 'https://example.invalid/style.css'")
        const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
          import { build } from 'vite'
          const [, , payload, kind] = process.argv
          const probe = {
            name: 'synthetic-late-injection',
            renderChunk(code) {
              if (payload && kind !== 'emittedAsset' && kind !== 'emittedOpaque') return code + '\\n;' + payload
            },
            generateBundle() {
              if (kind === 'emittedOpaque') this.emitFile({type: 'asset', fileName: 'unknown.bin', source: payload})
              if (kind === 'emittedAsset') this.emitFile({type: 'asset', fileName: 'extra.js', source: payload})
            }
          }
          await build({ configFile: 'vite.clear-p2.config.ts', plugins: [probe], build: {
            write: false, ...(!payload && { rolldownOptions: { input: process.argv[1] } })
          } })
        `, resolve(dir, 'entry.js'), emitted, kind], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME } })
        expect.soft(result.status, kind).not.toBe(0)
        expect.soft(result.stderr.includes('Unsafe sample dependency'), kind).toBe(true)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('AC-022 rejects unreviewed bytes on legitimate source, chunk and style paths', () => {
    const probe = spawnSync(process.execPath, ['scripts/e2e/clear-p2-sample/probe.mjs'], {
      encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME },
    })
    expect(probe.status).toBe(0)
    const cases = JSON.parse(probe.stdout) as Record<string, string>
    expect(Object.keys(cases)).toHaveLength(16)
    for (const [name, outcome] of Object.entries(cases)) expect.soft(outcome, name).toBe('rejected')
  })

  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    test(`AC-021/022 launch, download, edit and reset on ${viewport.width} × ${viewport.height}`, async ({ page, sampleURL, visit, checkA11y }) => {
      await page.setViewportSize(viewport)
      await visit(sampleURL)
      const notice = page.getByText(/Refresh to reset/)
      const complete = page.getByRole('checkbox', { name: 'Track run complete' })
      const log = page.getByRole('button', { name: 'Log run', exact: true })
      const dialog = page.getByRole('dialog')
      async function cancel() {
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).tap()
        await expect(dialog).toHaveCount(0)
      }
      async function fresh() {
        await expect(notice).toBeVisible()
        await expect(page.getByRole('heading', { name: 'Day', exact: true })).toBeVisible()
        await expect(complete).not.toBeChecked()
        await expect(log).toBeDisabled()
        for (const format of ['png', 'jpeg']) {
          const download = page.waitForEvent('download')
          await page.getByRole('link', { name: 'Download ' + format.toUpperCase() }).tap()
          const file = await download
          try {
            expect(file.suggestedFilename()).toBe('sample-run.' + format)
            const stream = await file.createReadStream()
            const chunks: Buffer[] = []
            for await (const chunk of stream) chunks.push(chunk)
            const data = Buffer.concat(chunks)
            const signature = format === 'png' ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255]
            expect(data.length > 1000 && signature.every((v, i) => data[i] === v)).toBe(true)
          } finally {
            await file.delete()
          }
        }
      }

      await fresh()
      await page.getByRole('button', { name: 'Add past activity' }).tap()
      await expect(dialog.getByLabel('Run type')).toBeVisible()
      await cancel()
      await page.getByRole('button', { name: /Review or edit previous workouts/ }).tap()
      await expect(page.getByRole('button', { name: /^Edit Upper body strength on/ })).toBeVisible()
      const past = page.getByRole('button', { name: /^Edit Past run on/ })
      await past.tap()
      const hr = dialog.getByLabel('Avg HR', { exact: true })
      await expect(hr).toHaveValue('148')
      await hr.fill('151')
      await dialog.getByRole('button', { name: 'Save details' }).tap()
      await expect(dialog).toHaveCount(0)
      await past.tap()
      await expect(hr).toHaveValue('151')
      await cancel()
      await complete.tap()
      await expect(complete).toBeChecked()
      await log.tap()
      await expect(dialog.getByRole('button', { name: 'Upload screenshot' })).toBeVisible()
      await cancel()
      await page.reload()
      await fresh()
      await checkA11y()
      await page.getByRole('button', { name: /Review or edit previous workouts/ }).tap()
      await past.tap()
      await expect(hr).toHaveValue('148')
      await cancel()
    })
  }
})
