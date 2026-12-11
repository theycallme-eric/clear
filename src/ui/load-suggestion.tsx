/**
 * The suggestion surface on Review: the quiet action a supported target
 * carries under its movement, the dialog it opens to put the athlete's own
 * weight in the suggestion's place for this session, and the status the whole
 * surface shows while its read is settling or has failed.
 *
 * V4 TASK-014 (REQ-014, UI-D04): the number is no longer here. The suggested
 * starting load is the prepared decision, shown in the movement's own target
 * row (`MovementIdentity`'s load slot, through `review.ts`) — `3 × 8–12 reps ·
 * 25 lb per hand` — and accepted with its provenance at Start. This file
 * decides treatment only:
 *
 *   * **The action says whose number the row holds.** `Suggested` while the
 *     suggestion stands, `Your weight` once the athlete has put their own in
 *     its place; its accessible name carries the load, so the meaning is heard
 *     with the number. No session count, delta, date or rule: the approved
 *     minimal scope adds no Last row, badge, comparison or paragraph.
 *   * **The override is this session's.** The field says so, in the
 *     suggestion's unit and per-hand meaning, and all it does is hand a weight
 *     back to the screen, which accepts it through `acceptTargets`. Nothing
 *     here can reach a prepared record or a logged set.
 *   * **No guidance, no action.** A prescription without a supported target
 *     has no entry, and its row renders nothing here.
 */
import { useState, type CSSProperties } from 'react'

import {
  Button,
  Input,
  Pencil,
  TextAction,
  WeightPlate,
} from '../design-system/index'
import type { AppError } from '../state/errors'
import {
  OVERRIDE_LABEL,
  OVERRIDE_SCOPE_NOTE,
  SUGGESTION_LABEL,
  parseOverride,
  type LoadOverride,
} from '../state/load-suggestions'
import { targetLoadText, type PreparedTarget } from '../state/v4-accepted-target'
import { AppDialog } from './app-dialog'
import { ErrorView, LoadingView } from './view-state'

export const APPLY_OVERRIDE_LABEL = 'Use this weight'
export const CLEAR_OVERRIDE_LABEL = 'Use the suggestion'
export const CLOSE_LABEL = 'Close'
export const OVERRIDE_INVALID_TEXT = 'Enter a weight above zero.'
export const SUGGESTIONS_LOADING_LABEL = 'Reading load history'
export const SUGGESTIONS_ERROR_TITLE = 'Suggested weights didn’t load'
export const SUGGESTIONS_RETRY_LABEL = 'Retry'

const STACK_STYLE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 'var(--spacing-200)',
}

// ─────────────────────────────────────────────────────────────────────────────
// Readings
// ─────────────────────────────────────────────────────────────────────────────

/** The override as an accepted load would state it: the suggestion's unit and per-hand meaning. */
function overrideText(target: PreparedTarget, override: LoadOverride): string {
  return targetLoadText({ value: override.weight, unit: override.unit, per_hand: target.suggested.per_hand })
}

/**
 * The target's reading in words: `Suggested 25 lb per hand`, or
 * `Your weight 30 lb per hand · suggested 25 lb per hand`.
 */
function targetSummary(target: PreparedTarget, override: LoadOverride | null = null): string {
  const suggested = targetLoadText(target.suggested)
  return override === null
    ? `${SUGGESTION_LABEL} ${suggested}`
    : `${OVERRIDE_LABEL} ${overrideText(target, override)} · ${SUGGESTION_LABEL.toLowerCase()} ${suggested}`
}

// ─────────────────────────────────────────────────────────────────────────────
// The affordance
// ─────────────────────────────────────────────────────────────────────────────

export interface LoadSuggestionButtonProps {
  readonly target: PreparedTarget
  readonly override: LoadOverride | null
  readonly onOpen: () => void
}

