import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '../../fixtures'

const types: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.jpeg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff',
}

// Build once per worker. Expose only the closed list of emitted files on an
// ephemeral loopback port. No app server, proxy, filesystem fallback or SPA rewrite.
export const sampleTest = test.extend<object, { sampleURL: string }>({
  // Keep the shared visit navigation and full axe rule set. Reports may
  // identify a rule and impact, never DOM, node selectors or raw results.
  checkA11y: async ({ page }, use) => {
    await use(async () => {
      const { violations } = await new AxeBuilder({ page }).analyze()
      expect(violations.map(({ id, impact, nodes }) => ({ id, impact, count: nodes.length }))).toEqual([])
    })
  },
  sampleURL: [async ({ browserName }, use, info) => {
    if (browserName !== 'chromium' || info.project.name !== 'mobile') throw Error('Expected mobile Chromium')
    const priorPrompt = process.env.PLAYWRIGHT_NO_COPY_PROMPT
    const output = mkdtempSync(resolve('node_modules/.clear-p2-'))
    const files = new Map<string, string>()
    const server = createServer((request, response) => {
      const path = new URL(request.url!, 'http://localhost').pathname
      const file = files.get(path === '/' ? '/index.html' : path)
      if (!file || request.method !== 'GET') return response.writeHead(404).end()
      response.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream',
        'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
      response.end(readFileSync(file))
    })
    try {
      execFileSync('npm', ['run', 'build:clear-p2', '--', '--outDir', output], {
        stdio: 'pipe', env: { PATH: process.env.PATH, HOME: process.env.HOME },
      })
      for (const name of readdirSync(output, { recursive: true, encoding: 'utf8' })) {
        if (extname(name)) files.set('/' + name, resolve(output, name))
      }
      await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
      const address = server.address()
      if (!address || typeof address === 'string') throw Error('Sample server unavailable')
      // Suppress the automatic on-failure page snapshot in this worker.
      process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1'
      await use('http://127.0.0.1:' + address.port + '/')
    } finally {
      if (priorPrompt === undefined) delete process.env.PLAYWRIGHT_NO_COPY_PROMPT
      else process.env.PLAYWRIGHT_NO_COPY_PROMPT = priorPrompt
      server.closeAllConnections()
      server.close()
      rmSync(output, { recursive: true, force: true })
    }
  }, { scope: 'worker' }],
})
