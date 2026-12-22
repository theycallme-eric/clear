import { syntheticApp } from './effects/crt-live/harness'
import { expect, test } from './fixtures'

for (const skin of ['clear', 'mono'] as const) {
  test(`@hx-home-tabs Home keeps the selected workout panel attached in ${skin}`, async ({
    page, visit, baseURL, checkA11y,
  }) => {
    const app = await syntheticApp(page, new URL(baseURL!).origin, { skin, effects: 'off' })
    await page.setViewportSize({ width: 390, height: 844 })
    await visit('/?keep=1')
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-skin', skin)
    const card = page.locator('.folder-tab-card')
    await expect(card).toHaveCount(1)
    await expect(card.locator('.clr-card')).toHaveCount(0)
    const tabs = card.getByRole('tablist').getByRole('tab')
    await expect(tabs).toHaveText(['Recent workouts', 'Favorites'])
    const selected = async (i: number) => {
      const tab = tabs.nth(i)
      const panel = card.getByRole('tabpanel')
      await expect(tab).toHaveAttribute('id', 'home-workout-tabs-tab-' + i)
      await expect(tab).toHaveAttribute('aria-selected', 'true')
      await expect(tab).toHaveAttribute('tabindex', '0')
      await expect(tabs.nth(1 - i)).toHaveAttribute('tabindex', '-1')
      await expect(tabs.nth(1 - i)).toHaveAttribute('aria-selected', 'false')
      await expect(tab).toHaveAttribute('aria-controls', 'home-workout-tabs-panel-' + i)
      await expect(panel).toHaveAttribute('id', 'home-workout-tabs-panel-' + i)
      await expect(panel).toHaveAttribute('aria-labelledby', 'home-workout-tabs-tab-' + i)
      await expect(panel).toContainText(i ? 'No favorites yet' : 'No workouts yet')
      await expect(page).toHaveURL(i ? '/?keep=1&tab=favorites' : '/?keep=1')
      await expect(tab).toBeFocused()
      await expect(tab).toBeInViewport()
    }
    const attached = async () => {
      await expect(card.locator('.clr-rail__cue:visible')).toHaveCount(0)
      await expect.poll(() => card.evaluate((frame) => {
        const list = frame.querySelector('[role=tablist]')!
        const rail = frame.querySelector('.clr-rail__scroller')!
        const contour = frame.querySelector('path.folder-tabs__paint')!.getAttribute('d')!
        // The outside edge runs straight from the upper corner to the row baseline.
        const diagonal = contour.match(/(?:^|\s)(?:M|H) ([\d.]+)(?: ([\d.]+))? L ([\d.]+) ([\d.]+)/)
        if (!diagonal) return false
        const [, x1, y1, x2, y2] = diagonal
        const rise = Math.abs(Number(y1 ?? list.clientHeight) - Number(y2))
        const border = parseFloat(getComputedStyle(frame).getPropertyValue('--border-width'))
        return Math.abs(rise + border - list.clientHeight) < 1 && Math.abs(Math.abs(+x2 - +x1) - rise) < 1 &&
          rail.scrollWidth <= rail.clientWidth + 1 &&
          [...list.children].every((tab) => {
            const r = tab.getBoundingClientRect()
            const label = tab.querySelector('.folder-tabs__label')!
            const l = label.getBoundingClientRect()
            return r.left >= 0 && r.right <= innerWidth && r.width > 0 &&
              Math.abs(l.left + l.right - r.left - r.right) < 1 &&
              getComputedStyle(label).textAlign === 'center' && label.scrollWidth <= label.clientWidth + 1
          })
      })).toBe(true)
    }
    await tabs.first().tap()
    await selected(0)
    await attached()
    await tabs.last().tap()
    await selected(1)
    await page.keyboard.press('ArrowLeft')
    await selected(0)
    await page.setViewportSize({ width: 320, height: 520 })
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--label-xs-size', '18px', 'important')
    })
    await page.keyboard.press('ArrowRight')
    await selected(1)
    await expect(card.locator('.folder-tabs__label').first()).toHaveCSS('font-size', '18px')
    await expect(card.locator('.folder-tabs--rows')).toBeVisible()
    await attached()
    const [left, right] = await tabs.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width))
    expect(Math.abs(left - right)).toBeLessThan(1)
    const scroller = page.locator('.clr-scroll-region__scroller').filter({ has: card })
    await scroller.evaluate(node => node.scrollTo(0, node.scrollHeight))
    await expect.poll(() => scroller.evaluate(node => node.scrollTop)).toBeGreaterThan(0)
    await selected(1)
    const focus = page.locator('.clr-focus-brackets')
    await expect(focus).toHaveCSS('opacity', '1')
    await expect(focus).toBeInViewport()
    await expect.poll(() => focus.evaluate(node => {
      const bounds = node.getBoundingClientRect()
      const tab = document.activeElement!.getBoundingClientRect()
      return Math.abs(bounds.left + bounds.right - tab.left - tab.right) < 3 &&
        Math.abs(bounds.top + bounds.bottom - tab.top - tab.bottom) < 3
    })).toBe(true)
    await checkA11y()
    await page.keyboard.press('Home')
    await selected(0)
    await page.keyboard.press('End')
    await selected(1)
    app.assertReadOnly()
  })
}
