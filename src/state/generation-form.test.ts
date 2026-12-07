import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { Constants } from '../data/database.types'
import { isErr, isOk } from './errors'
import {
  ANCHORS,
  anchorAllowed,
  canGenerate,
  clampIntensity,
  DEFAULT_DURATION_MINS,
  draftFromRequest,
  draftPath,
  intentFrom,
  intentOf,
  searchWithIntent,
  withOverride,
  FULL_INTENSITY_RANGE,
  GENERATE_PATH,
  generatePath,
  nextWorkoutPath,
  GENERATION_GOALS,
  INTENSITY_BY_GOAL,
  initialDraft,
  inputFrom,
  effectiveIntensity,
  REQUESTED_INTENSITY_RANGE,
  needsFirstWorkoutGuidance,
  NOTES_MAX_LENGTH,
  POWER_REFUSAL,
  prefillFrom,
  RECOVERY_NOTE,
  refusalFrom,
  REFUSAL_SUMMARY,
  requestFrom,
  resolveGeneration,
  standingGoalFrom,
  withAnchor,
  withDuration,
  withIntensity,
  withLocation,
  withNotes,
  withRecovery,
  type FocusHistory,
  type GenerationContext,
  type GenerationDraft,
  type StandingGoal,
} from './generation-form'
import { generationRequestSchema, type SchemaIssue } from './schemas'
import { suggestionEligibility } from './session-suggestion'

const LOCATION = '00000000-0000-4000-8000-000000000010'
const REQUEST_ID = 'req_test_generate'

const STANDING_GOALS: readonly StandingGoal[] = [
  'strength',
  'hypertrophy',
  'conditioning',
  'balanced',
]

const REASON = 'No hinge in 11 days.'

/**
 * History that recommends lower body. Was "… at the given intensity": V4
 * TASK-007 (REQ-007) took the averaged prescribed intensity out of the
 * recommendation, so history supplies a Focus and its reason only.
 */
function recommended(): FocusHistory {
  return { status: 'recommended', focus: 'lower_body', reason: REASON }
}

/** The three states with nothing to recommend, each asking for a manual Focus. */
const MANUAL_HISTORIES: readonly FocusHistory[] = [
  { status: 'no-completed-history' },
  { status: 'stale-history' },
  { status: 'history-error' },
]

/**
 * The resolver's context for a profile that stored `storedGoal`. V4 (REQ-005):
 * the stored Goal is a hidden legacy value and is not part of the context, so
 * every profile below resolves the same Balanced program.
 */
function contextFor(
  storedGoal: StandingGoal | 'active_recovery' | null,
  history: FocusHistory = { status: 'no-completed-history' },
): GenerationContext {
  void storedGoal
  return { history }
}

/** The one program every stored Goal resolves to (REQ-005). */
const BALANCED = { program: 'balanced', recovery: false } as const
const RECOVERY = { program: 'balanced', recovery: true } as const
const BALANCED_START = INTENSITY_BY_GOAL.balanced.start

/** A strength profile with nothing completed: the athlete chooses the Focus. */
const STRENGTH = contextFor('strength')

/** A draft a person has finished filling in: anchor, place, 45 minutes. */
function completeDraft(overrides: Partial<GenerationDraft> = {}): GenerationDraft {
  return { ...withAnchor(initialDraft(LOCATION), 'upper_body'), ...overrides }
}

/** The field paths a refused request named. */
function refusedPaths(draft: GenerationDraft, context: GenerationContext): string[] {
  const request = requestFrom(draft, context, REQUEST_ID)
  if (!isErr(request)) return []
  return (request.error.details?.issues as readonly SchemaIssue[]).map((issue) => issue.path)
}

describe('the vocabularies (v3 delta §2.1, §2.3)', () => {
  it('offers all five goals, the fifth being the one onboarding does not store', () => {
    expect(GENERATION_GOALS.map((goal) => goal.value)).toEqual([
      'strength',
      'hypertrophy',
      'conditioning',
      'balanced',
      'active_recovery',
    ])
    expect(GENERATION_GOALS.every((goal) => goal.label.trim() !== '')).toBe(true)
  })

  it('offers every session focus the database has, and no other', () => {
    expect([...ANCHORS.map((anchor) => anchor.value)].sort()).toEqual(
      [...Constants.public.Enums.session_focus].sort(),
    )
  })

  it('gives every goal a range inside the schema’s own 1–10', () => {
    for (const goal of Constants.public.Enums.goal_preset) {
      const range = INTENSITY_BY_GOAL[goal]
      expect(range.min).toBeGreaterThanOrEqual(FULL_INTENSITY_RANGE.min)
      expect(range.max).toBeLessThanOrEqual(FULL_INTENSITY_RANGE.max)
      expect(range.start).toBeGreaterThanOrEqual(range.min)
      expect(range.start).toBeLessThanOrEqual(range.max)
    }
  })

  it('reads §2.2’s table', () => {
    expect(INTENSITY_BY_GOAL).toEqual({
      strength: { min: 3, max: 10, start: 6 },
      hypertrophy: { min: 3, max: 9, start: 6 },
      conditioning: { min: 4, max: 10, start: 7 },
      balanced: { min: 1, max: 10, start: 5 },
      active_recovery: { min: 1, max: 3, start: 2 },
    })
  })
})

