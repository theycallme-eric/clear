import { readFileSync } from 'node:fs'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Button, Input } from '../../design-system/index'
import { ActivityLogDialog, type LogDraft, type LogProps, type LogResult } from './ActivityLogDialog'

type Draft = LogDraft & { detail: string }
const run: Draft = { modality: 'run', date: '2026-12-22', time: '', hr: '', detail: '' }
const strength: Draft = { ...run, modality: 'strength', date: '2026-12-20' }
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const click = (name: string | RegExp) => fireEvent.click(button(name))
const input = (label: string) => screen.getByLabelText(label)
const enter = (label: string, value: string) => fireEvent.change(input(label), { target: { value } })

function props(): LogProps<Draft> {
  return {
    owner: 'first', title: 'Add past activity', today: '2026-12-23', initial: run, alternate: strength,
    onClose: vi.fn(), onSave: vi.fn(async () => ({ status: 'saved' as const })),
    modality: ({ draft, patch }) => <Input label={draft.modality === 'run' ? 'Purpose' : 'Workout'}
      value={draft.detail} onChange={detail => patch({ detail })} />,
    movements: ({ draft, patch }) => <Button onClick={() => patch({ detail: draft.detail ? '' : 'Rows' })}>
      {draft.detail ? 'Hide rows' : 'Show rows'}</Button>,
    runImport: () => <Input label="Import" />,
    matching: ({ draft }) => <span>Matches on {draft.date}</span>,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps separate performed dates, metrics and fields and unmounts transient import state', () => {
  const options = props()
  render(<ActivityLogDialog {...options} />)
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
  enter('Import', 'temporary')
  enter('Time', '21:35')
  enter('Avg HR', '151')
  enter('Purpose', 'Easy')
  click(/Performed on/)
  click(/Dec 19,/)
  expect(button(/Performed on, Sat, Dec 19/)).toHaveFocus()
  expect(screen.getByText('Matches on 2026-12-19')).toBeVisible()
  click('Strength')
  expect(screen.queryByLabelText('Import')).toBeNull()
  expect(button(/Performed on, Sun, Dec 20/)).toBeVisible()
  for (const label of ['Time', 'Avg HR', 'Workout']) expect(input(label)).toHaveValue('')
  enter('Time', '1:05:35')
  enter('Avg HR', '125')
  enter('Workout', 'Upper')
  click('Run')
  expect(screen.queryByText('Hide rows')).toBeNull()
  expect(input('Import')).toHaveValue('')
  expect(input('Time')).toHaveValue('21:35')
  expect(input('Avg HR')).toHaveValue('151')
  expect(input('Purpose')).toHaveValue('Easy')
  click('Strength')
  click('Save activity')
  expect(options.onSave).toHaveBeenCalledWith({ ...strength, time: '1:05:35', hr: '125', detail: 'Upper' }, expect.any(AbortSignal))
})

it('validates before writing and preserves failed drafts through explicit conflict review and retry', async () => {
  const options = props()
  const save = vi.fn<LogProps<Draft>['onSave']>()
    .mockRejectedValueOnce(Error('private transport detail'))
    .mockResolvedValueOnce({ status: 'conflict', message: 'Latest time is 5:40.' })
    .mockResolvedValueOnce({ status: 'saved' })
  render(<ActivityLogDialog {...options} initial={{ ...run, date: '2026-12-24' }} onSave={save} />)
  enter('Time', '1:77')
  enter('Avg HR', '251')
  click('Save activity')
  expect(screen.getByRole('alert')).toHaveTextContent(/date/i)
  click(/Performed on/)
  click(/Dec 22,/)
  click('Save activity')
  expect(screen.getByRole('alert')).toHaveTextContent(/mm:ss/)
  enter('Time', '5:33')
  click('Save activity')
  expect(screen.getByRole('alert')).toHaveTextContent(/250/)
  expect(save).not.toHaveBeenCalled()
  enter('Avg HR', '150')
  click('Save activity')
  expect(await screen.findByRole('alert')).toHaveTextContent(/try again/i)
  expect(input('Time')).toHaveValue('5:33')
  click('Save activity')
  expect(await screen.findByRole('alert')).toHaveTextContent(/Latest time/)
  click('Strength')
  click('Run')
  enter('Time', '5:34')
  expect(button('Save activity')).toBeDisabled()
  expect(save).toHaveBeenCalledTimes(2)
  click('Use my draft')
  click('Save activity')
  await waitFor(() => expect(options.onClose).toHaveBeenCalledOnce())
  expect(save.mock.calls[2][0]).toMatchObject({ time: '5:34', hr: '150' })
})

