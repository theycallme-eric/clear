/**
 * Onboarding — `/onboarding`, the Setup route (ONB-01, V4 REQ-003 / UI-D01).
 *
 * IA.md §4: atmosphere `full`, guard `authed + not onboarded`, in from the
 * first verified login, out to `/` on the atomic commit. Composition is
 * 0.14.3's contained form — the shell and its atmosphere are `RootLayout`'s,
 * the header is `Screen`'s single `<h1>` and the only text on the atmosphere,
 * each step is one `Card` holding its own heading, grouped controls and
 * validation line, and navigation is in the measured pinned footer. The
 * review's list drops its own frame because the card already is one.
 *
 * V4 (TASK-003): setup's present job is equipment. Two steps — Equipment (the
 * place's name, its gym setup and its equipment) and Review your setup — under
 * TASK-025's pinned title and progress, which therefore read Step 1 of 2 and
 * Step 2 of 2. No Goal, Experience or Limitations question is asked or held
 * behind one; Save setup commits the place through `complete_setup` with the
 * setup defaults' version and no Experience. A completed athlete never gets
 * here: the `onboarding` guard sends them Home.
 *
 * Everything about the wizard as data is `state/onboarding.ts`: the steps, the
 * vocabularies, the reducer and `toSetupCommit`. This file renders that and
 * owns three things only:
 *
 *   1. **Which step is showing.** A separate index beside the draft, never
 *      inside it, so stepping back cannot discard an answer by construction.
 *   2. **The commit.** One call to `completeSetup` with `toSetupCommit(draft)`
 *      — never a payload assembled here. `complete_setup` is one transaction,
 *      so a failure leaves nothing behind and the retry re-sends the same
 *      draft.
 *   3. **The hand-off.** The rows the commit answers with seed the profile and
 *      locations queries before Home is asked for, so the guard reads an
 *      onboarded profile and Generate's defaults are the place just saved.
 *
 * States (IA.md §4): committing (loading), commit failed (error, draft kept,
 * retry), populated (the step). Empty is n/a — a wizard with no answers yet is
 * still a question. A commit the database refuses as unable to generate
 * (REQ-011) is neither a failure nor a new state: it is the review step with
 * the step's own validation line saying which choice to change.
 */