describe('the opening draft', () => {
  it('prefills the default place and a 45 minute target, and holds no goal of its own', () => {
    const draft = initialDraft(LOCATION)

    expect(draft).not.toHaveProperty('goal')
    expect(draft.recovery).toBe(false)
    expect(draft.anchor).toBeNull()
    expect(draft.intensity).toBeNull()
    expect(draft.locationId).toBe(LOCATION)
    expect(draft.durationMins).toBe(String(DEFAULT_DURATION_MINS))
    expect(draft.notes).toBe('')
  })

  it('holds no place when the profile has no default one', () => {
    expect(initialDraft(null).locationId).toBeNull()
  })

  it('offers the schema’s full 1–10 as the one requested range (U27)', () => {
    expect(FULL_INTENSITY_RANGE).toEqual(REQUESTED_INTENSITY_RANGE)
    expect(REQUESTED_INTENSITY_RANGE).toMatchObject({ min: 1, max: 10 })
  })
})

describe('the standing Goal (REQ-001)', () => {
  it('accepts onboarding’s four and nothing else', () => {
    for (const goal of STANDING_GOALS) expect(standingGoalFrom(goal)).toBe(goal)

    expect(standingGoalFrom(null)).toBeNull()
    expect(standingGoalFrom(undefined)).toBeNull()
    expect(standingGoalFrom('active_recovery')).toBeNull()
  })
})

describe('the resolver (REQ-001, REQ-004, REQ-005; V4 REQ-005: one Balanced program)', () => {
  describe.each(STANDING_GOALS)('a %s profile, resolved to the Balanced program', (goal) => {
    it('takes the recommended Focus and its reason with no choice made', () => {
      const resolved = resolveGeneration(
        initialDraft(LOCATION),
        contextFor(goal, recommended()),
      )

      expect(resolved).toEqual({
        status: 'ready',
        program: BALANCED,
        goal: 'balanced',
        focus: 'lower_body',
        focusSource: 'recommended',
        reason: REASON,
        // V4 TASK-007: the program's start, never a history average.
        intensity: BALANCED_START,
      })
    })

    it.each(MANUAL_HISTORIES)('needs a Focus with $status, at the program’s start', (history) => {
      const resolved = resolveGeneration(initialDraft(LOCATION), contextFor(goal, history))

      expect(resolved).toEqual({
        status: 'needs-focus',
        program: BALANCED,
        goal: 'balanced',
        focus: null,
        why: history.status,
        intensity: BALANCED_START,
      })
    })

    it.each(MANUAL_HISTORIES)('takes a manual Focus with $status, and claims no reason', (history) => {
      const draft = withAnchor(initialDraft(LOCATION), 'full_body')

      expect(resolveGeneration(draft, contextFor(goal, history))).toEqual({
        status: 'ready',
        program: BALANCED,
        goal: 'balanced',
        focus: 'full_body',
        focusSource: 'manual',
        reason: null,
        intensity: BALANCED_START,
      })
    })
  })

  // Was "needs Settings": V4 hides the Goal chooser (TASK-004) and no stored
  // Goal decides the program (REQ-005), so a missing or legacy one stops nothing.
  describe.each([null, 'active_recovery'] as const)('a profile whose goal is %s', (goalPreset) => {
    it.each([recommended(), ...MANUAL_HISTORIES])(
      'resolves the Balanced program with $status, and never sends to Settings',
      (history) => {
        const context = contextFor(goalPreset, history)

        expect(resolveGeneration(initialDraft(LOCATION), context)).toMatchObject({
          program: BALANCED, goal: 'balanced',
        })
        expect(resolveGeneration(completeDraft({ intensity: 6 }), context)).toMatchObject({
          status: 'ready', program: BALANCED, goal: 'balanced', intensity: 6,
        })
        expect(resolveGeneration(withRecovery(completeDraft(), true), context)).toMatchObject({
          status: 'ready', program: RECOVERY, goal: 'active_recovery',
        })
        expect(canGenerate(completeDraft(), context)).toBe(true)
      },
    )
  })

  it('reads the shared eligibility rule’s answer as it stands', () => {
    const resolved = resolveGeneration(
      initialDraft(LOCATION),
      contextFor('strength', suggestionEligibility([])),
    )

    expect(resolved.status).toBe('needs-focus')
    expect(resolved.status === 'needs-focus' && resolved.why).toBe('no-completed-history')
  })

  it('lets a chosen Focus override the recommendation, without its reason', () => {
    const draft = withAnchor(initialDraft(LOCATION), 'power')
    const resolved = resolveGeneration(draft, contextFor('strength', recommended()))

    expect(resolved).toMatchObject({
      status: 'ready',
      focus: 'power',
      focusSource: 'override',
      reason: null,
      // V4 TASK-007: no history intensity; the program's start stands.
      intensity: BALANCED_START,
    })
  })

  it('returns to the recommendation when the manual Focus is cleared', () => {
    const draft = withAnchor(withAnchor(initialDraft(LOCATION), 'power'), 'power')
    const resolved = resolveGeneration(draft, contextFor('strength', recommended()))

    expect(resolved).toMatchObject({ focus: 'lower_body', focusSource: 'recommended' })
  })
})

