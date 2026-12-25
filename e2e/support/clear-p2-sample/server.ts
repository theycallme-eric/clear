import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, resolve } from 'node:path'
import { test } from '@playwright/test'

const types: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.jpeg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff',
}

// Build once per worker. Expose only the closed list of emitted files on an
// ephemeral loopback port. No app server, proxy, filesystem fallback or SPA rewrite.
export const sampleTest = test.extend<object, { sampleURL: string }>({
  sampleURL: [async ({ browserName }, use, info) => {
    if (browserName !== 'chromium' || info.project.name !== 'mobile') throw Error('Expected mobile Chromium')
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
      await use('http://127.0.0.1:' + address.port + '/')
    } finally {
      server.closeAllConnections()
      server.close()
      rmSync(output, { recursive: true, force: true })
    }
  }, { scope: 'worker' }],
})
