/**
 * EXE-02 — one prescription, performed: what it asks for, what has been logged
 * against it, and the control that logs the next set.
 *
 * This is the IA's `ActiveExerciseCard` interior (IA.md §3), and it is its own
 * component rather than part of the standard renderer because every structure
 * that logs sets composes it — a superset's A1/A2, a circuit's numbered
 * movements. That also makes it the single place `logSet` is called from in the
 * presentation layer, which is the property `src/test/set-logging-ownership`
 * asserts: one writer, one row, written at log time.
 *
 * Everything it displays is read from the prescription's columns through
 * `prescription.ts` — the target kind decides whether the screen says `8`,
 * `8–10` or `15-12-9-6-3`, and the modality decides whether the field the user
 * fills in is reps, seconds or a distance in its own unit. No string is parsed
 * anywhere in this file, because there is no string to parse.
 *
 * The card's hierarchy is fixed (REQ-008): the movement heading with its
 * subordinate `Set X/Y` counter, the prescription and equipment, the compact
 * saved results with their Edit controls, a timed set's countdown (B05-06),
 * the Rest entry action, then the coaching disclosure. The fields are not on the card at all: Rest opens the
 * shared half-sheet (`set-logging-sheet.tsx`, REQ-009) and starts the
 * prescribed rest when none is running (REQ-012); the sheet's own Log set N is
 * the only save. The draft it edits lives here, so collapsing the sheet loses
 * nothing. The draft includes
 * the set's optional effort (`set-effort.tsx`, REQ-011), which starts every
 * new set unanswered and is recorded only by Log set.
 *
 * It is drawn with the shared block frame's parts (`block-renderers-frame.tsx`)
 * and with no frame of its own: the block it sits in is the card, so composing
 * it can never nest one.
 *
 * Two smaller rules the spec is explicit about, both visible here:
 *   · rest is never rendered as `Rest: 0s` — no rest is no line
 *     (`superset-circuit-clarity.md` §8);
 *   · a warmup set carries the word "Warmup", not a tint: colour is never the
 *     only cue.
 *
 * The set list also says where each set has *got to* (EXE-07). A set held by
 * the durable queue is drawn — the user performed it — but never as though the
 * database had it, and the difference is a word and a glyph before it is a hue.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'

import type { Enums } from '../data/database.types'

import {
  AlertTriangle,
  Button,
  Checkbox,
  CircleCheck,
  Input,
  Pencil,
  RefreshCw,
} from '../design-system/index'
import {
  exerciseName,
  modalityLabel,
  type PrescribedColumns,
  type PrescribedModality,
  prescribedSetCount,
  prescriptionText,
  restText,
  type SetCountBlock,
  targetForSet,
  targetText,
} from '../state/prescription'
import { incrementFor } from '../state/progression'
import { movementCountdownSeconds } from '../state/movement-countdown'
import { useWorkoutExperiencePresentation } from './workout-experience-presentation'
import { prescribedRestSeconds, useRestTimer } from '../state/rest'
import { distinctLoadText, equipmentName, targetRowLoad } from '../state/review'
import { acceptedTargetPrefill } from '../state/v4-accepted-target'
import type { AcceptedTargetSource } from '../state/v4-contracts'
import {
  prefillFrom,
  useSetLogging,
  type LoggedSet,
  type PerformedSet,
  type SetPrefill,
  type SetSyncStatus,
} from '../state/set-logging'
import type { ExerciseProgress } from '../state/workout-progress'
import { AppDialog } from './app-dialog'
import { BlockPanel } from './block-renderers-frame'
import { ActionGroup } from './composition'
import { ExerciseCoaching } from './exercise-coaching'
import { MovementCountdown } from './movement-countdown'
import { Select } from './select'
import { SetEffortChoice, SetEffortReading, type SetEffort } from './set-effort'
import { LoggingOverlay } from './logging-overlay'
import { SetLoggingSheet, SetMeasurementRow } from './set-logging-sheet'
import { useSetLoggingSheetPlacement } from './set-logging-sheet-context'
import {
  focusIsInSetSheet,
  setSheetTitle,
  useSaveConfirmation,
  type SetSheetConfirmation,
} from './set-save-confirmation'

type WeightUnit = Enums<'weight_unit'>

export interface ExerciseSetLoggerProps {
  exercise: ExerciseProgress
  /**
   * The label that names this movement's place in its block — `A1` in a
   * superset, `1.` in a circuit. Omitted for a standard block, where the
   * movement has no partner to be distinguished from.
   */
  ordinal?: string
  /**
   * Whether this movement states its own rest. False where rest belongs to the
   * block instead — a superset rests once after both movements, so a per-
   * movement line would state a rest the user is not meant to take
   * (`superset-circuit-clarity.md` §2). The prescription's `rest_seconds` is
   * untouched either way; this decides only who says it.
   */
  statesRest?: boolean
  /**
   * The containing movement's own countdown view, when that movement holds a
   * clock that must outlive this logger (a circuit row's optional load
   * entry). Given, it is drawn in the countdown's place and the logger holds
   * none of its own, so there is never a second movement clock.
   */
  countdown?: ReactNode
  /**
   * The running rest the entry sheet shows at its top, where the containing
   * block owns that rest (a circuit's rest between rounds). Omitted, the sheet
   * shows the shell's running rest, as everywhere else.
   */
  sheetRest?: ReactNode
  /**
   * The rest this movement's Rest action starts (EXE-05, REQ-012), in
   * seconds. Omitted, it is the rest the movement states — its own
   * `rest_seconds` when `statesRest`, none otherwise — so the rest the card
   * says and the rest the bar starts cannot disagree. Null starts none.
   */
  restSeconds?: number | null
  /**
   * Who logs this movement's next set. `'self'` is its own Log set; `'round'`
   * is a superset's one Log round (REQ-016), which then also names the set
   * number the round is entering, so the card's `Set X/Y` and the round agree.
   * Saved rows keep their own Edit either way.
   */
  logging?: 'self' | { readonly round: number }
  /**
   * The block this movement is performed in, where its set count reads the
   * block (`statedSets`): a superset member with no `sets` of its own is its
   * superset's rounds, so its `Set X/Y` counts the rounds Review states.
   * Omitted, the prescription's own columns are the whole count.
   */
  block?: SetCountBlock
  /** The grouped logger's available fallback after its edited row is removed. */
  onReturnToRound?: () => void
  /**
   * Insertion interface for correcting a saved set (TASK-011 supplies it).
   * Given, each saved row carries an Edit control that opens the same sheet in
   * edit mode, and Save correction hands the corrected set here. Omitted, no
   * Edit control is drawn: a control that saved nothing would be a lie.
   */
  onCorrectSet?: (exerciseId: string, corrected: PerformedSet) => void
  /**
   * Opens the new-set sheet as the logger mounts. A circuit row is opened for
   * logging by one deliberate tap, and that tap is the sheet's (REQ-017).
   */
  openSheetOnMount?: boolean
}