describe('intensity (REQ-004, REQ-009 U27, v3 delta §2.2)', () => {
  // Was "carries the history intensity unchanged whatever the standing Goal"
  // (history averaging 10, 2, 1 → requested 10, 2, 1). V4 TASK-007 (REQ-007):
  // an average of past prescribed intensity is no generation input.
  it('takes no intensity from history: the program’s start, whatever the standing Goal', () => {
    const draft = initialDraft(LOCATION)

    for (const goal of STANDING_GOALS) {
      expect(resolveGeneration(draft, contextFor(goal, recommended())).intensity).toBe(BALANCED_START)
    }
    // A recommendation shaped like the old one, average included, is not read.
    const legacy = { ...recommended(), intensity: 10 } as unknown as FocusHistory
    expect(resolveGeneration(draft, contextFor('hypertrophy', legacy)).intensity).toBe(BALANCED_START)
  })

  it('offers every goal the same 1–10 choice, and carries every value unchanged to the request', () => {
    for (const goal of STANDING_GOALS) {
      for (const recovery of [false, true]) {
        for (let value = FULL_INTENSITY_RANGE.min; value <= FULL_INTENSITY_RANGE.max; value += 1) {
          const draft = withRecovery(withIntensity(completeDraft(), value), recovery)
          const context = contextFor(goal)
          const resolved = resolveGeneration(draft, context)
          const request = requestFrom(draft, context, REQUEST_ID)

          expect(resolved.intensity).toBe(value)
          expect(isOk(request) && request.value.requested_intensity).toBe(value)
          expect(isOk(request) && inputFrom(request.value).requested_intensity).toBe(value)
        }
      }
    }
  })

  // V4 TASK-006 (REQ-006, AC-V4-006-03): the Intensity carries no helper, so
  // the sentence that described the Goal's range ("… works at 1 to 3, so 8 is
  // composed as 3.") is gone with its function, `intensityNote`.
  it('describes nothing about the choice: no intensity-description function remains', async () => {
    const form = await import('./generation-form')
    expect('intensityNote' in form).toBe(false)
  })

  it('starts on the program’s own start with no recommendation, whatever Goal is stored', () => {
    for (const goal of STANDING_GOALS) {
      for (const history of MANUAL_HISTORIES) {
        expect(resolveGeneration(initialDraft(LOCATION), contextFor(goal, history)).intensity).toBe(
          BALANCED_START,
        )
      }
    }
  })

  it('starts Recovery on its own start, and leaves Recovery’s ceiling to the effective intensity', () => {
    const recovery = withRecovery(initialDraft(LOCATION), true)

    expect(resolveGeneration(recovery, STRENGTH).intensity).toBe(
      INTENSITY_BY_GOAL.active_recovery.start,
    )
    // V4 TASK-007: history recommends no intensity, so Recovery's own start.
    const fromHistory = resolveGeneration(recovery, contextFor('strength', recommended()))
    expect(fromHistory.intensity).toBe(INTENSITY_BY_GOAL.active_recovery.start)
    expect(effectiveIntensity('active_recovery', 7)).toBe(INTENSITY_BY_GOAL.active_recovery.max)
  })

  it('keeps the number the athlete set over the history one, unchanged', () => {
    const context = contextFor('hypertrophy', recommended())

    expect(resolveGeneration(withIntensity(initialDraft(LOCATION), 5), context).intensity).toBe(5)
    expect(resolveGeneration(withIntensity(initialDraft(LOCATION), 10), context).intensity).toBe(10)
    expect(resolveGeneration(withIntensity(initialDraft(LOCATION), 1), context).intensity).toBe(1)
  })

  it('keeps a set number through Recovery and back rather than resetting it', () => {
    const hard = withIntensity(initialDraft(LOCATION), 8)
    const recovering = withRecovery(hard, true)

    expect(resolveGeneration(recovering, STRENGTH).intensity).toBe(8)
    expect(effectiveIntensity('active_recovery', 8)).toBe(3)
    expect(resolveGeneration(withRecovery(recovering, false), STRENGTH).intensity).toBe(8)
  })

  it('holds whatever the slider hands it inside the schema’s bounds, as a whole number', () => {
    expect(withIntensity(initialDraft(LOCATION), 0).intensity).toBe(1)
    expect(withIntensity(initialDraft(LOCATION), 14).intensity).toBe(10)
    expect(withIntensity(initialDraft(LOCATION), 6.6).intensity).toBe(7)
  })

  it('clamps to the nearest end, never to one of them', () => {
    expect(clampIntensity('conditioning', 1)).toBe(4)
    expect(clampIntensity('conditioning', 11)).toBe(10)
    expect(clampIntensity('conditioning', 6)).toBe(6)
  })
})