import { useReducer, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import {
  Button,
  Checkbox,
  ChevronLeft,
  ChevronRight,
  ChoiceGroup,
  Input,
  Progress,
} from '../design-system/index'
import { viabilityFailuresOf } from '../data/viability'
import { useAuth } from '../state/auth-context'
import type { AppError } from '../state/errors'
import {
  blockedReason,
  EMPTY_DRAFT,
  EQUIPMENT,
  labelOf,
  locationName,
  NAME_PLACE_REASON,
  ONBOARDING_STEPS,
  onboardingReducer,
  STEP_TITLES,
  TIERS,
  toSetupCommit,
  type OnboardingAction,
  type OnboardingDraft,
  type OnboardingStep,
  type Option,
} from '../state/onboarding'
import { useQueryClient } from '../state/query'
import type { Location } from '../state/schemas'
import { locationsQueryKey, profileQueryKey, useUserData } from '../state/user-queries'
import { useWorkoutExperiencePresentation } from '../ui/workout-experience-presentation'
import { Card } from '../ui/card'
import { CheckboxGroup } from '../ui/checkbox-group'
import { ActionRow, ListFrame, ListRow, PhoneFooter } from '../ui/composition'
import { ErrorView, LoadingView } from '../ui/view-state'
import { AUTHENTICATED_HOME } from './guards'
import { Screen } from './Screen'

export const ONBOARDING_TITLE = 'Set up CLEAR'
export const COMMITTING_LABEL = 'Saving your setup'
export const COMMIT_FAILED_TITLE = 'Your setup didn’t save'
/** Plain language for the one fact a failed commit guarantees. */
export const COMMIT_FAILED_MESSAGE =
  'Nothing was stored, and your answers are still here. Try again when you’re ready.'
/** The forward action on Equipment. */
export const CONTINUE_LABEL = 'Continue'
/** The commit, on Review your setup. */
export const SAVE_SETUP_LABEL = 'Save setup'
/** The same commit again, after a failed one. */
export const RETRY_SETUP_LABEL = 'Try again'
/** The place's name field on Equipment. */
export const PLACE_NAME_LABEL = 'Place name'
/** The gym setup choice on Equipment. */
export const GYM_SETUP_LEGEND = 'Gym setup'

type Commit =
  | { readonly status: 'idle' }
  | { readonly status: 'committing' }
  | { readonly status: 'failed'; readonly error: AppError }
  /**
   * REQ-011: the commit evaluated the answers and refused them. Not a failure
   * to retry — the same draft is refused again — so it carries the draft it
   * was about, and stops being shown the moment that draft is edited.
   */
  | { readonly status: 'refused'; readonly message: string; readonly draft: OnboardingDraft }

type Direction = 'forward' | 'back'

export function Onboarding() {
  const { user } = useAuth()
  const userData = useUserData()
  const cache = useQueryClient()
  const navigate = useNavigate()

  const presentation = useWorkoutExperiencePresentation()
  // The review app's preview seeds the draft; the product starts from nothing.
  const preview = presentation?.equipmentSetupDraft
  const steps = ONBOARDING_STEPS
  const [draft, dispatch] = useReducer(onboardingReducer, preview ?? EMPTY_DRAFT)
  const [index, setIndex] = useState(0)
  const [direction, setDirection] = useState<Direction>('forward')
  const [commit, setCommit] = useState<Commit>({ status: 'idle' })

  const step = steps[index] ?? 'confirm'
  const blocked = blockedReason(step, draft)
  const commitment = toSetupCommit(draft)
  // The reducer answers the same object for an edit that changes nothing, so
  // identity is exactly "these are still the answers that were refused".
  const refusal =
    commit.status === 'refused' && commit.draft === draft && step === 'confirm'
      ? commit.message
      : null
  const failed = commit.status === 'failed' && step === 'confirm'

  function go(to: number, towards: Direction) {
    setDirection(towards)
    setIndex(Math.min(Math.max(to, 0), steps.length - 1))
  }

  async function submit() {
    if (commitment === null || user === null) return

    setCommit({ status: 'committing' })
    const committed = await userData.completeSetup(commitment)

    if (!committed.ok) {
      setCommit(
        viabilityFailuresOf(committed.error).length > 0
          ? { status: 'refused', message: committed.error.message, draft }
          : { status: 'failed', error: committed.error },
      )
      return
    }

    // Seeded before navigating: the guard on `/` reads this profile, and a
    // stale not-onboarded one would send the user straight back here.
    const locationsKey = locationsQueryKey(user.id)
    const known = cache.getState<Location[]>(locationsKey)
    const others =
      known.status === 'ready'
        ? known.data.filter((location) => location.id !== committed.value.location.id)
        : []
    cache.setData(locationsKey, [committed.value.location, ...others])
    cache.setData(profileQueryKey(user.id), committed.value.profile)

    void navigate(AUTHENTICATED_HOME, { replace: true })
  }

  if (commit.status === 'committing') {
    return (
      // TASK-025 (AC-R025-01), A3 TASK-113: the title stays pinned in Round 7's
      // setup header while the setup commits; nothing joins it, so the header
      // keeps its own closing rule.
      <Screen title={ONBOARDING_TITLE} header={presentation ? { className: 'clr-setup-header' } : undefined}>
        <LoadingView label={COMMITTING_LABEL} />
      </Screen>
    )
  }

  return (
    <Screen
      title={ONBOARDING_TITLE}
      header={presentation ? { className: 'clr-setup-header' } : undefined}
      pinnedHead={presentation ? <div className="clr-setup-progress"><Progress value={index + 1} max={steps.length} label={`Step ${index + 1} of ${steps.length}`} /></div> : undefined}
      pinnedFoot={
        <PhoneFooter>
          {/* U03: equivalent actions share one size; the forward step is the
              primary, and the primary sits first in the stack. */}
          <ActionRow>
            {step === 'confirm' ? (
              <Button
                variant="primary"
                size="lg"
                disabled={commitment === null}
                onClick={() => {
                  void submit()
                }}
              >
                {commit.status === 'failed' ? RETRY_SETUP_LABEL : SAVE_SETUP_LABEL}
              </Button>
            ) : (
              <Button
                variant="primary"
                size="lg"
                disabled={blocked !== null}
                icon={<ChevronRight size={20} />}
                onClick={() => {
                  go(index + 1, 'forward')
                }}
              >
                {CONTINUE_LABEL}
              </Button>
            )}
            {index > 0 && (
              <Button
                variant="secondary"
                size="lg"
                icon={<ChevronLeft size={20} />}
                onClick={() => {
                  go(index - 1, 'back')
                }}
              >
                Back
              </Button>
            )}
          </ActionRow>
        </PhoneFooter>
      }
    >
      <div className="clr-stack">
        {presentation ? null : <Progress
          value={index + 1}
          max={steps.length}
          label={`Step ${index + 1} of ${steps.length}`}
        />}

        <div
          // Keyed so each step enters on its own; never a full-screen replay.
          key={step}
          className={direction === 'forward' ? 'route-enter-forward' : 'route-enter-back'}
        >
          <Card
            heading={STEP_TITLES[step]}
            role={failed || refusal !== null ? 'urgency' : undefined}
          >
            <div className="clr-stack">
              {commit.status === 'failed' && failed && (
                <>
                  <ErrorView error={commit.error} title={COMMIT_FAILED_TITLE} />
                  <p style={{ margin: 0 }}>{COMMIT_FAILED_MESSAGE}</p>
                </>
              )}
              <StepView step={step} draft={draft} dispatch={dispatch} />
              {/* A blank name is said on its own field; anything else here. */}
              {blocked !== null && blocked !== NAME_PLACE_REASON && (
                <p style={{ margin: 0 }}>{blocked}</p>
              )}
              {refusal !== null && (
                <p role="alert" style={{ margin: 0 }}>
                  {refusal}
                </p>
              )}
            </div>
          </Card>
        </div>
      </div>
    </Screen>
  )
}

interface StepProps {
  readonly step: OnboardingStep
  readonly draft: OnboardingDraft
  readonly dispatch: (action: OnboardingAction) => void
}

function StepView({ step, draft, dispatch }: StepProps) {
  switch (step) {
    case 'location':
      return (
        <>
          <Input
            label={PLACE_NAME_LABEL}
            name="location_name"
            value={draft.name}
            autoComplete="off"
            onChange={(value) => {
              dispatch({ type: 'name', value })
            }}
            errorText={
              blockedReason(step, draft) === NAME_PLACE_REASON ? NAME_PLACE_REASON : undefined
            }
          />
          <ChoiceGroup
            legend={GYM_SETUP_LEGEND}
            name="tier"
            options={choices(TIERS)}
            value={draft.tier ?? undefined}
            onChange={(next) => {
              const tier = TIERS.find((option) => option.value === single(next))
              if (tier) dispatch({ type: 'tier', value: tier.value })
            }}
          />
          {draft.tier !== null && (
            <CheckboxGroup legend="Equipment">
              {EQUIPMENT.map((item) => (
                <Checkbox
                  key={item.value}
                  label={item.label}
                  checked={draft.equipment.includes(item.value)}
                  onChange={() => {
                    dispatch({ type: 'equipment', value: item.value })
                  }}
                />
              ))}
            </CheckboxGroup>
          )}
        </>
      )
    case 'confirm':
      return <Summary draft={draft} />
  }
}

/** What will be stored, read back once before it is: the place and its equipment. */
function Summary({ draft }: { draft: OnboardingDraft }) {
  const rows: [string, string][] = [
    [PLACE_NAME_LABEL, draft.name.trim() === '' ? 'Not named' : draft.name.trim()],
    [GYM_SETUP_LEGEND, draft.tier === null ? 'Not chosen' : locationName(draft.tier)],
    ['Equipment', listOf(EQUIPMENT, draft.equipment)],
  ]

  return (
    <ListFrame as="dl">
      {rows.map(([term, value]) => (
        <ListRow key={term}>
          <dt className="label">{term}</dt>
          <dd>{value}</dd>
        </ListRow>
      ))}
    </ListFrame>
  )
}

function listOf<T extends string>(options: readonly Option<T>[], chosen: readonly T[]): string {
  return chosen.length === 0
    ? 'None'
    : chosen.map((value) => labelOf(options, value)).join(', ')
}

function choices<T extends string>(options: readonly Option<T>[]) {
  return options.map((option) => ({ value: option.value, label: option.label }))
}

/** ChoiceGroup answers a single choice as a string; `multiple` is not used here. */
function single(value: string | string[]): string {
  return Array.isArray(value) ? (value[0] ?? '') : value
}
