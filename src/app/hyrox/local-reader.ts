declare const __CLEAR_RUN_READER__: boolean

// Unsupported browsers and the run-reader-off build retain manual entry.
export function runReaderAvailable() {
  return __CLEAR_RUN_READER__ === true &&
    typeof Worker === 'function' && typeof createImageBitmap === 'function' &&
    typeof OffscreenCanvas === 'function' && typeof WebAssembly === 'object'
}

type Result<T> = { status: 'read', value: T } | { status: 'cancelled' | 'invalid' | 'unavailable' }

async function matches(file: File, offset: number, bytes: number[]) {
  const actual = new Uint8Array(await file.slice(offset, offset + bytes.length).arrayBuffer())
  return bytes.every((byte, index) => actual[index] === byte)
}

async function supported(file: File) {
  if (!file.size || file.size > 16_000_000) return false
  if (file.type === 'image/jpeg') {
    return await matches(file, 0, [255, 216, 255]) && matches(file, file.size - 2, [255, 217])
  }
  return file.type === 'image/png' && await matches(file, 0, [137,80,78,71,13,10,26,10]) &&
    matches(file, file.size - 12, [0,0,0,0,73,69,78,68,174,66,96,130])
}

// Decode, then redraw to discard the original file and its metadata. Never
// attach pixels to the DOM or create an object URL.
async function pixels(file: File, stopped: () => boolean) {
  if (!await supported(file) || stopped()) return
  const bitmap = await createImageBitmap(file)
  let canvas: OffscreenCanvas | undefined
  try {
    if (stopped() || !bitmap.width || !bitmap.height) return
    // Small shared phone images can lose the SPM and BPM suffixes at native size.
    // Scale on the existing redraw. Keep full-size captures and long images unchanged.
    const scale = bitmap.width < 800 && bitmap.height > bitmap.width && bitmap.height <= 1800 ? 1.5 : 1
    const width = Math.round(bitmap.width * scale)
    const height = Math.round(bitmap.height * scale)
    canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')
    if (!context) return
    context.drawImage(bitmap, 0, 0, width, height)
    // Conversion snapshots synchronously. Release both surfaces even if encoding stalls.
    return canvas.convertToBlob().then(async blob => {
      if (!stopped()) return new Uint8Array(await blob.arrayBuffer())
    })
  } finally {
    bitmap.close()
    if (canvas) canvas.width = canvas.height = 0
  }
}

// Use the pinned v7 protocol directly. createWorker() would hide the worker
// until initialization succeeds, including when language loading hangs.
function recognize(worker: Worker, image: Uint8Array<ArrayBuffer>, path: string): Promise<string> {
  const steps = [
    { action: 'load', payload: { options: {
      corePath: path + '/tesseract-core-lstm.wasm.js', lstmOnly: true, logging: false,
    } } },
    { action: 'loadLanguage', payload: { langs: ['eng'], options: {
      langPath: path, gzip: true, cacheMethod: 'none', lstmOnly: true,
    } } },
    { action: 'initialize', payload: { langs: ['eng'], oem: 1 } },
    { action: 'setParameters', payload: { params: { tessedit_pageseg_mode: '3' } } },
    { action: 'recognize', payload: { image, options: {}, output: { text: true } } },
  ]
  return new Promise((resolve, reject) => {
    let index = 0
    function send() {
      const step = steps[index]
      try {
        worker.postMessage({ ...step, jobId: step.action, workerId: 'run' },
          step.action === 'recognize' ? [image.buffer] : [])
      } catch {
        reject()
      }
    }
    worker.onerror = worker.onmessageerror = (event: Event) => {
      event.preventDefault()
      reject()
    }
    worker.onmessage = ({ data }) => {
      if (data?.status === 'progress') return
      if (data?.status !== 'resolve' || data.action !== steps[index].action) return reject()
      if (++index < steps.length) return send()
      if (typeof data.data?.text === 'string') resolve(data.data.text)
      else reject()
    }
    send()
  })
}

/** Call from run input change only. Abort on unmount, account or modality
 * change. parse must synchronously return only structured review candidates. */
export async function readRunScreenshot<T>(
  input: HTMLInputElement, signal: AbortSignal, parse: (text: string) => T,
): Promise<Result<T>> {
  const count = input.files?.length
  const file = input.files?.[0]
  input.value = ''
  if (signal.aborted || !count) return { status: 'cancelled' }
  if (!runReaderAvailable() || !navigator.onLine) return { status: 'unavailable' }
  if (count !== 1 || !file) return { status: 'invalid' }

  return new Promise(resolve => {
    let worker: Worker | undefined
    let done = false
    const cancel = () => finish({ status: 'cancelled' })
    const unavailable = () => finish({ status: 'unavailable' })
    const timeout = window.setTimeout(unavailable, 60_000)
    signal.addEventListener('abort', cancel)
    window.addEventListener('pagehide', cancel)
    window.addEventListener('popstate', cancel)
    window.addEventListener('offline', unavailable)
    function finish(result: Result<T>) {
      if (done) return
      done = true
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
      window.removeEventListener('pagehide', cancel)
      window.removeEventListener('popstate', cancel)
      window.removeEventListener('offline', unavailable)
      if (worker) {
        worker.onmessage = worker.onerror = worker.onmessageerror = null
        worker.terminate()
      }
      resolve(result)
    }
    async function start(selected: File) {
      const image = await pixels(selected, () => done).catch(() => undefined)
      if (done) return
      if (!image) return finish({ status: 'invalid' })
      const path = location.origin + '/ocr/v7'
      worker = new Worker(path + '/reader.js')
      const text = await recognize(worker, image, path)
      if (!done) finish({ status: 'read', value: parse(text) })
    }
    void start(file).catch(unavailable)
  })
}