describe('a prefilled draft (HOME-03)', () => {
  it('takes the intensity, and leaves the goal to the profile and the Focus to history', () => {
    const draft = initialDraft(LOCATION, { focus: 'lower_body', intensity: 7 })

    // REQ-007: a bare Focus prefill is a suggestion, not the athlete's choice.
    expect(draft.anchor).toBeNull()
    expect(draft.intensity).toBe(7)
    expect(draft.recovery).toBe(false)
    expect(draft.durationMins).toBe(String(DEFAULT_DURATION_MINS))
    expect(draft.notes).toBe('')
    // No prefill stands in for a standing Goal the profile does not have, nor
    // for a recommendation current history does not make.
    expect(canGenerate(draft, contextFor(null))).toBe(false)
    expect(canGenerate(draft, STRENGTH)).toBe(false)
    expect(canGenerate(draft, contextFor('strength', recommended()))).toBe(true)
  })

  it('keeps the prefilled intensity unchanged; the effective goal interprets it', () => {
    const prefilled = initialDraft(LOCATION, { focus: 'lower_body', intensity: 9 })

    expect(resolveGeneration(prefilled, STRENGTH).intensity).toBe(9)
    // Recovery tops out at 3 downstream; the requested number is not rewritten.
    expect(resolveGeneration(withRecovery(prefilled, true), STRENGTH).intensity).toBe(9)
    expect(effectiveIntensity('active_recovery', 9)).toBe(INTENSITY_BY_GOAL.active_recovery.max)
  })

  it('builds the destination Home links to, and reads it back', () => {
    const prefill = { focus: 'power', intensity: 8 } as const

    expect(generatePath()).toBe(GENERATE_PATH)
    expect(generatePath(null)).toBe(GENERATE_PATH)
    expect(generatePath(prefill)).toBe('/generate?focus=power&intensity=8')
    expect(prefillFrom('?focus=power&intensity=8')).toEqual(prefill)
    expect(prefillFrom(new URLSearchParams({ focus: 'power', intensity: '8' }))).toEqual(prefill)
  })

  it('refuses a prefill it cannot parse rather than half-filling the form', () => {
    expect(prefillFrom('')).toBeNull()
    expect(prefillFrom('?focus=lower_body')).toBeNull()
    expect(prefillFrom('?intensity=7')).toBeNull()
    expect(prefillFrom('?focus=legs&intensity=7')).toBeNull()
    expect(prefillFrom('?focus=lower_body&intensity=0')).toBeNull()
    expect(prefillFrom('?focus=lower_body&intensity=11')).toBeNull()
    expect(prefillFrom('?focus=lower_body&intensity=7.5')).toBeNull()
    expect(prefillFrom('?focus=lower_body&intensity=seven')).toBeNull()
  })

  it('opens on the defaults when there is no prefill at all', () => {
    expect(initialDraft(LOCATION, prefillFrom(GENERATE_PATH))).toEqual(initialDraft(LOCATION))
  })
})

describe('Recovery for one workout (v3 delta §2.3)', () => {
  it('offers every anchor to every goal but recovery', () => {
    for (const goal of Constants.public.Enums.goal_preset) {
      for (const anchor of ANCHORS) {
        expect(anchorAllowed(goal, anchor.value)).toBe(
          !(goal === 'active_recovery' && anchor.value === 'power'),
        )
      }
    }
  })

  it('resolves the goal to Recovery for this workout, and back to the Balanced program', () => {
    const resolved = resolveGeneration(withRecovery(completeDraft(), true), STRENGTH)

    expect(resolved).toMatchObject({ status: 'ready', program: RECOVERY, goal: 'active_recovery' })
    expect(resolveGeneration(completeDraft(), STRENGTH).goal).toBe('balanced')
  })

  it('leaves the anchor blank rather than substituting one when Power is dropped', () => {
    const draft = withAnchor(initialDraft(LOCATION), 'power')

    expect(withRecovery(draft, true).anchor).toBeNull()
  })

  it('keeps an anchor Recovery still offers', () => {
    const draft = withAnchor(initialDraft(LOCATION), 'full_body')

    expect(withRecovery(draft, true).anchor).toBe('full_body')
  })

  it('refuses to select an anchor Recovery does not offer', () => {
    const draft = withRecovery(initialDraft(LOCATION), true)

    expect(withAnchor(draft, 'power')).toBe(draft)
  })

  it('asks for a Focus rather than sending a recommended Power', () => {
    const power: FocusHistory = {
      status: 'recommended',
      focus: 'power',
      reason: REASON,
    }
    const resolved = resolveGeneration(
      withRecovery(initialDraft(LOCATION), true),
      contextFor('strength', power),
    )

    expect(resolved).toMatchObject({ status: 'needs-focus', focus: null, why: 'power-refused' })
    expect(POWER_REFUSAL).toMatch(/Power/)
  })

  it('deselects the anchor when it is chosen again', () => {
    const draft = withAnchor(initialDraft(LOCATION), 'power')

    expect(withAnchor(draft, 'power').anchor).toBeNull()
  })
})