export function ExerciseSetLogger({
  exercise,
  ordinal,
  statesRest = true,
  countdown,
  sheetRest,
  restSeconds,
  logging = 'self',
  block,
  onReturnToRound,
  onCorrectSet,
  openSheetOnMount = false,
}: ExerciseSetLoggerProps) {
  const { logSet, loggedSets, isSaving, weightUnit, correctSet, clearSet } = useSetLogging()
  const correctable = onCorrectSet !== undefined || correctSet !== undefined
  const restTimer = useRestTimer()
  const presentation = useWorkoutExperiencePresentation()
  // Round 7 (owner decision 1): under the presentation's logging dialog every
  // entry is held by `LoggingOverlay`; without one (a renderer alone) it is
  // the half-sheet, drawn in place.
  const inDialog = presentation?.loggingOverlay !== undefined
  const sheet = useSetLoggingSheetPlacement(exercise.exerciseId)
  const logButton = useRef<HTMLButtonElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const returnAfterClear = useRef(false)
  // A3 TASK-106: the dialog stays drawn from opening until the native dialog
  // has closed — closed, not removed while open — so it plays its exit and
  // hands focus back before it goes.
  const [held, setHeld] = useState(openSheetOnMount)
  // What a dialog closing itself goes on showing on its way out: its title
  // and, at rest end, the confirmation it held — never the next entry's form.
  const [leaving, setLeaving] = useState<{ title: string; confirmation?: SetSheetConfirmation } | null>(null)
  // Where focus goes once the dialog has closed (the workout behind it is
  // inert until then): the entry action, or a correction's Edit.
  const pendingFocus = useRef<{ rowRemoved: boolean; toEdit: boolean } | null>(null)

  // On mount only (the setter is stable): a later collapse is the athlete's
  // and is kept. Not one-shot, so a strict remount — whose cleanup closes the
  // sheet — opens it again.
  const openOnMount = useRef(openSheetOnMount)
  const openSheet = sheet.setOpen
  useEffect(() => {
    if (openOnMount.current) openSheet(true)
  }, [openSheet])

  const prescription = exercise.prescription
  const logged = loggedSets(exercise.exerciseId)
  const prescribed = prescribedSetCount(prescription, block)
  const logsSelf = logging === 'self'
  const setNumber = logging === 'self' ? nextSetNumber(logged) : logging.round
  const rest = statesRest ? restText(prescription.rest_seconds) : null
  const name = exerciseName(prescription.exercise_id)
  const title = ordinal === undefined ? name : `${ordinal} ${name}`
  const equipment = equipmentName(prescription.equipment_used)
  const guidance = presentation?.suggestedLoads?.[prescription.exercise_id]
  // V4 TASK-014/015: the ordinary target row's one reading — a conditioning
  // range (`20–25 lb per hand`), an accepted target (`25 lb per hand`), or the
  // prescription's own guidance.
  const load = distinctLoadText(guidance === undefined ? targetRowLoad(prescription, weightUnit) : guidance, equipment)

  const unloaded = incrementFor(prescription.equipment_used, 'kg') === null
  const restOnEntry = prescribedRestSeconds(
    restSeconds !== undefined ? restSeconds : statesRest ? prescription.rest_seconds : null,
  )
  // A partner's partial round does not log this movement or rearm its clock.
  // Keep prescription indexing by the owning movement's recorded set number,
  // including intentional round gaps, rather than by the pair's next round.
  const countdownSetNumber = logsSelf
    ? setNumber
    : logged.reduce((highest, set) => Math.max(highest, set.setNumber), 0) + 1
  const countdownSeconds = countdown === undefined
    ? movementCountdownSeconds(prescription, countdownSetNumber)
    : null

  // The entry being made. It outlives the sheet, so a collapse and a reopen
  // hand back exactly what was typed; it starts over only when the shell's set
  // list moves the set number on.
  const prefill = entryPrefill(logged, prescription)
  const fresh = newDraft(setNumber, prefill, prescription)
  const [draft, setDraft] = useState<SetDraft>(fresh)
  const entry = draft.key === fresh.key ? draft : fresh

  // A correction in progress, when the caller can save one. It names the row
  // it was opened on by id, so it can only ever save over that observation.
  const [correction, setCorrection] = useState<SetDraft | null>(null)
  const correctedSet =
    correction === null || !correctable
      ? undefined
      : logged.find((set) => editKey(set) === correction.key)
  // The wrong-movement recovery, armed: the set a confirmed clear removes.
  const [clearing, setClearing] = useState<LoggedSet | null>(null)
  const edit =
    correction === null || correctedSet === undefined
      ? null
      : { set: correctedSet, draft: correction }
  const mode = edit === null ? 'new' : 'edit'
  const sheetSetNumber = edit === null ? setNumber : edit.set.setNumber

  // TASK-020 (C46; R07, R17): an accepted Log set N is confirmed beside the
  // running rest rather than replaced by set N + 1's form. The rest ending
  // closes the dialog; Close log ends it early; Rest opens the next entry.
  const saved = useSaveConfirmation({
    open: sheet.open,
    editing: edit !== null,
    recorded: (entry) => logged.some((set) => set.setNumber === entry),
    // No rest prescribed and none running: nothing to wait for (A3 TASK-106).
    restPrescribed: restOnEntry !== null,
    onRestEnd: () => {
      const inSheet = focusIsInSetSheet()
      setLeaving({ title: overlayTitle, confirmation })
      sheet.setOpen(false)
      if (inSheet) returnFocus()
    },
  })
  const confirmedSet =
    edit !== null || saved.confirmed === null
      ? undefined
      : logged.find((set) => set.setNumber === saved.confirmed)
  // The saved set read back from the shell's list: values, effort, sync status.
  const confirmation: SetSheetConfirmation | undefined =
    confirmedSet === undefined
      ? undefined
      : { entryName: `set ${confirmedSet.setNumber}`, reading: <SavedSetLine set={confirmedSet} /> }
  const overlayTitle = setSheetTitle({ mode, entryName: `set ${sheetSetNumber}`, confirmation })
  const sheetModality = edit === null ? prescription.modality : edit.draft.modality

  /**
   * The Rest action (REQ-012): open the new-entry sheet and, when no rest is
   * running, start the prescribed one, so the sheet shows it before anything
   * is logged. A rest already running is the one being reopened — it keeps its
   * remaining time. No rest prescribed starts none, and nothing is logged.
   */
  const openNew = () => {
    setCorrection(null)
    // A deliberate Rest is the next entry: any confirmation is over (AC-037:
    // logging access is independent of rest, so a running rest carries on
    // inside the dialog while set N + 1 is entered).
    saved.reset()
    const resting = restTimer.rest !== null && restTimer.remainingSeconds > 0
    if (restOnEntry !== null && !resting) {
      restTimer.start({ exerciseId: exercise.exerciseId, label: name, seconds: restOnEntry })
    }
    setHeld(true)
    setLeaving(null)
    sheet.setOpen(true)
  }

  // TASK-019 (cross-family seam): closing a saved-set correction with the
  // log's X or Escape returns focus to the Edit that opened it. Any other
  // return keeps the entry's own action.
  const returnFocusNow = (rowRemoved = false, toEdit = false) => {
    if (toEdit && !rowRemoved && editButton.current?.isConnected) editButton.current.focus()
    else if (logsSelf) logButton.current?.focus()
    else if (!rowRemoved && editButton.current?.isConnected) editButton.current.focus()
    else onReturnToRound?.()
  }

  // TASK-043, A3 TASK-106: while the logging dialog is open the workout behind
  // it is inert, so the card's control cannot take focus until the native
  // dialog has closed — however it closed: its X, Escape, a finished
  // correction, a cleared set, or the rest ending. The return waits for it.
  const returnFocus = (rowRemoved = false, toEdit = false) => {
    if (inDialog) pendingFocus.current = { rowRemoved, toEdit }
    else returnFocusNow(rowRemoved, toEdit)
  }

  const afterDialogClose = () => {
    setHeld(false)
    setLeaving(null)
    const pending = pendingFocus.current
    pendingFocus.current = null
    if (pending !== null) returnFocusNow(pending.rowRemoved, pending.toEdit)
  }

  const collapse = () => {
    // An early close ends the confirmation: the rest ending will not reopen
    // anything, and the next Rest opens the next entry (R07).
    saved.reset()
    setLeaving({ title: overlayTitle })
    sheet.setOpen(false)
    returnFocus(false, edit !== null)
  }

  const overlayOpen = sheet.open && (logsSelf || edit !== null)
  // While the dialog closes itself it goes on showing the confirmation it held.
  const shownConfirmation = inDialog && !overlayOpen ? leaving?.confirmation : confirmation

  // The entry itself — the new set, or the correction of a saved one — or,
  // once saved, its confirmation in the form's place.
  const sheetForm = (
    <SetSheetForm
      key={mode}
      mode={mode}
      confirmation={shownConfirmation}
      rest={sheetRest}
      setNumber={sheetSetNumber}
      exerciseName={name}
      context={[title, prescriptionText(prescription, block), equipment].join(' · ')}
      draft={edit === null ? entry : edit.draft}
      onDraft={edit === null ? setDraft : setCorrection}
      referenceUnit={
        edit !== null
          ? edit.set.weightUnit
          : prefill !== null && prefill.weight !== null ? prefill.weightUnit : undefined
      }
      weightUnit={weightUnit}
      measureLabel={modalityLabel(edit === null ? prescription : {
        ...prescription,
        modality: sheetModality,
        distance_unit: edit.set.distanceUnit,
      })}
      modality={sheetModality}
      showLoad={
        !unloaded || (edit === null ? (prefill?.weight ?? null) : edit.set.weight) !== null
      }
      saving={edit === null && isSaving(exercise.exerciseId)}
      onSubmit={(performed) => {
        if (edit !== null) {
          const corrected = { ...unshownMeasurements(edit.set, sheetModality), ...performed }
          if (onCorrectSet !== undefined) onCorrectSet(exercise.exerciseId, corrected)
          else correctSet?.(exercise.exerciseId, edit.set.id, corrected)
          setCorrection(null)
          if (!logsSelf) collapse()
          return
        }
        // The save only: a running rest carries on, and none is started. A
        // set the shell refuses keeps its entry and is never confirmed; an
        // accepted one is confirmed once the shell's list holds it.
        if (logSet(exercise.exerciseId, performed)) saved.confirm(sheetSetNumber)
      }}
      onCancel={() => {
        setCorrection(null)
        // With no new-set entry of its own, a finished correction closes.
        if (!logsSelf) collapse()
      }}
      onClear={edit === null || clearSet === undefined ? undefined : () => setClearing(edit.set)}
      onCollapse={() => collapse()}
    />
  )

  // REQ-013: a set logged against the wrong movement is cleared here, after
  // confirmation, and logged again on the right one with its own Log set.
  // Nothing is moved: the result is removed, and only this one. TASK-043: in
  // the logging dialog the confirmation is drawn inside it, so it opens over
  // the log in the top layer and in document order alike.
  const clearDialog = (
    <AppDialog
      open={clearing !== null}
      critical
      title={clearing === null ? undefined : `Clear set ${clearing.setNumber} of ${name}?`}
      onClose={() => setClearing(null)}
      onAfterClose={() => {
        if (!returnAfterClear.current) return
        returnAfterClear.current = false
        // Background controls remain inert until the native dialog closes.
        returnFocus(true)
      }}
      actions={
        <>
          <Button variant="secondary" onClick={() => setClearing(null)}>
            Keep set
          </Button>
          <Button
            variant="critical"
            onClick={() => {
              if (clearing !== null) clearSet?.(exercise.exerciseId, clearing.id)
              setClearing(null)
              setCorrection(null)
              if (inDialog) {
                // The logging dialog closes with it; focus returns once it has.
                setLeaving({ title: overlayTitle })
                returnFocus(true)
              } else returnAfterClear.current = true
              sheet.setOpen(false)
            }}
          >
            Clear set
          </Button>
        </>
      }
    >
      {clearing === null ? null : <p style={{ margin: 0, fontFamily: 'var(--font-data)' }}>{loggedSetText(clearing)}</p>}
    </AppDialog>
  )

  return (
    <BlockPanel.Movement
      title={title}
      counter={setNumber > prescribed ? `Extra set ${setNumber}` : `Set ${setNumber}/${prescribed}`}
      detail={statesRest || prescription.target_kind === 'sequence' ? prescriptionText(prescription, block) : targetText(prescription)}
      load={load}
      context={equipment}
    >
      {/*
        Tempo stays in the prescription's structured columns; it is not
        printed here (REQ-009). No rest is no line.
      */}
      {rest === null ? null : <BlockPanel.Note>{rest}</BlockPanel.Note>}

      <LoggedSetList
        sets={logged}
        onEdit={
          !correctable
            ? undefined
            : (set, trigger) => {
              editButton.current = trigger
              // Reopening the row a minimised correction was opened on hands
              // that correction back; any other row starts from its result.
              setCorrection((current) =>
                current !== null && current.key === editKey(set)
                  ? current
                  : editDraft(set, prescription.modality),
              )
              setHeld(true)
              setLeaving(null)
              sheet.setOpen(true)
            }
        }
      />

      {/*
        REQ-014, B05-06: a timed set counts down here, on the movement, above
        its Rest entry, whatever the sheet is doing. Keyed to the set it times,
        so the next set starts from its own prescribed seconds; running out
        records nothing.
      */}
      {countdown ?? (countdownSeconds === null ? null : (
        <MovementCountdown
          key={`${countdownSetNumber}:${countdownSeconds}`}
          seconds={countdownSeconds}
          movement={name}
        />
      ))}

      {/* A superset's movements are entered together, by the block's Log round. */}
      {logsSelf ? (
        <ActionGroup>
          <Button
            buttonRef={logButton}
            variant="secondary"
            aria-expanded={sheet.open}
            onClick={openNew}
          >
            Rest
          </Button>
        </ActionGroup>
      ) : null}

      {inDialog ? sheet.place(
        // Round 7's logging dialog: its title is the entry's one title, its X
        // and Escape the entry's one collapse. The form is drawn only while
        // open; the draft lives here, so closing loses nothing.
        <LoggingOverlay
          open={overlayOpen}
          title={overlayOpen || leaving === null ? overlayTitle : leaving.title}
          onClose={() => collapse()}
          onAfterClose={afterDialogClose}
        >
          {overlayOpen || shownConfirmation !== undefined ? sheetForm : null}
          {clearDialog}
        </LoggingOverlay>,
        held,
      ) : (logsSelf || edit !== null) && sheet.place(sheetForm)}

      {inDialog ? null : clearDialog}

      {/*
        No swap control here (U37): a movement is swapped in Review, before the
        session exists, and never from the card of a workout in progress.
      */}

      {/*
        EXE-05. Its own component with its own reads and write, so a panel
        whose library read failed leaves the set form above it untouched.
      */}
      <ExerciseCoaching exercise={exercise} />
    </BlockPanel.Movement>
  )
}

