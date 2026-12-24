import { File as TestFile, Blob as TestBlob } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { runReaderAssets } from '../../../scripts/run-reader-assets.mjs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readRunScreenshot, runReaderAvailable } from './local-reader'

const png = [137,80,78,71,13,10,26,10]
const end = [0,0,0,0,73,69,78,68,174,66,96,130]
function file(type = 'image/png', bytes = [...png,...end], size = bytes.length) {
  const data = new Uint8Array(size)
  data.set(bytes.slice(0, 8))
  data.set(bytes.slice(8), size - bytes.length + 8)
  return new TestFile([data], 'private-name', { type })
}
function picker(...files: TestFile[]) {
  return { files, value: 'private-name' } as unknown as HTMLInputElement
}
const close = vi.fn()
const decode = vi.fn(async () => ({ width: 100, height: 200, close }))
const terminate = vi.fn()
const parse = vi.fn((text: string) => ({ recognized: text.includes('synthetic') }))
const urls: string[] = []
const jobs: { action: string, payload: unknown }[] = []
let stall: string | undefined
let controller: AbortController
class FakeWorker {
  constructor(url: string) { urls.push(String(url)) }
  terminate = terminate
  onmessage?: (e: { data: unknown }) => void
  postMessage(job: typeof jobs[number]) {
    jobs.push(job)
    if (job.action === stall) return
    Promise.resolve().then(() => this.onmessage?.({ data: {
      action: job.action, status: 'resolve', data: { text: 'synthetic secret' },
    } }))
  }
}
function read(input = picker(file())) {
  return readRunScreenshot(input, controller.signal, parse)
}
beforeEach(() => {
  vi.useFakeTimers()
  controller = new AbortController()
  stall = undefined
  urls.length = jobs.length = 0
  vi.stubGlobal('__CLEAR_RUN_READER__', true)
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('createImageBitmap', decode)
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage: vi.fn() } }
    async convertToBlob() { return new TestBlob([new Uint8Array([1,2,3])]) }
  })
})
afterEach(() => {
  const pending = vi.getTimerCount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  expect(pending).toBe(0)
})

it('remains disabled without build support or required browser support', async () => {
  vi.stubGlobal('__CLEAR_RUN_READER__', false)
  expect(runReaderAvailable()).toBe(false)
  vi.stubGlobal('__CLEAR_RUN_READER__', 'your-run-reader-setting')
  expect(runReaderAvailable()).toBe(false)
  vi.stubGlobal('__CLEAR_RUN_READER__', undefined)
  expect(runReaderAvailable()).toBe(false)
  const input = picker(file())
  expect(await read(input)).toEqual({ status: 'unavailable' })
  expect(input.value).toBe('')
  vi.stubGlobal('__CLEAR_RUN_READER__', true)
  vi.stubGlobal('Worker', undefined)
  expect(runReaderAvailable()).toBe(false)
  expect(decode).not.toHaveBeenCalled()
  expect(urls).toEqual([])
})

it.each([
  [file(), file()], [file('image/png', [...png,...end], 16_000_001)],
  [file('image/gif')], [file('image/jpeg')], [file('image/png', [...png,1])],
  [file('image/png', Array(30).fill(0))],
])('rejects invalid selection %# before loading OCR', async (...files) => {
  const input = picker(...files)
  expect(await read(input)).toEqual({ status: 'invalid' })
  expect(input.value).toBe('')
  expect(urls).toEqual([])
})

it('rejects decoder errors even with matching magic bytes, without surfacing exception data', async () => {
  decode.mockRejectedValueOnce(Error('private-name'))
  expect(await read()).toEqual({ status: 'invalid' })
  expect(urls).toEqual([])
})