describe('one-workout intent in the URL (REQ-007, REQ-008)', () => {
  const LOWER = contextFor('strength', recommended())
  const POWER: GenerationContext = contextFor('strength', {
    status: 'recommended',
    focus: 'power',
    reason: REASON,
  })

  /** A draft through its own URL and back, as a refresh does it. */
  function reloaded(draft: GenerationDraft): GenerationDraft {
    const path = draftPath(draft)
    const search = path.slice(GENERATE_PATH.length)
    return initialDraft(LOCATION, prefillFrom(search), intentFrom(search))
  }

  it('reads no override out of a bare prefill', () => {
    const search = '?focus=power&intensity=8'

    expect(prefillFrom(search)).toEqual({ focus: 'power', intensity: 8 })
    expect(prefillFrom(search)).not.toHaveProperty('override')
    expect(intentFrom(search)).toEqual({ override: null, recovery: false })

    const draft = initialDraft(LOCATION, prefillFrom(search), intentFrom(search))
    expect(resolveGeneration(draft, LOWER)).toMatchObject({
      focus: 'lower_body',
      focusSource: 'recommended',
      reason: REASON,
    })
  })

  // Was built from Home's averaged-intensity prefill
  // (`generatePath({ focus, intensity: 7 })`). V4 TASK-007: Home's handoff is
  // the next-workout path, which carries minutes and place and no intensity.
  it('resolves a Home handoff and a direct visit to the same request', () => {
    const handoff = nextWorkoutPath({ durationMins: null, locationId: null })
    const search = handoff.slice(GENERATE_PATH.length)
    expect(new URLSearchParams(search).has('intensity')).toBe(false)

    expect(
      requestFrom(initialDraft(LOCATION, prefillFrom(search), intentFrom(search)), LOWER, REQUEST_ID),
    ).toEqual(requestFrom(initialDraft(LOCATION), LOWER, REQUEST_ID))
  })

  it('keeps the override Focus and the Recovery flag through the URL', () => {
    const override = withOverride(initialDraft(LOCATION), 'upper_body')
    const recovery = withRecovery(initialDraft(LOCATION), true)
    const both = withRecovery(override, true)

    expect(draftPath(override)).toBe('/generate?override=upper_body')
    expect(draftPath(recovery)).toBe('/generate?recovery=1')
    expect(draftPath(initialDraft(LOCATION))).toBe(GENERATE_PATH)

    for (const draft of [override, recovery, both, initialDraft(LOCATION)]) {
      expect(reloaded(draft)).toEqual(draft)
      expect(intentFrom(draftPath(draft).slice(GENERATE_PATH.length))).toEqual(intentOf(draft))
    }

    expect(resolveGeneration(reloaded(override), LOWER)).toMatchObject({
      goal: 'balanced',
      focus: 'upper_body',
      focusSource: 'override',
    })
    expect(resolveGeneration(reloaded(both), LOWER)).toMatchObject({
      goal: 'active_recovery',
      focus: 'upper_body',
      focusSource: 'override',
    })
  })

  it('writes the intent beside the prefill and takes it away again', () => {
    const search = '?focus=lower_body&intensity=7'
    const draft = withRecovery(withOverride(initialDraft(LOCATION), 'full_body'), true)

    expect(searchWithIntent(search, draft).toString()).toBe(
      'focus=lower_body&intensity=7&override=full_body&recovery=1',
    )
    expect(
      searchWithIntent(
        searchWithIntent(search, draft),
        withRecovery(withOverride(draft, null), false),
      ).toString(),
    ).toBe('focus=lower_body&intensity=7')
  })

  it('refuses intent it cannot parse rather than guessing', () => {
    const none = { override: null, recovery: false }

    expect(intentFrom('')).toEqual(none)
    expect(intentFrom('?override=legs')).toEqual(none)
    expect(intentFrom('?recovery=true')).toEqual(none)
    expect(intentFrom('?recovery=0')).toEqual(none)
    // Power is not one of Recovery's anchors: blank, never substituted.
    expect(intentFrom('?override=power&recovery=1')).toEqual({ override: null, recovery: true })
    expect(initialDraft(LOCATION, null, { override: 'power', recovery: true }).anchor).toBeNull()
  })

  it('restores the recommended Focus when the override is cleared', () => {
    const overridden = withOverride(initialDraft(LOCATION), 'upper_body')
    const cleared = withOverride(overridden, null)

    expect(resolveGeneration(overridden, LOWER)).toMatchObject({ focus: 'upper_body' })
    expect(resolveGeneration(cleared, LOWER)).toMatchObject({
      focus: 'lower_body',
      focusSource: 'recommended',
      reason: REASON,
    })
    expect(draftPath(cleared)).toBe(GENERATE_PATH)
  })

  it('sets an override rather than toggling it, and refuses Power under Recovery', () => {
    const once = withOverride(initialDraft(LOCATION), 'upper_body')
    const recovering = withRecovery(initialDraft(LOCATION), true)

    expect(withOverride(once, 'upper_body').anchor).toBe('upper_body')
    expect(withOverride(recovering, 'power')).toBe(recovering)
  })

  it('clears the Focus when Recovery meets a Power recommendation', () => {
    const recovering = withRecovery(initialDraft(LOCATION), true)
    const resolved = resolveGeneration(recovering, POWER)

    expect(resolved).toMatchObject({
      status: 'needs-focus',
      goal: 'active_recovery',
      focus: null,
      why: 'power-refused',
    })
    // The requested number is kept; Recovery's 1–3 is the effective one.
    const effective = effectiveIntensity('active_recovery', resolved.intensity ?? 0)
    expect(effective).toBeGreaterThanOrEqual(INTENSITY_BY_GOAL.active_recovery.min)
    expect(effective).toBeLessThanOrEqual(INTENSITY_BY_GOAL.active_recovery.max)
    expect(canGenerate(recovering, POWER)).toBe(false)
    expect(canGenerate(withOverride(recovering, 'full_body'), POWER)).toBe(true)
  })

  it('clears a Power override when Recovery is switched on, and does not bring it back', () => {
    const recovering = withRecovery(withOverride(initialDraft(LOCATION), 'power'), true)

    expect(recovering.anchor).toBeNull()
    // Switching Recovery off returns to the Balanced program and the recommendation.
    expect(resolveGeneration(withRecovery(recovering, false), LOWER)).toMatchObject({
      goal: 'balanced',
      focus: 'lower_body',
      focusSource: 'recommended',
      // V4 TASK-007: the program's start, never a history average.
      intensity: BALANCED_START,
    })
  })
})