/** The lowest set number not yet recorded — set 1 for an untouched movement. */
function nextSetNumber(logged: readonly LoggedSet[]): number {
  let candidate = 1
  const taken = new Set(logged.map((set) => set.setNumber))
  while (taken.has(candidate)) candidate += 1
  return candidate
}

// ─────────────────────────────────────────────────────────────────────────────
// What is already recorded
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The sets behind the user, compact, each with its Edit control where a
 * correction can be saved. An untouched movement draws no list and no
 * placeholder sentence: its counter already says `Set 1/3`.
 */
function LoggedSetList({
  sets,
  onEdit,
}: {
  sets: readonly LoggedSet[]
  onEdit?: (set: LoggedSet, trigger: HTMLButtonElement) => void
}) {
  if (sets.length === 0) return null

  return (
    <ol
      aria-label="Logged sets"
      style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 'var(--spacing-100)' }}
    >
      {[...sets]
        .sort((left, right) => left.setNumber - right.setNumber)
        .map((set) => (
          <li
            key={set.id}
            style={{
              fontFamily: 'var(--font-data)',
              display: 'flex',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 'var(--spacing-100)',
            }}
          >
            <span>{loggedSetText(set)}</span>
            <SetEffortReading value={set.effort} />
            <SyncBadge status={set.status} />
            {onEdit === undefined ? null : (
              <Button
                variant="quiet"
                size="sm"
                icon={<Pencil size={16} />}
                aria-label={`Edit set ${set.setNumber}`}
                onClick={(event) => onEdit(set, event.currentTarget)}
                style={{ marginInlineStart: 'auto' }}
              >
                Edit
              </Button>
            )}
          </li>
        ))}
    </ol>
  )
}

