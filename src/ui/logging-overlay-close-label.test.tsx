/**
 * V4 TASK-006 (REQ-006, AC-V4-006-01 / -05; gallery clear-workout-v4 @ dbaacf3,
 * UI-D03) — the shared focused dialog's contextual close label.
 *
 * Round 7's `LoggingOverlay` shipped with one fixed X name, `Close log`. The
 * accepted V4 gallery adds an optional `closeLabel` to the same owner so a
 * consumer that is not a log — Generate's Focus dialog, `Close focus` — names
 * its X for what it closes. Everything else is the shared behaviour: the X is
 * still where opening focus lands, it still asks the consumer to close, and a
 * consumer that passes nothing keeps `Close log`.
 */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import { LoggingOverlay } from './logging-overlay'

function Consumer({ closeLabel, title = 'Focus' }: { closeLabel?: string; title?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <LoggingOverlay open={open} title={title} closeLabel={closeLabel} onClose={() => setOpen(false)}>
        <button type="button">Inside</button>
      </LoggingOverlay>
    </>
  )
}

describe('LoggingOverlay closeLabel (V4 TASK-006)', () => {
  it('keeps the X named Close log when no label is given', async () => {
    const user = userEvent.setup()
    render(<Consumer title="Log set 1" />)

    await user.click(screen.getByRole('button', { name: 'Open' }))

    const dialog = screen.getByRole('dialog', { name: 'Log set 1' })
    expect(dialog).toContainElement(screen.getByRole('button', { name: 'Close log' }))
    expect(screen.getByRole('button', { name: 'Close log' })).toHaveFocus()
  })

  it('names the X for what it closes, moves opening focus to it, and closes through it', async () => {
    const user = userEvent.setup()
    render(<Consumer closeLabel="Close focus" />)

    const opener = screen.getByRole('button', { name: 'Open' })
    await user.click(opener)

    const dialog = screen.getByRole('dialog', { name: 'Focus' })
    const close = screen.getByRole('button', { name: 'Close focus' })
    expect(dialog).toContainElement(close)
    expect(screen.queryByRole('button', { name: 'Close log' })).not.toBeInTheDocument()
    expect(close).toHaveFocus()

    await user.click(close)

    // The shared Dialog plays its exit before the native close.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Focus' })).not.toBeInTheDocument())
    expect(opener).toHaveFocus()
  })
})
