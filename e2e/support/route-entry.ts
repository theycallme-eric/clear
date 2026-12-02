import type { Page } from '@playwright/test'

import { expect } from '../fixtures'

/**
 * Waits until a route entry has finished fading its screen in (motion.css `.route-enter-*`, on
 * `main`), so an accessibility scan reads the screen at rest. Scanned mid-fade, axe read the
 * heading at a fraction of its opacity: auth-otp and history-detail reported #525351 on #442b19
 * (1.87:1) with `main` at 25% (2026-11-30). The scan itself is unchanged.
 *
 * This lives beside the specs rather than in `checkA11y` (`e2e/fixtures.ts`): that file is part
 * of TASK-034's capture-driver hash (`FORMAT_DRIVER_FILES`), which the final audit binds to its
 * recorded evidence.
 */
export async function routeEntrySettled(page: Page) {
  await expect.poll(() => page.evaluate(() =>
    [...document.querySelectorAll('main, [class*="route-enter-"]')]
      .flatMap((element) => element.getAnimations())
      .filter((animation) => animation.playState === 'running' &&
        Number.isFinite(Number(animation.effect?.getComputedTiming().endTime))).length),
  { message: 'the route entry never finished before the accessibility scan', timeout: 10_000 }).toBe(0)
}