/** What each status says and which glyph carries it. */
const SYNC_BADGE: Record<SetSyncStatus, { label: string; icon: ReactNode; color: string }> = {
  logged: { label: 'Saved', icon: <CircleCheck />, color: 'var(--icon-toast-positive)' },
  syncing: { label: 'Saving', icon: <RefreshCw />, color: 'var(--icon-toast-info)' },
  failed: { label: 'On this device only', icon: <AlertTriangle />, color: 'var(--icon-toast-negative)' },
}

/**
 * Where one set has got to (EXE-07). A set the database has not confirmed is
 * never drawn as though it had, and the difference is carried by a word and a
 * glyph before it is carried by a hue — colour is never the only cue.
 */
function SyncBadge({ status }: { status: SetSyncStatus }) {
  const badge = SYNC_BADGE[status]

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 'var(--spacing-100)',
        color: badge.color,
        fontSize: 'var(--label-xs-size)',
        letterSpacing: 'var(--tracking-data)',
      }}
    >
      <span aria-hidden="true" style={{ display: 'flex' }}>
        {badge.icon}
      </span>
      {badge.label}
    </span>
  )
}

/**
 * TASK-020 (C46): the confirmation's reading of one saved set — the same
 * formatter, effort reading and sync status as its row on the card, so the
 * dialog never says more than the shell's list does (EXE-07: a queued or
 * refused set is never drawn as stored). `name` prefixes a superset round's
 * movement, whose actuals are each its own.
 */
