import { readFileSync } from 'node:fs'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { SKINS, setSkin } from '../design-system/skin'
import { SegmentedChoice } from '../ui/SegmentedChoice'
import { GALLERY_ENTRIES } from './gallery-registry'

const originalSkin = document.documentElement.getAttribute('data-skin')
afterEach(() => {
  if (originalSkin === null) document.documentElement.removeAttribute('data-skin')
  else document.documentElement.setAttribute('data-skin', originalSkin)
})

function gallery() {
  const entry = GALLERY_ENTRIES.find(item => item.component === 'SegmentedChoice')
  if (!entry) throw new Error('Missing SegmentedChoice gallery registration')
  for (const { Render } of entry.specimens) render(<Render />)
}

it.each(SKINS)('touch moves one persistent fill through every position in %s', async skin => {
  setSkin(skin, { persist: false })
  const user = userEvent.setup()
  gallery()
  const locked = screen.getByRole('group', { name: 'Locked duration in minutes' })
  for (const button of within(locked).getAllByRole('button')) expect(button).toBeDisabled()
  expect(within(locked).getByRole('button', { pressed: true })).toHaveTextContent('45 min')
  for (const [name, labels] of [
    ['Activity', ['Run', 'Strength']],
    ['Duration in minutes', ['30 min', '45 min', '60 min']],
    ['Trend activity', ['Runs', 'Strength']],
    ['Weight unit', ['lb', 'kg']],
  ] as const) {
    const group = screen.getByRole('group', { name })
    expect(group.closest('[data-skin]')).toHaveAttribute('data-skin', skin)
    expect(group.closest('.clr-chamfer')).toHaveClass('clr-chamfer--selection', 'clr-chamfer--sm')
    const buttons = within(group).getAllByRole('button')
    expect(buttons.map(button => button.textContent)).toEqual(labels)
    const fill = group.querySelector<HTMLElement>('.clr-segmented__fill')!
    expect(parseFloat(fill.style.width)).toBeCloseTo(100 / labels.length)
    for (const [index, target] of buttons.entries()) {
      await user.pointer({ keys: '[TouchA]', target })
      expect(group.querySelector('.clr-segmented__fill')).toBe(fill)
      expect(fill.style.transform).toBe('translateX(' + index * 100 + '%)')
      expect(within(group).getAllByRole('button', { pressed: true })).toEqual([target])
      expect(within(group).getAllByRole('button', { pressed: false })).toHaveLength(labels.length - 1)
      expect(group.querySelectorAll('svg')).toHaveLength(1)
      expect(target.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    }
  }
})

it('keeps keyboard focus on the activated button and skips locked choices', async () => {
  const user = userEvent.setup()
  const options = [{ value: 'lb', label: 'Pounds' }, { value: 'kg', label: 'Kilograms' }] as const
  const onChange = vi.fn()
  const view = (value: string) => <>
    <SegmentedChoice label="Locked" value="lb" options={options} disabled onChange={onChange} />
    <SegmentedChoice label="Units" value={value} options={options} onChange={onChange} />
  </>
  const { rerender } = render(view('lb'))
  const locked = screen.getByRole('group', { name: 'Locked' })
  for (const target of within(locked).getAllByRole('button')) {
    expect(target).toBeDisabled()
    await user.pointer({ keys: '[TouchA]', target })
  }
  const [lb, kg] = within(screen.getByRole('group', { name: 'Units' })).getAllByRole('button')
  await user.tab()
  expect(lb).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(onChange).not.toHaveBeenCalled()
  await user.tab()
  await user.keyboard(' ')
  expect(onChange).toHaveBeenCalledExactlyOnceWith('kg')
  expect(lb).toHaveAttribute('aria-pressed', 'true')
  rerender(view('kg'))
  expect(kg).toHaveFocus()
  expect(kg).toHaveAttribute('aria-pressed', 'true')
  await user.tab({ shift: true })
  await user.keyboard('{Enter}')
  expect(onChange).toHaveBeenLastCalledWith('lb')
})

it('only animates the fill and check when motion is allowed', () => {
  const css = readFileSync('src/ui/SegmentedChoice.css', 'utf8')
  expect(css).toContain('grid-auto-columns: minmax(0, 1fr)')
  expect(css).toContain('color: var(--text-secondary)')
  expect(css).toContain('solid var(--selection-a400)')
  expect(css).toContain('background: var(--selection-a200)')
  expect(css).toContain('color: var(--text-selected)')
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(css)
  const motion = Array.from(sheet.cssRules).filter(rule => /animation:|transition:/.test(rule.cssText))
  expect(motion).toHaveLength(1)
  expect(motion[0].cssText).toContain('(prefers-reduced-motion: no-preference)')
  expect(motion[0].cssText).toContain('transform var(--dur-fast) var(--step-4)')
  expect(motion[0].cssText).toContain('clr-cut-in var(--dur-cut) var(--step-2)')
})
