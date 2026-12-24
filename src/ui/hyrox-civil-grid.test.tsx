import { readFileSync } from 'node:fs'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { GALLERY_ENTRIES } from '../dev/gallery-registry'
import { localToday } from '../state/hyrox/schedule'
import { AppDialog } from './app-dialog'
import { CivilDateField } from './CivilDateField'

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const group = () => screen.queryByRole('group', { name: 'Calendar picker' })

it('uses the plan day across UTC midnight and accepts a leap day by touch', async () => {
  const user = userEvent.setup()
  const change = vi.fn()
  const today = localToday(new Date('2024-03-01T04:00:00Z'), 'America/Los_Angeles')
  render(<AppDialog open title="Log run">
    <CivilDateField label="Performed on" kind="performed" value="2024-02-28"
      today={today} min="2024-02-28" max="2024-03-15" onChange={change} />
  </AppDialog>)
  const trigger = button(/Performed on, Wed, Feb 28, 2024/)
  await user.pointer({ target: trigger, keys: '[TouchA]' })
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  expect(group()?.closest('dialog')).toBe(screen.getByRole('dialog'))
  expect(trigger).toHaveAttribute('aria-controls', group()!.id)
  expect(button('Tue, Feb 27, 2024')).toBeDisabled()
  expect(button('Wed, Feb 28, 2024')).toHaveAttribute('aria-pressed', 'true')
  expect(button('Next month')).toBeDisabled()
  const leap = button('Thu, Feb 29, 2024')
  expect(leap).toHaveAttribute('aria-current', 'date')
  expect(leap).toHaveAttribute('aria-pressed', 'false')
  await user.pointer({ target: leap, keys: '[TouchA]' })
  expect(change.mock.calls).toEqual([['2024-02-29']])
  expect(group()).toBeNull()
  expect(trigger).toHaveFocus()
})

it.each(['schedule', 'race'] as const)('allows a future %s across the year within inclusive bounds', kind => {
  const change = vi.fn()
  render(<CivilDateField label="Date" kind={kind} today="2026-12-23" value=""
    min="2026-12-31" max="2027-01-01" onChange={change} />)
  const trigger = button('Date, choose date')
  fireEvent.click(trigger)
  expect(button('Previous month')).toBeDisabled()
  expect(button(/Dec 30,/)).toBeDisabled()
  expect(button(/Dec 31,/)).toBeEnabled()
  fireEvent.click(button('Next month'))
  expect(button('Next month')).toBeDisabled()
  expect(button(/Jan 2,/)).toBeDisabled()
  fireEvent.click(button('Fri, Jan 1, 2027'))
  expect(change.mock.calls).toEqual([['2027-01-01']])
  expect(trigger).toHaveFocus()
})

it('moves keyboard focus across months and cancels inside the host without committing', async () => {
  const user = userEvent.setup()
  const change = vi.fn()
  const escape = vi.fn()
  render(<div onKeyDown={event => { if (event.key === 'Escape') escape() }}>
    <CivilDateField label="From" kind="performed" today="2025-03-02" value="2025-02-28"
      onChange={change} />
  </div>)
  const trigger = button(/From, Fri, Feb 28/)
  trigger.focus()
  await user.keyboard('{Enter}')
  expect(button('Fri, Feb 28, 2025')).toHaveFocus()
  expect(screen.queryByRole('button', { name: /Feb 29/ })).toBeNull()
  await user.keyboard('{ArrowRight}')
  expect(button(/Mar 1,/)).toHaveFocus()
  expect(button(/Mar 3,/)).toBeDisabled()
  await user.keyboard('{Escape}')
  expect(escape).not.toHaveBeenCalled()
  expect(trigger).toHaveFocus()
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await user.keyboard('{Enter}')
  expect(button('Fri, Feb 28, 2025')).toHaveFocus()
  await user.click(button('Previous month'))
  await user.click(button('Cancel'))
  expect(trigger).toHaveFocus()
  expect(change).not.toHaveBeenCalled()
  expect(group()).toBeNull()
  const css = readFileSync(import.meta.dirname + '/CivilDateField.css', 'utf8')
  expect(css).toMatch(/button:focus-visible\s*\{[^}]*outline:\s*var\(--focus-ring-width\) solid/)
})

it('keeps a stricter performed maximum and disables an impossible range', () => {
  const props = { label: 'Through', today: '2027-01-10', max: '2027-01-05', value: '', onChange: vi.fn() }
  const { rerender } = render(<CivilDateField kind="performed" {...props} />)
  fireEvent.click(button(/Through,/))
  expect(button(/Jan 5,/)).toBeEnabled()
  expect(button(/Jan 6,/)).toBeDisabled()
  rerender(<CivilDateField kind="performed" {...props} min="2027-01-06" />)
  expect(button(/Through,/)).toBeDisabled()
  expect(group()).toBeNull()
})

it('renders the controlled gallery example with no future observations', () => {
  const Example = GALLERY_ENTRIES.find(entry => entry.component === 'CivilDateField')!.specimens[0].Render
  render(<Example />)
  fireEvent.click(button(/Performed on,/))
  expect(button(/Dec 24,/)).toBeDisabled()
  fireEvent.click(button(/Dec 23,/))
  expect(button(/Performed on, Wed, Dec 23, 2026/)).toHaveFocus()
})

it('starts on the plan date east of UTC, ignoring an impossible initial date', async () => {
  const user = userEvent.setup()
  const change = vi.fn()
  const today = localToday(new Date('2026-12-31T15:30:00Z'), 'Asia/Tokyo')
  render(<CivilDateField label="Through" value="2026-02-29" today={today}
    kind="performed" onChange={change} />)
  const trigger = button('Through, choose date')
  await user.click(trigger)
  expect(button('Fri, Jan 1, 2027')).toHaveFocus()
  expect(button(/Jan 2,/)).toBeDisabled()
  await user.keyboard('{ArrowRight}{Enter}')
  expect(change.mock.calls).toEqual([['2027-01-01']])
  expect(trigger).toHaveFocus()
})
