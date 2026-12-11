/**
 * The suggestion surface's own markup (V4 TASK-014, REQ-014), over targets
 * produced by the real `preparedTargets` from stored prepared records. No
 * target here is written by hand: a test that built its own would pass for a
 * screen that did its own arithmetic, and the criterion is that the number is
 * the prepared decision's.
 *
 * Replaced OVR-01c's anchor-only cases (confidence, session count, delta,
 * last session's sets and the rule that fired): that path and its dialog
 * content are gone, and the approved minimal scope adds no such row.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { createError, ErrorCode } from '../state/errors'
import { OVERRIDE_SCOPE_NOTE } from '../state/load-suggestions'
import { preparedTargets, type PreparedTarget } from '../state/v4-accepted-target'
import { sessionAcceptanceSchema, type SessionAcceptance } from '../state/schemas'
import { targetContextRow, targetWorkout } from '../test/v4-target-fixtures'
import { makeSessionAcceptance } from '../test/factories'
import { Card } from './card'
import {
  APPLY_OVERRIDE_LABEL,
  CLEAR_OVERRIDE_LABEL,
  LoadSuggestionButton,
  LoadSuggestionDialog,
  LoadSuggestionsStatus,
  OVERRIDE_INVALID_TEXT,
  SUGGESTIONS_ERROR_TITLE,
  SUGGESTIONS_LOADING_LABEL,
} from './load-suggestion'

const USER = 'a0000001-0000-4000-8000-000000000000'

/** The row's supported target: hold 25 lb per hand, from its stored record. */
function rowTarget(): PreparedTarget {
  const acceptance = sessionAcceptanceSchema.parse(
    makeSessionAcceptance({ date: '2026-12-07', goal_preset: 'balanced', workout: targetWorkout() }),
  ) as SessionAcceptance
  const [target] = [...preparedTargets({ acceptance, contexts: [targetContextRow(USER)], weightUnit: 'lb' }).values()]
  if (target === undefined) throw new Error('expected one target')
  return target
}

describe('the suggested target’s action', () => {
  it('says the row holds the suggestion, with the load in its name and no number, count or date of its own', () => {
    render(<LoadSuggestionButton target={rowTarget()} override={null} onOpen={() => undefined} />)

    const button = screen.getByRole('button', { name: 'Suggested 25 lb per hand' })
    expect(button).toHaveTextContent(/^Suggested$/)
    expect(button).not.toHaveTextContent(/\d/)
    expect(button).toHaveAttribute('aria-haspopup', 'dialog')
    expect(button).toHaveClass('clr-text-action')
    expect(button.querySelector('svg')).not.toBeNull()
  })

  it('says the row holds the athlete’s own weight once overridden, in the suggestion’s meaning', () => {
    render(<LoadSuggestionButton target={rowTarget()} override={{ weight: 30, unit: 'lb' }} onOpen={() => undefined} />)

    const button = screen.getByRole('button', { name: 'Your weight 30 lb per hand · suggested 25 lb per hand' })
    expect(button).toHaveTextContent(/^Your weight$/)
  })

  it('opens on a tap', async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    render(<LoadSuggestionButton target={rowTarget()} override={null} onOpen={onOpen} />)

    await user.click(screen.getByRole('button'))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})

describe('the override dialog', () => {
  function renderDialog(override = null as { weight: number; unit: 'lb' } | null) {
    const onOverride = vi.fn()
    const onClearOverride = vi.fn()
    const onClose = vi.fn()
    render(
      <LoadSuggestionDialog
        open
        target={rowTarget()}
        override={override}
        onClose={onClose}
        onOverride={onOverride}
        onClearOverride={onClearOverride}
      />,
    )
    return { onOverride, onClearOverride, onClose }
  }

  it('states the suggestion and offers one optional field for this session, in its unit and per-hand meaning', () => {
    renderDialog()

    const dialog = screen.getByRole('dialog', { name: 'Your weight · three point row' })
    expect(dialog).toHaveTextContent('Suggested 25 lb per hand')
    expect(within(dialog).getByRole('spinbutton', { name: /Your weight \(lb per hand\)/ })).toHaveValue(null)
    expect(dialog).toHaveTextContent(OVERRIDE_SCOPE_NOTE)
    // No last-session list, rule paragraph or confidence (the approved minimal scope).
    expect(within(dialog).queryAllByRole('listitem')).toHaveLength(0)
    expect(dialog).not.toHaveTextContent(/RPE|Last session|\d+ sessions|confidence|increment/i)
  })

  it('hands back a typed weight in the suggestion’s unit', async () => {
    const user = userEvent.setup()
    const { onOverride, onClose } = renderDialog()

    await user.type(screen.getByRole('spinbutton'), '30')
    await user.click(screen.getByRole('button', { name: APPLY_OVERRIDE_LABEL }))

    expect(onOverride).toHaveBeenCalledWith({ weight: 30, unit: 'lb' })
    expect(onClose).toHaveBeenCalled()
  })

  it('refuses a weight that is not one', async () => {
    const user = userEvent.setup()
    const { onOverride } = renderDialog()

    await user.type(screen.getByRole('spinbutton'), '0')
    await user.click(screen.getByRole('button', { name: APPLY_OVERRIDE_LABEL }))

    expect(onOverride).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toHaveTextContent(OVERRIDE_INVALID_TEXT)
  })

  it('returns to the suggestion when an override is cleared', async () => {
    const user = userEvent.setup()
    const { onClearOverride } = renderDialog({ weight: 30, unit: 'lb' })

    expect(screen.getByRole('dialog')).toHaveTextContent('Your weight 30 lb per hand · suggested 25 lb per hand')
    await user.click(screen.getByRole('button', { name: CLEAR_OVERRIDE_LABEL }))

    expect(onClearOverride).toHaveBeenCalled()
  })
})

describe('the surface’s loading and error states', () => {
  it('announces loading with a ScanLoader', () => {
    render(<LoadSuggestionsStatus status="loading" />)

    const label = screen.getByText(new RegExp(SUGGESTIONS_LOADING_LABEL))
    expect(label).toBeInTheDocument()
    expect(label.closest('[aria-busy="true"]')).not.toBeNull()
    expect(document.querySelectorAll('.clr-card .clr-card')).toHaveLength(0)
  })

  it('renders both states as content of a card that already surrounds them', () => {
    render(
      <Card heading="Briefing">
        <LoadSuggestionsStatus status="loading" />
        <LoadSuggestionsStatus
          status="error"
          error={createError(ErrorCode.PERSISTENCE_READ_FAILED)}
          onRetry={() => undefined}
        />
      </Card>,
    )

    expect(screen.getByRole('status')).toHaveTextContent(SUGGESTIONS_LOADING_LABEL)
    expect(screen.getByRole('alert')).toHaveTextContent(SUGGESTIONS_ERROR_TITLE)
    expect(document.querySelectorAll('.clr-card')).toHaveLength(1)
  })

  it('names the failure and offers a retry', async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    render(
      <LoadSuggestionsStatus
        status="error"
        error={createError(ErrorCode.PERSISTENCE_READ_FAILED)}
        onRetry={onRetry}
      />,
    )

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(SUGGESTIONS_ERROR_TITLE)
    // Standalone it is one card, with the severity glyph beside the words.
    expect(alert.querySelectorAll('.clr-card')).toHaveLength(1)
    expect(alert.querySelector('svg')).not.toBeNull()
    await user.click(within(alert).getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