it.each([file('image/png', [...png,...end], 16_000_000), file('image/jpeg', [255,216,255,224,1,2,3,4,255,217])])(
  'reads only redrawn pixels, discards raw text and requests only pinned origin assets %#', async (image) => {
    const storage = vi.spyOn(Storage.prototype, 'setItem')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const input = picker(image)
    const result = read(input)
    expect(input.value).toBe('')
    expect(await result).toEqual({ status: 'read', value: { recognized: true } })
    expect(urls).toEqual([location.origin + '/ocr/v7/reader.js'])
    expect(jobs[0].payload).toMatchObject({ options: {
      corePath: location.origin + '/ocr/v7/tesseract-core-lstm.wasm.js', logging: false,
    } })
    expect(jobs[1].payload).toMatchObject({ langs: ['eng'], options: {
      langPath: location.origin + '/ocr/v7', cacheMethod: 'none',
    } })
    expect(jobs.at(-1)?.payload).toMatchObject({ image: new Uint8Array([1,2,3]) })
    expect(JSON.stringify(jobs)).not.toContain('private-name')
    expect(fetch).not.toHaveBeenCalled()
    expect(storage).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledOnce()
    expect(terminate).toHaveBeenCalledOnce()
  },
)

it.each(['load', 'loadLanguage', 'initialize', 'recognize'])('cancels during %s', async action => {
  stall = action
  const result = read()
  await vi.advanceTimersByTimeAsync(1)
  expect(jobs.at(-1)?.action).toBe(action)
  controller.abort()
  expect(await result).toEqual({ status: 'cancelled' })
  expect(terminate).toHaveBeenCalledOnce()
  expect(parse).not.toHaveBeenCalled()
})

it.each(['offline', 'timeout', 'pagehide', 'popstate'])('settles slow startup on %s', async reason => {
  stall = 'load'
  const result = read()
  await vi.advanceTimersByTimeAsync(1)
  if (reason === 'timeout') await vi.runAllTimersAsync()
  else window.dispatchEvent(new Event(reason))
  expect(await result).toEqual({ status: reason === 'offline' || reason === 'timeout' ? 'unavailable' : 'cancelled' })
  expect(terminate).toHaveBeenCalledOnce()
  expect(parse).not.toHaveBeenCalled()
})

it('releases a late decode after cancellation', async () => {
  type Bitmap = Awaited<ReturnType<typeof decode>>
  let resolve!: (bitmap: Bitmap) => void
  const pending = new Promise<Bitmap>(done => { resolve = done })
  decode.mockReturnValueOnce(pending)
  const result = read()
  await vi.advanceTimersByTimeAsync(1)
  controller.abort()
  expect(await result).toEqual({ status: 'cancelled' })
  resolve({ width: 1, height: 1, close })
  await vi.advanceTimersByTimeAsync(1)
  expect(close).toHaveBeenCalledOnce()
  expect(urls).toEqual([])
})

it('sanitizes startup and parse errors', async () => {
  vi.stubGlobal('Worker', class { constructor() { throw Error('private-name') } })
  expect(await read()).toEqual({ status: 'unavailable' })
  vi.stubGlobal('Worker', FakeWorker)
  parse.mockImplementationOnce(() => { throw Error('synthetic secret') })
  expect(await read()).toEqual({ status: 'unavailable' })
  expect(terminate).toHaveBeenCalledOnce()
})

it('does not initialize while offline, when already cancelled or without a selection', async () => {
  expect(await read(picker())).toEqual({ status: 'cancelled' })
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  expect(await read()).toEqual({ status: 'unavailable' })
  controller.abort()
  expect(await read()).toEqual({ status: 'cancelled' })
  expect(decode).not.toHaveBeenCalled()
  expect(urls).toEqual([])
})

it.each(['reject', 'error', 'messageerror'])('sanitizes worker %s and terminates on startup failure', async kind => {
  vi.stubGlobal('Worker', class extends FakeWorker {
    onerror?: (event: Event) => void
    onmessageerror?: (event: Event) => void
    postMessage() {
      const event = new ErrorEvent(kind, { message: 'private-name', cancelable: true })
      if (kind === 'error') this.onerror?.(event)
      else if (kind === 'messageerror') this.onmessageerror?.(event)
      else this.onmessage?.({ data: { status: 'reject', data: 'private-name' } })
    }
  })
  expect(await read()).toEqual({ status: 'unavailable' })
  expect(terminate).toHaveBeenCalledOnce()
  expect(parse).not.toHaveBeenCalled()
})

