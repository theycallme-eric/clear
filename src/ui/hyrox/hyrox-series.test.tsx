import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { localToday } from '../../state/hyrox/schedule'
import { customRange, inRange, preset, seriesFor } from './trend-series'
import { RangeField } from './TrendControls'
import { TrendPlot } from './TrendPlot'

const today = '2026-01-01'
const all = preset('all', today)
const rows = [
  { id: 'a', date: '2025-12-22', value: 140 },
  { id: 'b', date: '2025-12-23', value: 150 },
  { id: 'c', date: '2025-12-24', value: undefined },
  { id: 'd', date: today, value: 139 },
]
const props = { label: 'Heart rate', unit: 'bpm', range: all, read: { status: 'ready', pages: [rows] } } as const

it('AC-054 includes both endpoints across years, leap days and daylight saving transitions', () => {
  expect(inRange(all, '1999-03-02')).toBe(true)
  expect(inRange(all, '2026-01-02')).toBe(false)
  const spring = localToday(new Date('2024-03-12T03:00Z'), 'America/New_York')
  expect(preset('30', spring).from).toBe('2024-02-11')
  expect(preset('60', '2024-11-04').from).toBe('2024-09-06')
  expect(preset('90', today).from).toBe('2025-10-04')
  const same = customRange(today, today, today)!
  expect(inRange(same, today)).toBe(true)
  expect(inRange(same, '2025-12-31')).toBe(false)
  for (const [from, through] of [['', today], [today, ''], [today, '2025-12-31'],
    ['2025-02-29', today], [today, '2026-01-02']]) {
    expect(customRange(from, through, today)).toBeNull()
  }
})

it('AC-054 stages civil dates until Apply, refuses reversed dates and preserves selection on cancel', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(<RangeField range={customRange('2025-12-22', '2025-12-23', today)!}
    onChange={onChange} today={today} />)
  const button = (name: RegExp) => screen.getByRole('button', { name })
  await user.click(button(/Dec 22.*Dec 23/))
  await user.click(button(/^From,/))
  await user.click(button(/Wed, Dec 24/))
  expect(button(/Apply dates/)).toBeDisabled()
  expect(screen.getByRole('alert')).toBeVisible()
  await user.click(button(/Cancel/))
  expect(onChange).not.toHaveBeenCalled()
  await user.click(button(/Dec 22.*Dec 23/))
  await user.click(button(/^Through,/))
  await user.click(button(/^Mon, Dec 22/))
  await user.click(button(/Apply dates/))
  expect(onChange).toHaveBeenCalledWith(customRange('2025-12-22', '2025-12-22', today))
  await user.selectOptions(screen.getByRole('combobox'), '60')
  expect(onChange).toHaveBeenLastCalledWith(preset('60', today))
})

it('AC-055 includes every page, filters by actual day and compares only eligible endpoints', () => {
  const more = Array.from({ length: 30 }, (_, i) => ({ id: String(i), date: '2025-12-29', value: i }))
  const missing = { ...rows[2], date: today }
  const result = seriesFor(all, [[rows[3], missing], more, [rows[0], { ...rows[1], date: '2026-01-02' }]])
  expect(result.points).toHaveLength(32)
  expect(result.points[0].id).toBe('a')
  expect(result.points.at(-1)?.id).toBe('d')
  expect(result.change).toBe(-1)
  expect(seriesFor(customRange(today, today, today)!, [rows]).change).toBeNull()
})

it('AC-055 uses proportional civil spacing and moves the pen across unknown values', () => {
  render(<TrendPlot {...props} />)
  const plot = screen.getByRole('slider')
  const [a, b, d] = Array.from(plot.querySelectorAll('circle'), p => Number(p.getAttribute('cx')))
  expect((b - a) / (d - a)).toBeCloseTo(0.1)
  expect(plot.querySelector('path.hy-progress-chart__line')?.getAttribute('d')?.match(/M/g)).toHaveLength(2)
  expect(screen.getByText(/−1 bpm/)).toBeVisible()
})

it('AC-055 announces independent date, value and unit for keys and touch without changing delta', async () => {
  const user = userEvent.setup()
  render(<><TrendPlot {...props} /><TrendPlot {...props} label="Weight" unit="lb" /></>)
  const plot = screen.getByRole('slider', { name: 'Heart rate over time' })
  const weight = screen.getByRole('slider', { name: 'Weight over time' })
  plot.focus()
  for (const [key, n] of [['Home', 1], ['ArrowLeft', 1], ['ArrowUp', 2], ['ArrowRight', 3],
    ['ArrowDown', 2], ['ArrowLeft', 1], ['End', 3]]) {
    fireEvent.keyDown(plot, { key })
    expect(plot).toHaveAttribute('aria-valuenow', String(n))
  }
  vi.spyOn(plot, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 300, 68))
  await user.pointer({ target: plot, keys: '[TouchA]', coords: { clientX: 47, clientY: 32 } })
  expect(plot.getAttribute('aria-valuetext')).toMatch(/Dec 23, 2025.*150 bpm/)
  expect(weight.getAttribute('aria-valuetext')).toMatch(/Jan 1, 2026.*139 lb/)
  expect(screen.getByText(/−1 bpm/)).toBeVisible()
})

it('AC-055 distinguishes loading, retryable failure, empty and a single baseline', async () => {
  const retry = vi.fn()
  const { rerender } = render(<TrendPlot {...props} read={{ status: 'loading' }} />)
  expect(screen.getByRole('status')).toHaveTextContent(/Loading/)
  rerender(<TrendPlot {...props} read={{ status: 'failed', retry }} />)
  expect(screen.getByRole('alert')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: /Retry/ }))
  expect(retry).toHaveBeenCalledOnce()
  rerender(<TrendPlot {...props} read={{ status: 'ready', pages: [[rows[2]]] }} />)
  expect(screen.getByText(/No readings/)).toBeVisible()
  rerender(<TrendPlot {...props} read={{ status: 'ready', pages: [[rows[1]]] }} />)
  expect(screen.getByText(/150 bpm/)).toBeVisible()
  expect(screen.getByText(/one more/i)).toBeVisible()
  expect(screen.queryByText(/change|across/i)).toBeNull()
})

it('AC-055 keeps distinct same-day entries inspectable even at identical coordinates', async () => {
  const user = userEvent.setup()
  const a = { ...rows[0], id: 'first' }
  const b = { ...a, id: 'second' }
  const onInspect = vi.fn()
  render(<TrendPlot {...props} read={{ status: 'ready', pages: [[a], [b]] }}
    context={point => <span>{point.id}</span>} onInspect={onInspect} />)
  const plot = screen.getByRole('slider')
  vi.spyOn(plot, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 68))
  const tap = () => user.pointer({ target: plot, keys: '[TouchA]', coords: { clientX: 150, clientY: 33 } })
  expect(screen.getByText('second')).toBeVisible()
  await tap()
  expect(screen.getByText('first')).toBeVisible()
  await tap()
  expect(onInspect).toHaveBeenLastCalledWith(b)
  expect(screen.getByText('second')).toBeVisible()
  expect(screen.getByText(/No change across 2 entries/)).toBeVisible()
})