describe('the resolver’s sources (REQ-009)', () => {
  const GOAL_SOURCES = [
    { name: 'Balanced program', recovery: false, goal: 'balanced' },
    { name: 'Recovery', recovery: true, goal: 'active_recovery' },
  ] as const

  describe.each(GOAL_SOURCES)('a $name Goal', ({ recovery, goal }) => {
    // U27: the requested number is the same under either Goal. V4 TASK-007:
    // the athlete set it; history supplies none.
    const base = withIntensity(withRecovery(initialDraft(LOCATION), recovery), 7)
    const intensity = 7

    it('with the recommended Focus', () => {
      expect(resolveGeneration(base, contextFor('strength', recommended()))).toMatchObject({
        status: 'ready',
        goal,
        focus: 'lower_body',
        focusSource: 'recommended',
        intensity,
      })
    })

    it('with an override Focus', () => {
      const draft = withOverride(base, 'upper_body')

      expect(resolveGeneration(draft, contextFor('strength', recommended()))).toMatchObject({
        status: 'ready',
        goal,
        focus: 'upper_body',
        focusSource: 'override',
        intensity,
      })
    })

    it.each(MANUAL_HISTORIES)('with a manual Focus on $status', (history) => {
      // Nothing set: the program's own start.
      const draft = withAnchor(withRecovery(initialDraft(LOCATION), recovery), 'full_body')
      const context = contextFor('strength', history)
      const request = requestFrom(draft, context, REQUEST_ID)

      expect(resolveGeneration(draft, context)).toMatchObject({
        status: 'ready',
        goal,
        focus: 'full_body',
        focusSource: 'manual',
        intensity: INTENSITY_BY_GOAL[goal].start,
      })
      expect(isOk(request) && request.value).toMatchObject({
        goal,
        focus: 'full_body',
        requested_intensity: INTENSITY_BY_GOAL[goal].start,
      })
    })
  })
})

describe('a draft rebuilt from an accepted request (REQ-008, REQ-009)', () => {
  const LOWER = contextFor('strength', recommended())

  /** What the client was handed for a ready draft. */
  function accepted(draft: GenerationDraft, context: GenerationContext) {
    const request = requestFrom(draft, context, REQUEST_ID)
    if (!isOk(request)) throw new Error('the draft was refused')
    return inputFrom(request.value)
  }

  it('resolves an accepted Recovery request to Recovery and its Focus', () => {
    const draft = draftFromRequest(
      {
        goal: 'active_recovery',
        focus: 'lower_body',
        requested_intensity: 2,
        requested_duration_mins: 30,
        location_id: LOCATION,
        notes: null,
      },
      LOWER,
    )

    expect(draft.recovery).toBe(true)
    expect(resolveGeneration(draft, LOWER)).toMatchObject({
      status: 'ready',
      goal: 'active_recovery',
      focus: 'lower_body',
      intensity: 2,
    })
    expect(draftPath(draft)).toBe('/generate?recovery=1')
  })

  it('keeps that Focus when history has since stopped recommending it', () => {
    const request = accepted(withRecovery(initialDraft(LOCATION), true), LOWER)

    for (const history of MANUAL_HISTORIES) {
      const context = contextFor('strength', history)

      expect(resolveGeneration(draftFromRequest(request, context), context)).toMatchObject({
        goal: 'active_recovery',
        focus: 'lower_body',
      })
    }
  })

  it.each([
    ['a recommendation', initialDraft(LOCATION)],
    ['an override', withOverride(initialDraft(LOCATION), 'upper_body')],
    ['Recovery', withRecovery(initialDraft(LOCATION), true)],
    ['Recovery with an override', withRecovery(withOverride(initialDraft(LOCATION), 'full_body'), true)],
    [
      'a filled-in form',
      withNotes(withDuration(withIntensity(initialDraft(LOCATION), 5), '30'), 'Tight hips.'),
    ],
  ])('rebuilds %s to the same request and the same markers', (_name, draft) => {
    const rebuilt = draftFromRequest(accepted(draft, LOWER), LOWER)

    expect(accepted(rebuilt, LOWER)).toEqual(accepted(draft, LOWER))
    expect(intentOf(rebuilt)).toEqual(intentOf(draft))
    expect(resolveGeneration(rebuilt, LOWER)).toEqual(resolveGeneration(draft, LOWER))
  })
})