function readerAssets() {
  const files = new Map<string, Buffer>()
  const generate = runReaderAssets().generateBundle
  if (typeof generate !== 'function') throw Error('Missing OCR asset generator')
  Reflect.apply(generate, {
    emitFile({ fileName, source }: { fileName: string, source: Buffer | string }) {
      files.set(fileName, Buffer.from(source))
    },
  }, [])
  return files
}

it('allows only a fixed same-origin GET for the protected language file', async () => {
  const origin = 'https://local.invalid'
  const language = origin + '/ocr/v7/eng.traineddata.gz'
  const load = vi.fn()
  const worker = { fetch: load, importScripts: vi.fn(), location: { origin }, console: {} }
  runInNewContext(readerAssets().get('ocr/v7/reader.js')!.toString(), { self: worker })
  for (const url of [language + '?data=blocked', origin + '/other', 'https://other.invalid/ocr/v7/eng.traineddata.gz']) {
    await expect(worker.fetch(url)).rejects.toThrow('Unsupported reader asset')
  }
  expect(load).not.toHaveBeenCalled()
  await worker.fetch(language, { method: 'POST', body: 'blocked' })
  expect(load).toHaveBeenCalledExactlyOnceWith(language, {
    method: 'GET', mode: 'same-origin', redirect: 'error', credentials: 'same-origin', referrerPolicy: 'no-referrer',
  })
})

it('ships the pinned worker, embedded core, English data and notices as standalone origin assets', () => {
  const files = readerAssets()
  const sources = {
    'worker.min.js': 'tesseract.js/dist/worker.min.js',
    'worker.min.js.LICENSE.txt': 'tesseract.js/dist/worker.min.js.LICENSE.txt',
    'tesseract-core-lstm.wasm.js': 'tesseract.js-core/tesseract-core-lstm.wasm.js',
    'eng.traineddata.gz': '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
  }
  for (const [name, path] of Object.entries(sources)) {
    expect(files.get('ocr/v7/' + name)?.equals(readFileSync('node_modules/' + path))).toBe(true)
  }
  const bootstrap = files.get('ocr/v7/reader.js')?.toString()
  expect(bootstrap).toContain("self.importScripts('./worker.min.js')")
  expect(bootstrap).toContain("mode: 'same-origin'")
  const notices = files.get('ocr/v7/LICENSES.txt')?.toString()
  expect(notices).toContain('Apache License')
  expect(notices).toContain('@tesseract.js-data/eng 1.0.0')
  expect(notices).toContain('MIT')
})


it.each(['production', 'development', 'test', 'run-reader-inspection', 'run-reader-off'])(
  'supports disabling the ordinary reader at build time, mode %s', mode => {
    const config = runReaderAssets().config
    if (typeof config !== 'function') throw Error('Missing reader build switch')
    expect(Reflect.apply(config, {}, [{}, { mode }])).toEqual({
      define: { __CLEAR_RUN_READER__: mode !== 'run-reader-off' },
      ...(mode === 'run-reader-off' && { cacheDir: 'node_modules/.vite-run-reader-off' }),
    })
  },
)

it.each([
  [600, 1300, 900, 1950],
  [799, 1800, 1199, 2700],
  [800, 1700, 800, 1700],
  [1170, 2532, 1170, 2532],
  [600, 3500, 600, 3500],
  [760, 610, 760, 610],
])('redraws a %d × %d capture once at the bounded OCR size', async (width, height, w, h) => {
  const drawImage = vi.fn()
  const size = vi.fn()
  const bitmap = { width, height, close }
  decode.mockResolvedValueOnce(bitmap)
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(width: number, height: number) { size(width, height) }
    getContext() { return { drawImage } }
    async convertToBlob() { return new TestBlob([new Uint8Array([1, 2, 3])]) }
  })
  expect((await read()).status).toBe('read')
  expect(size).toHaveBeenCalledExactlyOnceWith(w, h)
  expect(drawImage).toHaveBeenCalledExactlyOnceWith(bitmap, 0, 0, w, h)
  expect(urls).toHaveLength(1)
})
