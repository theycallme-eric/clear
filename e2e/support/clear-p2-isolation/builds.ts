import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, resolve } from 'node:path'
import { devices } from '@playwright/test'
import { sampleTest } from '../clear-p2-sample/server'

type Mode = 'production' | 'run-reader-off'
const types: Record<string, string> = {
  '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json',
}

async function serve(mode: Mode, close: (() => void)[]) {
  const out = mkdtempSync(resolve('node_modules/.clear-ordinary-'))
  close.push(() => rmSync(out, { recursive: true, force: true }))
  const result = spawnSync(process.execPath, ['e2e/support/clear-p2-isolation/build.mjs', out, mode], {
    stdio: 'ignore', env: {
      PATH: process.env.PATH, HOME: process.env.HOME,
      VITE_CLEAR_P2_SAMPLE: 'true', VITE_CLEAR_SAMPLE: '1', VITE_SAMPLE: '1',
      VITE_SUPABASE_URL: 'https://synthetic-crt-field.supabase.invalid',
      VITE_SUPABASE_ANON_KEY: 'synthetic-crt-field-public-placeholder',
    },
  })
  if (result.status !== 0) throw Error('Ordinary build or module isolation check failed')
  const files = new Set(readdirSync(out, { recursive: true, encoding: 'utf8' }))
  const server = createServer((req, res) => {
    const name = new URL(req.url!, 'http://localhost').pathname.slice(1)
    const file = !extname(name) ? 'index.html' : name
    if (!files.has(file) || req.method !== 'GET') return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' })
    res.end(readFileSync(resolve(out, file)))
  })
  close.push(() => { server.closeAllConnections(); server.close() })
  await new Promise<void>((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Ordinary app unavailable')
  return 'http://127.0.0.1:' + address.port
}

export const isolationTest = sampleTest.extend<{ _setupArtifacts: void }, { builds: Record<'default' | 'run-reader-off', string> }>({
  // Playwright 1.63 also attaches an error-context snapshot on failure.
  // Use the same private artifact boundary as the trusted tests.
  _setupArtifacts: async ({ trace, screenshot, video }, use) => {
    if (trace !== 'off' || screenshot !== 'off' || video !== 'off') throw Error('Private capture must be disabled')
    await use()
  },
  context: async ({ browser, baseURL, viewport, deviceScaleFactor }, use) => {
    const context = await browser.newContext({ ...devices['Pixel 5'], baseURL, viewport, deviceScaleFactor })
    try { await use(context) } finally { await context.close() }
  },
  builds: [async ({ browserName }, use, info) => {
    if (browserName !== 'chromium' || info.project.name !== 'mobile') throw Error('Expected mobile Chromium')
    const prior = process.env.PLAYWRIGHT_NO_COPY_PROMPT
    process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1'
    const close: (() => void)[] = []
    try {
      await use({ default: await serve('production', close), 'run-reader-off': await serve('run-reader-off', close) })
    } finally {
      if (prior === undefined) delete process.env.PLAYWRIGHT_NO_COPY_PROMPT
      else process.env.PLAYWRIGHT_NO_COPY_PROMPT = prior
      for (const dispose of close.reverse()) dispose()
    }
  }, { scope: 'worker' }],
})