it('blocks duplicate saves and dismissal while pending, ignoring a late reply across account changes', async () => {
  const options = props()
  let finish!: (outcome: LogResult<Draft>) => void
  const save = vi.fn(() => new Promise<LogResult<Draft>>(resolve => { finish = resolve }))
  const view = render(<ActivityLogDialog {...options} onSave={save} />)
  enter('Purpose', 'Private')
  const submit = button('Save activity')
  fireEvent.click(submit)
  fireEvent.click(submit)
  expect(save).toHaveBeenCalledOnce()
  expect(button('Cancel')).toBeDisabled()
  expect(input('Time')).toBeDisabled()
  expect(fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))).toBe(false)
  view.rerender(<ActivityLogDialog {...options} owner="next" />)
  expect(input('Purpose')).toHaveValue('')
  await act(async () => finish({ status: 'saved' }))
  expect(options.onClose).not.toHaveBeenCalled()
  expect(button('Save activity')).toBeEnabled()
})

it('keeps the fixed modality, cancels immediately with reduced motion and restores focus', () => {
  const media = window.matchMedia('')
  vi.spyOn(window, 'matchMedia').mockImplementation(query => ({ ...media, matches: query.includes('reduced-motion') }))
  const options = props()
  const opener = document.createElement('button')
  document.body.append(opener)
  opener.focus()
  render(<ActivityLogDialog {...options} alternate={undefined} />)
  expect(screen.queryByText('Strength')).toBeNull()
  input('Time').focus()
  click('Cancel')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(opener).toHaveFocus()
  expect(options.onClose).toHaveBeenCalledOnce()
  expect(options.onSave).not.toHaveBeenCalled()
  opener.remove()
})

it('remeasures one region on expansion, collapse, picker, error and a short keyboard viewport with scaled text', () => {
  const viewport = Object.assign(new EventTarget(), { height: 480, offsetTop: 0 })
  vi.stubGlobal('visualViewport', viewport)
  const observers = new Map<Element, () => void>()
  vi.stubGlobal('ResizeObserver', class {
    constructor(private measure: () => void) {}
    observe(node: Element) { observers.set(node, this.measure) }
    disconnect() {}
  })
  render(<ActivityLogDialog {...props()} initial={strength} alternate={undefined} />)
  const dialog = screen.getByRole('dialog')
  const host = dialog.querySelector('[data-fitted-scroll]')!
  const content = [...observers.keys()].find(node => node.contains(input('Time')) && node.parentElement?.classList.contains('clr-scroll-region__scroller'))!
  expect(dialog.querySelectorAll('.clr-scroll-region')).toHaveLength(1)
  expect(host).not.toContainElement(screen.getByRole('heading'))
  expect(host).not.toContainElement(button('Save activity'))
  const measure = () => {
    act(() => observers.get(host)!())
    return dialog.querySelectorAll('[data-fitted-scroll-edge]').length
  }
  let available = 210
  Object.defineProperty(host, 'clientHeight', { get: () => available })
  vi.spyOn(content, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 280,
    screen.queryByText('Hide rows') || screen.queryByRole('alert') || screen.queryByText('December 2026') ? 340 : 200))
  expect(measure()).toBe(0)
  click('Show rows')
  expect(measure()).toBe(2)
  click('Hide rows')
  expect(measure()).toBe(0)
  click(/Performed on/)
  expect(measure()).toBe(2)
  click(/Dec 19,/)
  expect(measure()).toBe(0)
  enter('Time', 'bad')
  click('Save activity')
  expect(measure()).toBe(2)
  enter('Time', '2:05')
  expect(measure()).toBe(0)
  dialog.style.fontSize = '150%'
  available = 95
  viewport.height = 315
  viewport.offsetTop = 20
  act(() => viewport.dispatchEvent(new Event('resize')))
  expect(dialog.style.getPropertyValue('--log-height')).toBe('315px')
  expect(dialog.style.getPropertyValue('--log-top')).toBe('20px')
  expect(measure()).toBe(2)
  const css = readFileSync(import.meta.dirname + '/activity-log.css', 'utf8')
  expect(css).toContain('env(safe-area-inset-top)')
  expect(css).toContain('env(safe-area-inset-bottom)')
  expect(css).toContain('auto-fit')
})

it('keeps failed input editable but stops writes to a removed identity', async () => {
  const save = vi.fn<LogProps<Draft>['onSave']>()
    .mockResolvedValueOnce({ status: 'failed', message: 'Check your connection.' })
    .mockResolvedValueOnce({ status: 'blocked', message: 'This entry is unavailable.' })
  render(<ActivityLogDialog {...props()} alternate={undefined} onSave={save}
    validate={draft => draft.detail ? undefined : 'Enter a purpose.'} />)
  click('Save activity')
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a purpose.')
  expect(save).not.toHaveBeenCalled()
  enter('Purpose', 'Tempo')
  click('Save activity')
  expect(await screen.findByRole('alert')).toHaveTextContent('Check your connection.')
  expect(input('Purpose')).toHaveValue('Tempo')
  enter('Purpose', 'Easy')
  click('Save activity')
  expect(await screen.findByRole('alert')).toHaveTextContent('This entry is unavailable.')
  enter('Purpose', 'Long')
  expect(button('Save activity')).toBeDisabled()
  expect(button('Cancel')).toBeEnabled()
  expect(save).toHaveBeenCalledTimes(2)
})
