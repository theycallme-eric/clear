import type { Page } from '@playwright/test'

const reader = /\/ocr\/|traineddata|tesseract|run-reader/i
export function rejectReader(page: Page) {
  let unexpected = 0
  page.on('worker', () => unexpected++)
  page.context().on('request', req => {
    if (reader.test(req.url()) || /clear-p2-sample\.(js|tsx)|sample-run\./.test(req.url())) unexpected++
  })
  return () => {
    if (unexpected) throw Error('Unexpected reader or sample access')
  }
}

const files = ['reader.js', 'worker.min.js', 'tesseract-core-lstm.wasm.js', 'eng.traineddata.gz']
const language = '/ocr/v7/eng.traineddata.gz'

// Closed network policy spanning navigation to the end of the test. Keep only
// counters, including blocked attempts and transient writes removed before teardown.
export async function monitor(page: Page, sampleURL: string) {
  const context = page.context()
  const origin = new URL(sampleURL).origin
  let network = 0
  const reasons: string[] = []
  let storage = 0
  let opened = 0
  let stopped = 0
  const attempts: string[] = []
  const remaining = new Set<string>()
  await page.exposeFunction('reportStorage', () => { storage++ })
  await page.exposeFunction('reportPolicy', (directive: string) => { reasons.push(directive); network++ })
  await page.addInitScript(() => {
    const hooks = window as Window & typeof globalThis & { reportStorage(): void, reportPolicy(directive: string): void }
    window.addEventListener('securitypolicyviolation', event => {
      // axe probes Function support. A refused eval is not an outbound request.
      if (event.effectiveDirective !== 'script-src' || event.blockedURI !== 'eval') {
        hooks.reportPolicy(event.effectiveDirective)
      }
    })
    for (const [prototype, names] of [
      [Storage.prototype, ['setItem', 'removeItem', 'clear']],
      [IDBFactory.prototype, ['open', 'deleteDatabase']],
      [CacheStorage.prototype, ['open', 'delete']],
      [StorageManager.prototype, ['getDirectory', 'persist']],
      [ServiceWorkerContainer.prototype, ['register']],
    ] as const) {
      for (const name of names) {
        const original = Reflect.get(prototype, name)
        if (!original) continue
        Object.defineProperty(prototype, name, { value: new Proxy(original, {
          apply(target, receiver, args) {
            hooks.reportStorage()
            return Reflect.apply(target, receiver, args)
          },
        }) })
      }
    }
    const cookie = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')!
    Object.defineProperty(Document.prototype, 'cookie', { ...cookie, set(value) {
      hooks.reportStorage()
      cookie.set!.call(this, value)
    } })
  })
  page.on('worker', worker => {
    opened++
    if (worker.url() !== origin + '/ocr/v7/reader.js') network++
    worker.on('close', () => stopped++)
  })
  await context.routeWebSocket('**/*', socket => { network++; void socket.close() })
  await context.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const startup = url.pathname === '/' && req.isNavigationRequest() ||
      /^\/assets\/[\w.-]+\.(js|css|woff2?)$/.test(url.pathname) &&
      ['script', 'stylesheet', 'font'].includes(req.resourceType())
    if (url.origin !== origin || url.search || req.method() !== 'GET' || req.postDataBuffer() !== null ||
      req.redirectedFrom() || (!startup && !remaining.delete(url.pathname))) {
      network++
      reasons.push(req.resourceType())
      return route.abort()
    }
    if (url.pathname === language) {
      if (await req.headerValue('referer') !== null) network++
      const valid = await req.headerValue('cookie') === 'preview=synthetic'
      attempts.push(valid ? 'granted' : 'denied')
      if (!valid) return route.fulfill({ status: 302, headers: { location: '/sign-in' } })
    }
    await route.continue()
  })
  // Playwright only routes the first leg of a redirect. Count every leg too.
  context.on('request', req => { if (req.redirectedFrom()) network++ })
  return {
    counts: () => ({ network, storage }),
    attempts: () => attempts,
    allowScan() {
      for (const file of files) remaining.add('/ocr/v7/' + file)
    },
    async clean() {
      const persisted = await page.evaluate(async () => localStorage.length + sessionStorage.length +
        (await indexedDB.databases()).length + (await caches.keys()).length +
        (await navigator.serviceWorker.getRegistrations()).length)
      const unexpected = (await context.cookies()).filter(c => c.name !== 'preview' || c.value !== 'synthetic' || !c.httpOnly)
      if (network || storage || persisted || unexpected.length || remaining.size || opened !== attempts.length || stopped !== opened) {
        throw Error('Isolation failure ' + JSON.stringify({ network, storage, persisted, opened, stopped,
          reasons, missing: remaining.size, cookies: unexpected.length }))
      }
    },
  }
}
