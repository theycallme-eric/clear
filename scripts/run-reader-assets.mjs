import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const dependency = file => readFileSync(resolve(import.meta.dirname, '../node_modules', file))

// Dedicated classic worker realm only. Prevent native diagnostics from reaching
// the console. Tesseract receives explicit origin paths and no image URL.
const bootstrap = `
for (const level of ['log', 'error', 'warn', 'debug', 'info']) {
  self.console[level] = () => {}
}
const load = self.fetch.bind(self)
// Only this static language asset needs the browser's preview access cookie.
const language = self.location.origin + '/ocr/v7/eng.traineddata.gz'
self.fetch = url => {
  if (url !== language) return Promise.reject(new Error('Unsupported reader asset'))
  return load(language, { method: 'GET', mode: 'same-origin', redirect: 'error', credentials: 'same-origin', referrerPolicy: 'no-referrer' })
}
self.importScripts('./worker.min.js')
`

const files = new Map([
  ['reader.js', () => bootstrap],
  ['worker.min.js', () => dependency('tesseract.js/dist/worker.min.js')],
  ['tesseract-core-lstm.wasm.js', () => dependency('tesseract.js-core/tesseract-core-lstm.wasm.js')],
  ['eng.traineddata.gz', () => dependency('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz')],
  ['worker.min.js.LICENSE.txt', () => dependency('tesseract.js/dist/worker.min.js.LICENSE.txt')],
  ['LICENSES.txt', () => [
    'tesseract.js 7.0.0 and tesseract.js-core 7.0.0 · Apache-2.0',
    dependency('tesseract.js/LICENSE.md'), dependency('tesseract.js-core/LICENSE'),
    '@tesseract.js-data/eng 1.0.0 · Balearica · MIT (English traineddata from Tesseract)',
    dependency('tesseract.js/dist/worker.min.js.LICENSE.txt'),
    ...['regenerator-runtime/LICENSE', 'zlibjs/LICENSE', 'wasm-feature-detect/LICENSE',
      'bmp-js/LICENSE', 'idb-keyval/LICENCE', 'is-url/LICENSE-MIT'].map(dependency),
  ].join('\n\n')],
])

/** @returns {import('vite').Plugin} */
export function runReaderAssets() {
  return {
    name: 'clear:run-reader-assets',
    // Roll back to manual entry with npm run build -- --mode run-reader-off.
    config(_config, { mode }) {
      return {
        define: { __CLEAR_RUN_READER__: mode !== 'run-reader-off' },
        // Concurrent Vite servers must not replace each other's optimized modules.
        ...(mode === 'run-reader-off' && { cacheDir: 'node_modules/.vite-run-reader-off' }),
      }
    },
    generateBundle() {
      for (const [name, read] of files) {
        this.emitFile({ type: 'asset', fileName: 'ocr/v7/' + name, source: read() })
      }
    },
    configureServer(server) {
      server.middlewares.use('/ocr/v7', (request, response, next) => {
        const name = (request.url ?? '').slice(1)
        const read = files.get(name)
        if (!read) return next()
        response.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' :
          name.endsWith('.txt') ? 'text/plain' : 'application/octet-stream')
        response.end(read())
      })
    },
  }
}