describe('purity', () => {
  it('writes to no profile and no storage', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/state/generation-form.ts'), 'utf-8')
    const imports = [...source.matchAll(/^import (type )?[^;]*? from '([^']+)'$/gms)]
    const runtime = imports.filter((match) => match[1] === undefined).map((match) => match[2])

    // Everything it runs is the state layer's own: no client, no query, no store.
    // `./program` is the V4 program resolver (REQ-005), pure like the rest.
    expect(runtime.sort()).toEqual(['./errors', './intensity', './onboarding', './program', './schemas'])
    expect(source).not.toMatch(/localStorage|sessionStorage|indexedDB|supabase\s*[.(]|fetch\(/)
  })

  it('leaves the draft and the context it was given as they were', () => {
    const draft = Object.freeze(withOverride(initialDraft(LOCATION), 'upper_body'))
    const context = Object.freeze(contextFor('strength', Object.freeze(recommended())))

    expect(() => {
      withRecovery(draft, true)
      withOverride(draft, null)
      withAnchor(draft, 'power')
      withIntensity(draft, 3)
      resolveGeneration(draft, context)
      searchWithIntent('?focus=power&intensity=8', draft)
      const request = requestFrom(draft, context, REQUEST_ID)
      if (isOk(request)) draftFromRequest(request.value, context)
    }).not.toThrow()
    expect(context).toEqual({ history: recommended() })
  })
})

describe('the CTA', () => {
  it('needs no interaction when the Goal stands and history recommends', () => {
    expect(canGenerate(initialDraft(LOCATION), contextFor('strength', recommended()))).toBe(true)
  })

  it('stays disabled until a Focus is chosen when history recommends none', () => {
    for (const history of MANUAL_HISTORIES) {
      const context = contextFor('strength', history)

      expect(canGenerate(initialDraft(LOCATION), context)).toBe(false)
      expect(canGenerate(withAnchor(initialDraft(LOCATION), 'upper_body'), context)).toBe(true)
    }
  })

  it('is not what a blank time target or a missing place disables', () => {
    // Those refuse with a sentence at submit instead — a button disabled for an
    // unexplained reason is the failure mode the screen avoids.
    expect(canGenerate(completeDraft({ durationMins: '' }), STRENGTH)).toBe(true)
    expect(canGenerate(completeDraft({ locationId: null }), STRENGTH)).toBe(true)
  })
})

describe('the payload (CORE-03 §1)', () => {
  it('builds a request the schema accepts', () => {
    const draft = withNotes(
      withDuration(withIntensity(completeDraft(), 7), '50'),
      '  Left shoulder is tight.  ',
    )

    const request = requestFrom(draft, STRENGTH, REQUEST_ID)

    expect(isOk(request)).toBe(true)
    if (!isOk(request)) return
    expect(request.value).toEqual({
      request_id: REQUEST_ID,
      goal: 'balanced',
      date: new Date().toISOString().slice(0, 10),
      focus: 'upper_body',
      requested_intensity: 7,
      requested_duration_mins: 50,
      location_id: LOCATION,
      notes: 'Left shoulder is tight.',
      // OVR-04: a caller that was never asked is not deloading. The default is
      // the requirement — a deload is only ever applied by someone pressing it.
      deload: false,
    })
  })

  // Was "… and the history intensity untouched" (a history averaging 10 sent
  // 10). V4 TASK-007: the athlete's own 10 is sent untouched; history sends none.
  it('sends the Balanced program, the recommended Focus and the athlete’s intensity untouched', () => {
    const request = requestFrom(
      withIntensity(initialDraft(LOCATION), 10),
      contextFor('hypertrophy', recommended()),
      REQUEST_ID,
    )

    expect(isOk(request)).toBe(true)
    if (!isOk(request)) return
    expect(generationRequestSchema.safeParse(request.value).success).toBe(true)
    // A stored hypertrophy Goal is a hidden legacy value (REQ-005).
    expect(request.value).toMatchObject({
      goal: 'balanced',
      focus: 'lower_body',
      requested_intensity: 10,
    })
    // Balanced composes at the requested 1–10 unchanged downstream.
    expect(effectiveIntensity('balanced', request.value.requested_intensity)).toBe(10)
  })

  it('takes goal and focus from the resolver in every state it is ready', () => {
    for (const goal of STANDING_GOALS) {
      for (const history of [recommended(), ...MANUAL_HISTORIES]) {
        const draft = history.status === 'recommended' ? initialDraft(LOCATION) : completeDraft()
        const context = contextFor(goal, history)
        const resolved = resolveGeneration(draft, context)
        const request = requestFrom(draft, context, REQUEST_ID)

        expect(resolved.status).toBe('ready')
        expect(isOk(request)).toBe(true)
        if (!isOk(request)) continue
        expect(request.value.goal).toBe(resolved.goal)
        expect(request.value.focus).toBe(resolved.focus)
        expect(request.value.requested_intensity).toBe(resolved.intensity)
      }
    }
  })

  it('sends no note rather than an empty one', () => {
    const request = requestFrom(withNotes(completeDraft(), '   '), STRENGTH, REQUEST_ID)

    expect(isOk(request) && request.value.notes).toBeNull()
  })

  it('refuses a draft that needs a Focus, naming the field', () => {
    for (const history of MANUAL_HISTORIES) {
      const context = contextFor('strength', history)
      const request = requestFrom(initialDraft(LOCATION), context, REQUEST_ID)

      expect(isErr(request)).toBe(true)
      if (!isErr(request)) continue
      expect(request.error.requestId).toBe(REQUEST_ID)
      expect(refusedPaths(initialDraft(LOCATION), context)).toEqual(['focus'])
    }
  })

  // Was "refuses a profile that needs Settings" and "says a missing Goal is
  // Settings' to fix": a missing or legacy stored Goal now refuses nothing
  // (V4 REQ-005), and no refusal points at a Settings control that is gone.
  it('sends the Balanced program for a profile with a missing or legacy Goal', () => {
    for (const goalPreset of [null, 'active_recovery'] as const) {
      for (const history of [recommended(), ...MANUAL_HISTORIES]) {
        const request = requestFrom(completeDraft(), contextFor(goalPreset, history), REQUEST_ID)

        expect(refusedPaths(completeDraft(), contextFor(goalPreset, history))).toEqual([])
        expect(isOk(request) && request.value.goal).toBe('balanced')
      }
    }
  })

  it('says nothing about Settings in any refusal it can give', () => {
    const request = requestFrom(initialDraft(LOCATION), contextFor(null), REQUEST_ID)

    expect(isErr(request)).toBe(true)
    if (!isErr(request)) return
    const refusal = refusalFrom(request.error)
    expect(refusal.message).toBe(REFUSAL_SUMMARY)
    expect(refusal.fields).toEqual({ focus: 'Choose an anchor.' })
    expect(JSON.stringify(refusal)).not.toMatch(/Settings/)
  })

  it('refuses a time target that is not a whole number of minutes', () => {
    for (const minutes of ['', '   ', '0', '-30', '45.5', 'forty five', '4o']) {
      const request = requestFrom(completeDraft({ durationMins: minutes }), STRENGTH, REQUEST_ID)

      expect(isErr(request), `“${minutes}” should be refused`).toBe(true)
    }
  })

  it('refuses a draft with no place, because the request carries one', () => {
    expect(isErr(requestFrom(completeDraft({ locationId: null }), STRENGTH, REQUEST_ID))).toBe(true)
    expect(isErr(requestFrom(completeDraft({ locationId: 'home' }), STRENGTH, REQUEST_ID))).toBe(
      true,
    )
  })

  it('refuses a note past the ceiling the contract holds', () => {
    const ok = requestFrom(
      completeDraft({ notes: 'a'.repeat(NOTES_MAX_LENGTH) }),
      STRENGTH,
      REQUEST_ID,
    )
    const over = requestFrom(
      completeDraft({ notes: 'a'.repeat(NOTES_MAX_LENGTH + 1) }),
      STRENGTH,
      REQUEST_ID,
    )

    expect(isOk(ok)).toBe(true)
    expect(isErr(over)).toBe(true)
  })

  it('never sends an intensity outside the schema’s 1–10, whatever the draft holds', () => {
    // Not reachable through the slider — the point is that the resolver, not
    // the control, is what the payload's intensity is held to. The Goal's own
    // range is the effective intensity's, downstream.
    const low = requestFrom(completeDraft({ intensity: 0 }), STRENGTH, REQUEST_ID)
    const high = requestFrom(completeDraft({ intensity: 14 }), STRENGTH, REQUEST_ID)

    expect(isOk(low) && low.value.requested_intensity).toBe(FULL_INTENSITY_RANGE.min)
    expect(isOk(high) && high.value.requested_intensity).toBe(FULL_INTENSITY_RANGE.max)
    expect(effectiveIntensity('strength', FULL_INTENSITY_RANGE.min)).toBe(
      INTENSITY_BY_GOAL.strength.min,
    )
  })

  it('hands the client the request minus the id it mints for itself', () => {
    const request = requestFrom(completeDraft(), STRENGTH, REQUEST_ID)

    expect(isOk(request)).toBe(true)
    if (!isOk(request)) return
    expect(inputFrom(request.value)).toEqual({
      goal: 'balanced',
      focus: 'upper_body',
      requested_intensity: BALANCED_START,
      requested_duration_mins: DEFAULT_DURATION_MINS,
      location_id: LOCATION,
      notes: null,
      deload: false,
    })
  })

  it('carries the deload the user applied, and nothing it inferred (OVR-04)', () => {
    const asked = requestFrom(completeDraft(), STRENGTH, REQUEST_ID, true)
    const unasked = requestFrom(completeDraft(), STRENGTH, REQUEST_ID)

    expect(isOk(asked) && asked.value.deload).toBe(true)
    expect(isOk(unasked) && unasked.value.deload).toBe(false)
    expect(isOk(asked) && inputFrom(asked.value).deload).toBe(true)
  })

  it('carries the place the user overrode to, not the default', () => {
    const other = '00000000-0000-4000-8000-000000000011'
    const request = requestFrom(withLocation(completeDraft(), other), STRENGTH, REQUEST_ID)

    expect(isOk(request) && request.value.location_id).toBe(other)
  })
})

describe('first-workout guidance (TASK-015, U26)', () => {
  const blank = initialDraft(LOCATION)
  const first: FocusHistory = { status: 'no-completed-history' }

  it('is needed on a first request with no anchor chosen, under every goal', () => {
    for (const goal of STANDING_GOALS) {
      expect(needsFirstWorkoutGuidance(blank, contextFor(goal, first).history)).toBe(true)
    }
  })

  it('stops once an anchor is chosen, and returns when Recovery clears a Power', () => {
    const power = withAnchor(blank, 'power')
    const fullBody = withAnchor(blank, 'full_body')

    expect(needsFirstWorkoutGuidance(power, first)).toBe(false)
    expect(needsFirstWorkoutGuidance(withRecovery(power, true), first)).toBe(true)
    expect(needsFirstWorkoutGuidance(withRecovery(fullBody, true), first)).toBe(false)
  })

  it('is not needed with history, stale or recent, nor while it is unread or failed', () => {
    const histories: readonly (FocusHistory | null)[] = [
      recommended(),
      { status: 'stale-history' },
      { status: 'history-error' },
      null,
    ]
    for (const history of histories) {
      expect(needsFirstWorkoutGuidance(blank, history)).toBe(false)
    }
  })
})

describe('the recovery note is copy only (TASK-015, U29)', () => {
  it('says briefly that the workout is lighter, with no number to drift from the rules', () => {
    expect(RECOVERY_NOTE).toMatch(/lighter/i)
    expect(RECOVERY_NOTE.split(/\s+/).length).toBeLessThanOrEqual(8)
    expect(RECOVERY_NOTE).not.toMatch(/\d/)
    expect(POWER_REFUSAL).toMatch(/Power/)
  })

  it.each(STANDING_GOALS)(
    'keeps a %s athlete’s recovery request on the recovery goal, range and focus rules',
    (goal) => {
      // V4 TASK-007: the 9 is the athlete's own; history supplies no intensity.
      const draft = withIntensity(withRecovery(withAnchor(initialDraft(LOCATION), 'upper_body'), true), 9)
      const request = requestFrom(draft, contextFor(goal, recommended()), REQUEST_ID)

      expect(isOk(request) && request.value).toMatchObject({
        goal: 'active_recovery',
        focus: 'upper_body',
        requested_intensity: 9,
      })
      // The recovery range is kept, as the effective intensity.
      expect(effectiveIntensity('active_recovery', 9)).toBe(INTENSITY_BY_GOAL.active_recovery.max)

      const power = withRecovery(withAnchor(initialDraft(LOCATION), 'power'), true)
      expect(power.anchor).toBeNull()
      expect(resolveGeneration(power, contextFor(goal))).toMatchObject({
        status: 'needs-focus',
        goal: 'active_recovery',
        focus: null,
      })
      expect(anchorAllowed('active_recovery', 'power')).toBe(false)
    },
  )
})