function SavedSetLine({ set, name }: { set: LoggedSet; name?: string }) {
  return (
    <p
      style={{
        margin: 0,
        fontFamily: 'var(--font-data)',
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 'var(--spacing-100)',
      }}
    >
      <span>{name === undefined ? loggedSetText(set) : `${name} · ${loggedSetText(set)}`}</span>
      <SetEffortReading value={set.effort} />
      <SyncBadge status={set.status} />
    </p>
  )
}

/**
 * One recorded set, in the units it was recorded in. A null field says
 * nothing — it was not recorded, which is not the same as zero — and zero is
 * printed, because a failed attempt is a result (DATA_MODEL §8).
 */
export function loggedSetText(set: LoggedSet): string {
  const parts: string[] = [`Set ${set.setNumber}`]

  if (set.reps !== null) parts.push(`${set.reps} reps`)
  if (set.durationSeconds !== null) parts.push(`${set.durationSeconds} sec`)
  if (set.distance !== null) {
    parts.push(`${set.distance} ${set.distanceUnit ?? ''}`.trim())
  }
  if (set.weight !== null) parts.push(`${set.weight} ${set.weightUnit}`)
  if (set.isWarmup) parts.push('Warmup')

  return parts.join(' · ')
}

// ─────────────────────────────────────────────────────────────────────────────
// The entry
// ─────────────────────────────────────────────────────────────────────────────

/**
 * What the fields hold, as typed. `key` names the set the entry is for —
 * `new:2` or `edit:1` — so an entry for a set already logged is never reused.
 */
interface SetDraft {
  readonly key: string
  /** Edit retains the measurement being changed even if its prescription differs. */
  readonly modality: PrescribedModality
  readonly weight: string
  readonly measure: string
  /** A unit the athlete chose or committed to by typing; never converted. */
  readonly chosenUnit?: WeightUnit
  /** This set's own effort answer; `null` is unanswered, never a middle choice. */
  readonly effort: SetEffort | null
}

/**
 * What the next entry starts from: the last set actually performed, else —
 * V4 TASK-014 — the accepted target, as the first set's editable starting
 * weight in its own unit. Neither is an observation until the athlete presses
 * Log set; with neither (no guidance, nothing logged) the weight starts blank.
 * The accepted target is never written by this, and a different weight logged
 * is that set's own actual.
 */
function entryPrefill(logged: readonly LoggedSet[], prescription: AcceptedTargetSource): SetPrefill | null {
  const performed = prefillFrom(logged)
  if (performed !== null) return performed
  const target = acceptedTargetPrefill(prescription)
  return target === null
    ? null
    : { weight: target.weight, weightUnit: target.unit, reps: null, durationSeconds: null, distance: null }
}

/**
 * The next set's starting entry. The weight is the last set actually
 * performed — the next set is usually the same weight, and retyping it is the
 * friction this screen exists to remove. The measure is the prescription's
 * reps or seconds for this set, as an editable suggestion; with no prescribed
 * number it is the last set performed. Neither is an observation until the
 * athlete presses Log set.
 */
function newDraft(
  setNumber: number,
  prefill: SetPrefill | null,
  prescription: PrescribedColumns,
): SetDraft {
  return {
    key: `new:${setNumber}`,
    modality: prescription.modality,
    weight: numberField(prefill?.weight),
    measure: numberField(
      suggestedMeasure(prescription, setNumber) ?? measurePrefill(prefill, prescription.modality),
    ),
    // Each set is asked afresh: the last set's answer is not this one's.
    effort: null,
  }
}

/** A correction's key: the row it was opened on, never just its set number. */
function editKey(set: LoggedSet): string {
  return `edit:${set.id}`
}

/** A saved set, back in the fields, in the unit and values it was saved with. */
function editDraft(set: LoggedSet, prescribedModality: PrescribedModality): SetDraft {
  const modality = observedModality(set, prescribedModality)
  return {
    key: editKey(set),
    modality,
    weight: numberField(set.weight),
    measure: numberField(measurePrefill(set, modality)),
    chosenUnit: set.weightUnit,
    effort: set.effort,
  }
}

/** A correction opens an actual measurement, never an unrelated prescribed value. */
function observedModality(set: LoggedSet, prescribed: PrescribedModality): PrescribedModality {
  if (measurePrefill(set, prescribed) !== null) return prescribed
  if (set.reps !== null) return 'reps'
  if (set.durationSeconds !== null) return 'time'
  if (set.distance !== null) return 'distance'
  return prescribed
}

/** The compact field changes one measurement; other recorded values stay intact. */
function unshownMeasurements(set: LoggedSet, shown: PrescribedModality): Partial<PerformedSet> {
  return {
    ...(shown !== 'reps' && set.reps !== null ? { reps: set.reps } : {}),
    ...(shown !== 'time' && set.durationSeconds !== null ? { durationSeconds: set.durationSeconds } : {}),
    ...(shown !== 'distance' && set.distance !== null ? { distance: set.distance } : {}),
  }
}

/**
 * The prescribed number for this set, where the prescription states reps or
 * seconds: a fixed target or this set's ladder rung, and the bottom of a range
 * — the least the prescription asks for, never more than it asked.
 */
function suggestedMeasure(prescription: PrescribedColumns, setNumber: number): number | null {
  if (prescription.modality === 'distance') return null
  const target = targetForSet(prescription, setNumber)
  if (target === null) return null

  switch (target.kind) {
    case 'fixed':
      return target.value
    case 'range':
      return target.min
    case 'sequence':
      return null
  }
}

