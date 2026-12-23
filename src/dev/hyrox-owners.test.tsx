import { fireEvent, render, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { setSkin, SKINS } from '../design-system/skin'
import { assignedWorkout, strengthCatalog } from '../state/hyrox/recipes'
import { GALLERY_ENTRIES } from './gallery-registry'

function specimen(component: string, state: string) {
  const entry = GALLERY_ENTRIES.find(item => item.component === component)
  const example = entry?.specimens.find(item => item.state === state)
  if (!example) throw new Error(`Missing ${component} gallery state: ${state}`)
  return render(<example.Render />)
}

const originalSkin = document.documentElement.getAttribute('data-skin')
afterEach(() => {
  if (originalSkin === null) document.documentElement.removeAttribute('data-skin')
  else document.documentElement.setAttribute('data-skin', originalSkin)
})

describe.each(SKINS)('HYROX shared owners in %s', skin => {
  it('keeps the empty plan independent of the assigned month while browsing', () => {
    setSkin(skin, { persist: false })
    const empty = specimen('MonthCalendar', 'Empty plan')
    fireEvent.click(within(empty.container).getByRole('button', { name: 'Previous month' }))
    const filled = specimen('MonthCalendar', 'Assigned dates')
    for (const { container } of [empty, filled]) {
      const grid = within(container).getByRole('table', { name: 'December 2026 training overview' })
      expect(within(grid).getAllByRole('columnheader')).toHaveLength(7)
      expect(grid.closest('[data-skin]')).toHaveAttribute('data-skin', skin)
    }
    const unplanned = within(empty.container).getAllByRole('button', { name: /Unplanned/ })
    expect(unplanned).toHaveLength(31)
    const assigned = within(filled.container).getByRole('button', { name: /December 25, Both, To do/ })
    expect(assigned).toHaveAttribute('aria-current', 'date')
    fireEvent.click(assigned)
    expect(within(filled.container).getByRole('heading', { name: 'Easy run' })).toBeVisible()
    expect(within(filled.container).getByRole('heading', { name: 'Upper body · A' })).toBeVisible()
    expect(unplanned[0]).toBeInTheDocument()
  })

  it('attaches the shipped overview destinations in both card layouts', () => {
    setSkin(skin, { persist: false })
    const { container } = specimen('FolderTabCard', 'Short labels')
    for (const layout of ['Inset', 'Full bleed']) {
      const list = within(container).getByRole('tablist', { name: layout + ' 3' })
      const tabs = within(list).getAllByRole('tab')
      expect(tabs.map(tab => tab.textContent)).toEqual(['Plan', 'Workouts', 'Progress'])
      fireEvent.click(tabs[1])
      const panel = document.getElementById(tabs[1].getAttribute('aria-controls')!)
      expect(panel).toBeVisible()
      expect(panel).toHaveAttribute('aria-labelledby', tabs[1].id)
    }
  })
})

it('keeps every written focus, variation and duration addressable by its own assignment', () => {
  const choices = new Set<string>()
  for (const { id, focus, variant, minutes } of strengthCatalog) {
    const workout = assignedWorkout({ strengthId: id, focus, variant, chosenMinutes: minutes })
    expect(workout).toMatchObject({ id, family: focus, variant, targetMinutes: minutes })
    choices.add([focus, variant, minutes].join('/'))
  }
  expect(choices.size).toBe(27)
  expect(strengthCatalog).toHaveLength(27)
})
