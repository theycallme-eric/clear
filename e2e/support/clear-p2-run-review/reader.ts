import type { Locator, Page } from '@playwright/test'
import { expect } from '../../fixtures'

export async function download(page: Page, format: 'png' | 'jpeg') {
  const event = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download ' + format.toUpperCase() }).tap()
  const file = await event
  try {
    expect(file.suggestedFilename() === 'sample-run.' + format).toBe(true)
    const stream = await file.createReadStream()
    const chunks: Buffer[] = []
    for await (const chunk of stream) chunks.push(chunk)
    const buffer = Buffer.concat(chunks)
    const magic = format === 'png' ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255]
    expect(magic.every((v, i) => buffer[i] === v)).toBe(true)
    return async (input: Locator) => {
      try {
        await input.setInputFiles({ name: 'sample.' + format, mimeType: 'image/' + format, buffer })
      } finally {
        buffer.fill(0)
      }
    }
  } finally {
    await file.delete()
  }
}

// Small two-column phone image with distracting numbers and no date.
// Keep pixels and the recognition result in the browser.
export async function portrait(input: Locator) {
  await input.evaluate(async (element: HTMLInputElement) => {
    const canvas = new OffscreenCanvas(600, 1100)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = 'black'
    ctx.font = '32px Arial'
    const rows = [['Outdoor Run'], ['Workout Details'], ['Workout Time', 'Distance'],
      ['25:10', '5 km'], ['Active Calories', 'Total Calories'], ['221 CAL', '269 CAL'],
      ['Avg. Cadence', 'Avg. Pace'], ['172 SPM', '5:02 / km'], ['Avg. Heart Rate'], ['145 BPM'],
      ['Splits'], ['Avg. Heart Rate: 198 BPM'], ['PRIVATEQUARTZ']]
    rows.forEach((row, i) => row.forEach((cell, j) => ctx.fillText(cell, 25 + j * 295, 65 + i * 83)))
    const transfer = new DataTransfer()
    transfer.items.add(new File([await canvas.convertToBlob()], 'privatequartz.png', { type: 'image/png' }))
    canvas.width = canvas.height = 0
    element.files = transfer.files
    element.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

const assets = ['reader.js', 'worker.min.js', 'tesseract-core-lstm.wasm.js', 'eng.traineddata.gz']

export async function watchReader(page: Page, sampleURL: string) {
  const origin = new URL(sampleURL).origin
  let started = 0
  let stopped = 0
  let leaks = 0
  const requests = assets.map(() => 0)
  page.on('worker', worker => {
    started++
    worker.on('close', () => stopped++)
  })
  page.on('console', msg => {
    if (!/^Failed to load resource: net::ERR_FAILED$/.test(msg.text())) leaks++
  })
  page.on('pageerror', () => leaks++)
  page.on('websocket', () => leaks++)
  page.context().on('request', req => {
    const { origin: target, pathname, search } = new URL(req.url())
    const index = assets.findIndex(name => pathname === '/ocr/v7/' + name)
    if (index >= 0) requests[index]++
    const initial = pathname === '/' && /^(?:\?history=(?:empty|linked))?$/.test(search)
    const resource = index >= 0 || /^\/(?:assets\/[\w.-]+\.(?:js|css|woff2?)|sample-run\.(png|jpeg))$/.test(pathname)
    if (target !== origin || req.method() !== 'GET' || req.postDataBuffer() ||
      (!initial && (!resource || search)) || /telemetry|analytics|replay|sentry/i.test(pathname)) leaks++
  })

  await page.addInitScript(() => {
    const urls = new Set<string>()
    const create = URL.createObjectURL
    const revoke = URL.revokeObjectURL
    URL.createObjectURL = blob => {
      const url = create(blob)
      urls.add(url)
      return url
    }
    URL.revokeObjectURL = url => {
      revoke(url)
      urls.delete(url)
    }
    let open = 0
    const decode = window.createImageBitmap
    window.createImageBitmap = new Proxy(decode, {
      async apply(target, receiver, args) {
        const bitmap = await Reflect.apply(target, receiver, args)
        open++
        const close = bitmap.close.bind(bitmap)
        bitmap.close = () => { open--; close() }
        return bitmap
      },
    })
    Object.assign(window, { readerResources: () => urls.size + Math.abs(open) })
  })

  async function released() {
    await expect.poll(() => started - stopped).toBe(0)
    expect(page.workers().length).toBe(0)
    const count = await page.evaluate(async () => {
      const resources = (window as Window & { readerResources?: () => number }).readerResources
      const retained = /privatequartz|outdoor run|active calories|total calories|average cadence:|data:image\/(?:png|jpeg)|blob:/i
      return (resources?.() ?? 1) + localStorage.length + sessionStorage.length +
        (await indexedDB.databases()).length + (await caches.keys()).length +
        document.querySelectorAll('img, canvas').length +
        Array.from(document.querySelectorAll<HTMLInputElement>('input[type=file]'))
          .reduce((n, el) => n + (el.files?.length ?? 0), 0) +
        Number(retained.test(document.body.innerHTML))
    })
    expect(count).toBe(0)
    expect((await page.context().cookies()).length).toBe(0)
    expect(leaks).toBe(0)
  }
  return {
    released,
    async scanned(count = 1) {
      await released()
      expect(started).toBe(count)
      expect(requests).toEqual(assets.map(() => count))
    },
  }
}