interface SetSheetFormProps {
  mode: 'new' | 'edit'
  setNumber: number
  exerciseName: string
  context: string
  draft: SetDraft
  onDraft: (draft: SetDraft) => void
  /** The observed number's own unit, where the entry started from one. */
  referenceUnit: WeightUnit | undefined
  weightUnit: WeightUnit | null
  measureLabel: string
  modality: PrescribedModality
  /** False for an unloaded movement with no load to carry forward. */
  showLoad: boolean
  saving: boolean
  /** TASK-020: the set just saved, confirmed in the form's place. */
  confirmation?: SetSheetConfirmation
  onSubmit: (performed: PerformedSet) => void
  onCancel: () => void
  /** Edit mode, where the shell can clear a saved set: arms the confirmation. */
  onClear?: () => void
  onCollapse: () => void
  /** The containing block's running rest, shown in place of the shell's. */
  rest?: ReactNode
}

/**
 * The set the user is in, and the two things they can say about it — the
 * weight and the measure. Both are optional: a set logged with neither is a
 * set performed and not measured, and nothing here blocks the workout on it.
 *
 * Weight, Unit and the measure sit on one row. Changing the unit relabels the
 * number and never converts it; an unloaded movement omits both load fields.
 * A write that the shell refuses leaves every field exactly as typed, because
 * the entry is only replaced once the shell's list moves the set number on.
 */
function SetSheetForm({
  mode,
  confirmation,
  setNumber,
  exerciseName: name,
  context,
  draft,
  onDraft,
  referenceUnit,
  weightUnit,
  measureLabel,
  modality,
  showLoad,
  saving,
  onSubmit,
  onCancel,
  onClear,
  onCollapse,
  rest,
}: SetSheetFormProps) {
  const entry = readEntry({ mode, setNumber, draft, referenceUnit, weightUnit, modality, showLoad })

  // The sheet submits through the shared helper (CORE-05): this says only
  // whether the set was accepted, and the caret follows a refusal.
  const submit = (): boolean => {
    if (entry.performed === null || saving) return false
    onSubmit(entry.performed)
    return true
  }

  return (
    <SetLoggingSheet
      mode={mode}
      setNumber={setNumber}
      confirmation={confirmation}
      formLabel={`${mode === 'edit' ? 'Edit' : 'Log'} set ${setNumber} of ${name}`}
      context={context}
      rest={rest}
      measures={
        <SetMeasureFields
          entry={entry}
          draft={draft}
          onDraft={onDraft}
          measureLabel={measureLabel}
          modality={modality}
          showLoad={showLoad}
        />
      }
      effort={
        <SetEffortChoice
          setNumber={setNumber}
          value={draft.effort}
          onChange={(effort) => onDraft({ ...draft, effort })}
        />
      }
      saving={saving}
      blocked={entry.performed === null}
      onSubmit={submit}
      onCancel={onCancel}
      onClear={onClear}
      onCollapse={onCollapse}
    />
  )
}

/** What a draft says once read: the unit it is in, what is wrong, the set. */
interface SetEntryReading {
  readonly selectedUnit: WeightUnit | null
  readonly weightInvalid: boolean
  readonly measureInvalid: boolean
  /** The set the fields describe, or `null` while a field must refuse it. */
  readonly performed: PerformedSet | null
}

/**
 * The fields, as a set. Both measurements are optional — an empty field is
 * `null`, never zero — and an unreadable or negative one refuses the set
 * rather than logging it as not recorded.
 */
function readEntry({
  mode,
  setNumber,
  draft,
  referenceUnit,
  weightUnit,
  modality,
  showLoad,
}: {
  mode: 'new' | 'edit'
  setNumber: number
  draft: SetDraft
  referenceUnit: WeightUnit | undefined
  weightUnit: WeightUnit | null
  modality: PrescribedModality
  showLoad: boolean
}): SetEntryReading {
  // Zero is an observation too. A row with no observed weight supplies no
  // reference unit; an untouched empty form can follow the profile as it loads.
  const selectedUnit = draft.chosenUnit ?? referenceUnit ?? weightUnit
  const weightValue = showLoad ? parsed(draft.weight) : null
  const measureValue = parsed(draft.measure)

  const weightInvalid = weightValue === 'invalid' || isNegative(weightValue)
  const measureInvalid = measureValue === 'invalid' || isNegative(measureValue)

  return {
    selectedUnit,
    weightInvalid,
    measureInvalid,
    performed: weightInvalid || measureInvalid ? null : {
      setNumber,
      ...(showLoad && selectedUnit !== null && (mode === 'edit' || selectedUnit !== weightUnit)
        ? { weightUnit: selectedUnit } : {}),
      ...(typeof measureValue === 'number' ? measureField(measureValue, modality) : {}),
      ...(typeof weightValue === 'number' ? { weight: weightValue } : {}),
      // A new set states an effort only when one was chosen. A correction
      // states it either way, so a cleared answer is handed over as null.
      ...(mode === 'edit' || draft.effort !== null ? { effort: draft.effort } : {}),
    },
  }
}

/**
 * Weight, Unit and the measure, on one row. Changing the unit relabels the
 * number and never converts it; an unloaded movement omits both load fields.
 */