/** The action's own row, starting at the row's edge. */
const ACTION_STYLE: CSSProperties = {
  alignSelf: 'flex-start',
  textAlign: 'start',
  paddingBlock: 'var(--spacing-100)',
}

/**
 * One supported target's action: the public `TextAction`, the quietest action
 * a card holds, so it adds no frame inside the section's card and keeps the
 * 40px target. The glyph and the word say whose number the row holds; the
 * whole reading is the accessible name.
 */
export function LoadSuggestionButton({ target, override, onOpen }: LoadSuggestionButtonProps) {
  return (
    <TextAction
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-label={targetSummary(target, override)}
      data-target-source={override === null ? 'suggestion' : 'override'}
      style={ACTION_STYLE}
    >
      {override === null ? <WeightPlate size={16} /> : <Pencil size={16} />}
      <span>{override === null ? SUGGESTION_LABEL : OVERRIDE_LABEL}</span>
    </TextAction>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// The dialog
// ─────────────────────────────────────────────────────────────────────────────

export interface LoadSuggestionDialogProps {
  readonly target: PreparedTarget
  readonly override: LoadOverride | null
  readonly open: boolean
  readonly onClose: () => void
  /** A weight for this session only, in the suggestion's unit. */
  readonly onOverride: (override: LoadOverride) => void
  readonly onClearOverride: () => void
}

/**
 * The athlete's own weight for this session, in place of the suggestion: the
 * target's reading, and the one field that replaces it. Optional — closing it
 * changes nothing, and the suggestion stands.
 */
export function LoadSuggestionDialog({
  target,
  override,
  open,
  onClose,
  onOverride,
  onClearOverride,
}: LoadSuggestionDialogProps) {
  const [draft, setDraft] = useState(
    override === null ? '' : String(override.weight),
  )
  const [invalid, setInvalid] = useState(false)
  const { unit, per_hand: perHand } = target.suggested

  function apply() {
    const weight = parseOverride(draft)
    if (weight === null) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    onOverride({ weight, unit })
    onClose()
  }

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={`${OVERRIDE_LABEL} · ${target.name}`}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {CLOSE_LABEL}
          </Button>
          {override !== null && (
            <Button
              variant="secondary"
              onClick={() => {
                setDraft('')
                onClearOverride()
                onClose()
              }}
            >
              {CLEAR_OVERRIDE_LABEL}
            </Button>
          )}
          <Button variant="primary" onClick={apply}>
            {APPLY_OVERRIDE_LABEL}
          </Button>
        </>
      }
    >
      <div style={STACK_STYLE}>
        <p style={{ margin: 0 }}>{targetSummary(target, override)}</p>
        <Input
          label={`${OVERRIDE_LABEL} (${unit}${perHand === true ? ' per hand' : ''})`}
          type="number"
          inputMode="decimal"
          value={draft}
          onChange={(value) => {
            setDraft(value)
            setInvalid(false)
          }}
          helperText={OVERRIDE_SCOPE_NOTE}
          errorText={invalid ? OVERRIDE_INVALID_TEXT : undefined}
        />
      </div>
    </AppDialog>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// The surface's own states
// ─────────────────────────────────────────────────────────────────────────────

export type LoadSuggestionsStatusProps =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: AppError; readonly onRetry: () => void }

/**
 * The loading and error states of the prepared-record read, through the
 * shared state renderers: a card of their own beside the briefing's cards, or
 * that card's content when a caller places them inside one. They qualify one
 * part of the briefing rather than replace it: the workout is still readable
 * and still startable while suggestions are missing.
 */
export function LoadSuggestionsStatus(props: LoadSuggestionsStatusProps) {
  if (props.status === 'loading') {
    return <LoadingView label={SUGGESTIONS_LOADING_LABEL} />
  }

  return (
    <ErrorView
      error={props.error}
      title={SUGGESTIONS_ERROR_TITLE}
      actionLabel={SUGGESTIONS_RETRY_LABEL}
      onRetry={props.onRetry}
    />
  )
}
