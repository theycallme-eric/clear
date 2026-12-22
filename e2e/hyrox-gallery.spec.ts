import { expect, test } from './fixtures'

for (const width of [390, 320]) for (const skin of ['clear', 'mono']) {
  test(`@hx-gallery attached tabs at ${width} in ${skin}`, async ({ page, visit }) => {
    await page.setViewportSize({ width, height: width === 320 ? 520 : 844 })
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        if (!document.documentElement) return
        observer.disconnect()
        const root = document.documentElement.style
        root.setProperty('--label-xs-size', '16px', 'important')
        root.setProperty('--label-xs-line-height', '20px', 'important')
      })
      observer.observe(document, { childList: true })
    })
    await visit('/gallery/app?component=FolderTabCard')
    await page.locator('.clr-dev-gallery__chrome').getByRole('radio', { name: skin, exact: true }).tap()
    await expect(page.locator('.folder-tabs__label').first()).toHaveCSS('font-size', '16px')
    for (const size of [2, 3, 4, 'long']) for (const layout of ['Inset', 'Full bleed']) {
      const list = page.getByRole('tablist', { name: layout + ' ' + size, exact: true })
      const tabs = list.getByRole('tab')
      const count = size === 'long' ? 4 : Number(size)
      await expect(tabs).toHaveCount(count)
      const labels = await tabs.allTextContents()
      const check = async (index: number) => {
        const current = tabs.nth(index)
        await expect(current).toBeFocused()
        await expect(current).toHaveAttribute('aria-selected', 'true')
        const panel = page.locator('[id="' + await current.getAttribute('aria-controls') + '"]')
        await expect(panel).toHaveAttribute('aria-labelledby', (await current.getAttribute('id'))!)
        await expect(panel).toContainText(labels[index])
        expect(await tabs.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect())
          .every((r, i, rects) => r.left >= 0 && r.right <= innerWidth && r.width > 0 &&
            (!i || r.top > rects[i-1].top || (r.top === rects[i-1].top && r.left > rects[i-1].left))))).toBe(true)
        expect(await tabs.allTextContents()).toEqual(labels)
      }
      for (let i = 0; i < count; i++) {
        if (size === 'long' && i === 1) {
          await expect(tabs.nth(i)).toBeDisabled()
          await tabs.nth(i).tap({ force: true })
          await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
          continue
        }
        await tabs.nth(i).tap()
        await check(i)
      }
      await page.keyboard.press('Home')
      await check(0)
      await page.keyboard.press('ArrowRight')
      await check(size === 'long' ? 2 : 1)
      await page.keyboard.press('End')
      await check(count - 1)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

for (const reducedMotion of ['reduce', 'no-preference'] as const) {
  test(`@hx-gallery day dialogs and prescriptions ${reducedMotion}`, async ({ page, visit }) => {
    await page.emulateMedia({ reducedMotion })
    await visit('/gallery/app?component=FlexiblePlan')
    await expect(page.locator('.hx-run-facts')).toContainText('5 km')
    await expect(page.locator('.hx-workout-overview')).toBeVisible()
    for (const name of [/Choose day:/, /Edit plan/]) {
      const opener = page.locator('.clr-dev-gallery__stage').first().getByRole('button', { name })
      await page.evaluate(() => {
        document.body.dataset.motion = ''
        document.addEventListener('animationstart', event => {
          if (event.target instanceof Element && event.target.matches('dialog > .clr-bleed'))
            document.body.dataset.motion += event.animationName
        })
      })
      await opener.focus()
      await page.keyboard.press('Enter')
      const dialog = page.locator('dialog:modal')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('heading', { level: 2 })).toHaveCount(1)
      await expect(dialog.getByRole('heading', { level: 3 }).first()).toBeVisible()
      if (reducedMotion === 'no-preference') await expect(page.locator('body')).toHaveAttribute('data-motion', /clr-phosphor-in/)
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(opener).toBeFocused()
      await expect(page.locator('body')).toHaveAttribute('data-motion', reducedMotion === 'reduce' ? /^$/ : /clr-phosphor-out/)
    }
  })
}

test('@hx-gallery connected calendar, workout library and progress', async ({ page, visit }) => {
  const specimens = page.locator('.clr-dev-gallery__specimen')
  for (const owner of ['MonthCalendar', 'PlanCalendar']) {
    await visit('/gallery/app?component=' + owner)
    await expect(specimens).toHaveCount(2)
    for (const specimen of await specimens.all()) {
      await expect(specimen.getByRole('heading', { level: 4 })).toHaveCount(1)
      await expect(specimen.getByRole('heading', { level: 5 })).toHaveCount(1)
    }
  }
  await page.getByRole('button', { name: /December 25/ }).tap()
  await expect(page.getByRole('button', { name: /Choose day:/ })).toBeVisible()
  await visit('/gallery/app?component=WorkoutLibrary')
  for (const name of ['Upper body', 'Variation A', 'Upper body A 45 minutes'])
    await page.getByLabel(name, { exact: true }).or(page.getByText(name, { exact: true })).first().tap()
  await expect(page.locator('.clr-dev-gallery__stage').first().locator('.hx-workout-overview')).toContainText('Anchor')
  await visit('/gallery/app?component=TrainingProgress')
  await expect(page.getByText('Running pace', { exact: true }).first()).toBeVisible()
  await expect(page.locator('.hy-progress-chart').first()).toBeVisible()
})