function SetMeasureFields({
  entry,
  draft,
  onDraft,
  measureLabel,
  modality,
  showLoad,
  validating = true,
}: {
  entry: SetEntryReading
  draft: SetDraft
  onDraft: (draft: SetDraft) => void
  measureLabel: string
  modality: PrescribedModality
  showLoad: boolean
  /** Excluded grouped drafts remain editable without constraining a partner's form. */
  validating?: boolean
}) {
  const { selectedUnit, weightInvalid, measureInvalid } = entry

  return (
    <SetMeasurementRow>
      {showLoad ? (
        <Input
          label="Weight"
          type="number"
          inputMode="decimal"
          // Native badInput validity survives removal of min. An excluded
          // editable draft must not participate in its partner's form at all.
          form={validating ? undefined : ''}
          min={validating ? 0 : undefined}
          step="any"
          value={draft.weight}
          onChange={(value) => {
            // Once the athlete types, a later profile refresh must not relabel
            // their number. Explicit Unit changes below never convert the text.
            onDraft({
              ...draft,
              weight: value,
              ...(selectedUnit !== null ? { chosenUnit: selectedUnit } : {}),
            })
          }}
          invalid={validating && weightInvalid}
          errorText={validating && weightInvalid ? 'Enter a weight of zero or more' : undefined}
        />
      ) : null}
      {showLoad ? (
        <Select
          label="Unit"
          value={selectedUnit ?? ''}
          onChange={(value) => {
            if (value === 'kg' || value === 'lb') onDraft({ ...draft, chosenUnit: value })
          }}
        >
          {selectedUnit === null ? <option value="" disabled>Choose</option> : null}
          <option value="kg">kg</option>
          <option value="lb">lb</option>
        </Select>
      ) : null}
      <Input
        label={measureLabel}
        type="number"
        inputMode={modality === 'distance' ? 'decimal' : 'numeric'}
        form={validating ? undefined : ''}
        min={validating ? 0 : undefined}
        step="any"
        value={draft.measure}
        onChange={(value) => onDraft({ ...draft, measure: value })}
        invalid={validating && measureInvalid}
        errorText={validating && measureInvalid ? 'Enter zero or more' : undefined}
      />
    </SetMeasurementRow>
  )
}

/** A number the user has not typed is an empty field, never a zero. */
function numberField(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value)
}

/**
 * What the field holds: a number, nothing, or something that is not a number.
 * The third is its own answer because an unreadable field must refuse the set
 * rather than log it as not recorded.
 */
function parsed(value: string): number | null | 'invalid' {
  const trimmed = value.trim()
  if (trimmed === '') return null
  const numeric = Number(trimmed)
  return Number.isFinite(numeric) ? numeric : 'invalid'
}

function isNegative(value: number | null | 'invalid'): boolean {
  return typeof value === 'number' && value < 0
}

/** The prefill for whichever measurement this prescription actually asks for. */
function measurePrefill(
  prefill: Pick<SetPrefill, 'reps' | 'durationSeconds' | 'distance'> | null,
  modality: PrescribedModality,
): number | null {
  if (prefill === null) return null

  switch (modality) {
    case 'reps':
      return prefill.reps
    case 'time':
      return prefill.durationSeconds
    case 'distance':
      return prefill.distance
  }
}

/** The measurement lands in the column its modality names, and no other. */
function measureField(
  value: number,
  modality: PrescribedModality,
): Partial<PerformedSet> {
  switch (modality) {
    case 'reps':
      return { reps: value }
    case 'time':
      return { durationSeconds: value }
    case 'distance':
      return { distance: value }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// A superset's round
// ─────────────────────────────────────────────────────────────────────────────

/*
 * REQ-016 — a superset's one Log round: the movements' results, entered
 * separately in one half-sheet and handed to the shell together. It lives
 * here because this file is the presentation layer's one `logSet` caller.
 *
 * Each movement keeps its own fields, in its own unit and modality, and its
 * own effort answer. Nothing typed for one is ever read for another, so a
 * result cannot be copied between partners.
 *
 * What a round records is what the athlete identified, never what the round
 * implies:
 *
 *   · a movement is logged when its **Performed** tick is set, and typing a
 *     result or choosing an effort for it sets that tick — an explicitly
 *     entered result saves without a second gesture;
 *   · a ticked movement with blank fields is performed and not measured, and
 *     its measurements are `null`, never a zero;
 *   · an unticked movement is not logged at all. Blank fields, a prefilled
 *     suggestion, its partner's result and the round's own advance are none
 *     of them evidence that it was performed, so its set stays missing;
 *   · nothing requires both movements. The action waits only for one movement
 *     to log, and an unreadable field refuses the round where it is.
 *
 * Every movement in a round logs the same set number — the round's — so a
 * partner that missed a round keeps a gap at that number rather than having
 * its next result slide into it.
 *
 * The rest is the block's and is started by the block's Rest action, never by
 * the save (EXE-05, REQ-012). The session clock is the shell's, and nothing
 * here reads or restarts it.
 */

/**
 * The round the pair is entering: one past the highest set any of its
 * movements has recorded. A movement that missed a round keeps the gap.
 */
export function supersetRound(sets: readonly (readonly LoggedSet[])[]): number {
  return sets.reduce(
    (highest, logged) => logged.reduce((top, set) => Math.max(top, set.setNumber), highest),
    0,
  ) + 1
}

/** One movement's part of the round entry. */
interface MovementEntry {
  readonly draft: SetDraft
  /** Set only by the athlete — the tick, a typed result or an effort answer. */
  readonly performed: boolean
  /** A deliberate tick permits an observation with no entered measurement or effort. */
  readonly explicitlyPerformed: boolean
  /** Suggestions are not entered results; track only the athlete's fields. */
  readonly enteredWeight: boolean
  readonly enteredMeasure: boolean
}

/**
 * The round's entries, by `workout_exercises.id`, for the round they are for.
 * The block holds it, not the sheet, so collapsing the sheet loses nothing.
 */
export interface RoundDraft {
  readonly round: number
  readonly entries: Readonly<Record<string, MovementEntry>>
}

export interface SupersetRoundSheetProps {
  /** The movements, in prescribed order, each with its block ordinal. */
  movements: readonly { readonly exercise: ExerciseProgress; readonly ordinal: string }[]
  /**
   * The superset, so each movement's line states the rounds Review does for a
   * member with no `sets` of its own (`statedSets`). Omitted, each line reads
   * its prescription alone.
   */
  block?: SetCountBlock
  round: number
  /** The entry so far, or `null` before anything was entered. */
  held: RoundDraft | null
  onHeld: (draft: RoundDraft) => void
  /**
   * TASK-020 (C46; R07): the round just saved, confirmed in the form's place
   * — each logged movement's own actuals and effort, read back — or null for
   * the entry. The block decides when it ends (`useSaveConfirmation`).
   */
  confirmed?: number | null
  /** Log round N was accepted for `round`: every part the shell took. */
  onSaved?: (round: number) => void
  onCollapse: () => void
}

export function SupersetRoundSheet({
  movements,
  block,
  round,
  held,
  onHeld: setHeld,
  confirmed = null,
  onSaved,
  onCollapse,
}: SupersetRoundSheetProps) {
  const { logSet, loggedSets, isSaving, weightUnit } = useSetLogging()

  const parts = movements.map(({ exercise, ordinal }) => {
    const prescription = exercise.prescription
    const prefill = entryPrefill(loggedSets(exercise.exerciseId), prescription)
    const prefilledWeight = prefill !== null && prefill.weight !== null
    const unloaded = incrementFor(prescription.equipment_used, 'kg') === null
    return {
      exercise,
      ordinal,
      name: exerciseName(prescription.exercise_id),
      fresh: newDraft(round, prefill, prescription),
      referenceUnit: prefilledWeight ? prefill.weightUnit : undefined,
      showLoad: !unloaded || prefilledWeight,
    }
  })

  // Collapsing and reopening hands back exactly what was typed. The entry
  // starts over only once the round itself moves on.
  const draft = held !== null && held.round === round ? held : { round, entries: {} }

  const update = (exerciseId: string, entry: MovementEntry) =>
    setHeld({ round, entries: { ...draft.entries, [exerciseId]: entry } })

  const readings = parts.map((part) => {
    const entry = draft.entries[part.exercise.exerciseId] ?? {
      draft: part.fresh,
      performed: false,
      explicitlyPerformed: false,
      enteredWeight: false,
      enteredMeasure: false,
    }
    return {
      part,
      entry,
      reading: readEntry({
        mode: 'new',
        setNumber: round,
        draft: entry.draft,
        referenceUnit: part.referenceUnit,
        weightUnit,
        modality: part.exercise.prescription.modality,
        showLoad: part.showLoad,
      }),
    }
  })

  const chosen = readings.filter(({ entry }) => entry.performed)
  const refused = chosen.some(({ reading }) => reading.performed === null)
  const saving = parts.some((part) => isSaving(part.exercise.exerciseId))

  const submit = (): boolean => {
    if (chosen.length === 0 || refused || saving) return false

    // A round the shell refuses keeps what was typed and is never confirmed
    // (A3). A part already queued is not written twice on a resubmit: the
    // shell answers its set number as recorded.
    let accepted = true
    for (const { part, reading } of chosen) {
      if (reading.performed !== null && !logSet(part.exercise.exerciseId, reading.performed)) accepted = false
    }
    if (!accepted) return false
    onSaved?.(round)
    return true
  }

  // Each movement the round recorded, under its own name; an unticked one
  // was not logged and is not mentioned (TASK-020, TASK-044).
  const savedLines = confirmed === null
    ? []
    : parts.flatMap((part) => {
      const set = loggedSets(part.exercise.exerciseId).find((candidate) => candidate.setNumber === confirmed)
      return set === undefined ? [] : [{ part, set }]
    })
  const confirmation: SetSheetConfirmation | undefined = savedLines.length === 0 || confirmed === null
    ? undefined
    : {
      entryName: `round ${confirmed}`,
      reading: savedLines.map(({ part, set }) => (
        <SavedSetLine key={part.exercise.exerciseId} set={set} name={`${part.ordinal} ${part.name}`} />
      )),
    }

  return (
    <SetLoggingSheet
      mode="new"
      setNumber={round}
      entryName={`round ${round}`}
      confirmation={confirmation}
      formLabel={`Log round ${round} of ${parts.map((part) => part.name).join(' and ')}`}
      context=""
      measures={readings.map(({ part, entry, reading }) => {
        // Entering a result identifies this movement. Clearing a suggestion or
        // the last entered result does not identify a performance with no
        // measurement or effort; that needs an explicit Performed tick. An unticked movement
        // stays excluded through clearing, while its text remains recoverable.
        const enter = (next: SetDraft) => {
          const weightChanged = next.weight !== entry.draft.weight
          const measureChanged = next.measure !== entry.draft.measure
          const enteredWeight = weightChanged ? next.weight.trim() !== '' : entry.enteredWeight
          const enteredMeasure = measureChanged ? next.measure.trim() !== '' : entry.enteredMeasure
          const enteredResult = enteredWeight || enteredMeasure || next.effort !== null
          const addedResult =
            (weightChanged && enteredWeight) ||
            (measureChanged && enteredMeasure) ||
            (next.effort !== null && next.effort !== entry.draft.effort)
          update(part.exercise.exerciseId, {
            draft: next,
            performed: entry.explicitlyPerformed || ((entry.performed || addedResult) && enteredResult),
            explicitlyPerformed: entry.explicitlyPerformed,
            enteredWeight,
            enteredMeasure,
          })
        }
        const prescription = part.exercise.prescription

        return (
          <div
            key={part.exercise.exerciseId}
            role="group"
            aria-label={`${part.ordinal} ${part.name}, set ${round}`}
            className="clr-stack clr-stack--tight clr-round-movement"
          >
            <p style={ROUND_MOVEMENT_STYLE}>
              {[`${part.ordinal} ${part.name}`, prescriptionText(prescription, block)].join(' · ')}
            </p>
            <Checkbox
              label="Performed"
              checked={entry.performed}
              onChange={(performed) => update(part.exercise.exerciseId, {
                ...entry,
                performed,
                explicitlyPerformed: performed,
              })}
            />
            <SetMeasureFields
              entry={reading}
              draft={entry.draft}
              onDraft={enter}
              measureLabel={modalityLabel(prescription)}
              modality={prescription.modality}
              showLoad={part.showLoad}
              validating={entry.performed}
            />
            <SetEffortChoice
              setNumber={round}
              value={entry.draft.effort}
              onChange={(effort) => enter({ ...entry.draft, effort })}
            />
          </div>
        )
      })}
      saving={saving}
      blocked={chosen.length === 0 || refused}
      onSubmit={submit}
      onCollapse={onCollapse}
    />
  )
}

const ROUND_MOVEMENT_STYLE: CSSProperties = {
  margin: 0,
  fontFamily: 'var(--font-data)',
  fontSize: 'var(--label-sm-size)',
  letterSpacing: 'var(--tracking-data)',
}
