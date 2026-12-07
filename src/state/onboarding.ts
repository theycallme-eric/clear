/**
 * ONB-01, V4 REQ-003 — the setup wizard as data and one pure reducer, and the
 * vocabularies every screen that asks about equipment, goals, sections or
 * limitations shares.
 *
 * `src/app/Onboarding.tsx` renders the wizard and owns nothing else about it.
 * The split is what makes the acceptance criteria testable without a browser:
 * "Back returns to Equipment with edits retained" is a property of a draft that
 * lives above the step rather than inside it, and "a valid onboarding commit
 * with default-provenance program values and no fabricated Experience" is
 * `toSetupCommit` — one function from the draft to the payload `complete_setup`
 * receives.
 *
 * V4 (TASK-003): setup's present job is equipment. The wizard is two steps —
 * Equipment (the place's name, the gym setup and its equipment) and Review your
 * setup — and asks no Goal, Experience or Limitations question. The program
 * values a first setup needs are `V4_SETUP_DEFAULTS` (TASK-002), committed with
 * their version so no reader takes them for answers; no Experience is sent at
 * all. The Goal, Experience, section and pattern vocabularies below stay: they
 * read the values earlier users stored, and Settings' limitations use them.
 *
 * Three things the vocabularies below are, and one thing they are not.
 *
 *   * **Equipment ids are the catalog's.** DATA-01a models equipment as the
 *     text ids inside `exercise_definitions.equipment_options`, and
 *     `location_equipment.equipment_id` has no foreign key to check them, so
 *     an id invented here would silently make no exercise eligible. Every id
 *     in `EQUIPMENT` appears in `supabase/seed/010_exercise_definitions.sql`,
 *     and `onboarding.test.ts` reads that file to prove it.
 *   * **Sections and patterns are the enums.** They come from `Constants`
 *     rather than a second list, so a migration that adds a section makes this
 *     module fail to compile rather than quietly omit it.
 *   * **Goals are four of the five.** `active_recovery` is a way to train
 *     today, not a thing to set up as a default — the previous application
 *     filtered it out of onboarding for the same reason, and GEN-02a's
 *     `generation_sections` overrides the profile's toggles for it anyway.
 *
 * What it is not is a mirror of the December wireframe's literal fields. That
 * document predates the rebuilt schema: it stores equipment as a text array,
 * limitations as prose on `profiles`, and a "Quick & effective" goal migration
 * 00020 removed. Each of those has a rebuilt home — `location_equipment`,
 * `user_constraints`, and the four surviving presets — and this module targets
 * the schema rather than the drawing.
 */
import { Constants } from '../data/database.types'
import type {
  Database,
} from '../data/database.types'
import type { ViabilityFailure } from '../data/viability'
import { V4_SETUP_DEFAULTS, type SetupCommit } from './schemas'
import { NON_SELECTABLE_SECTIONS } from './section-selectability'

type EquipmentTier = Database['public']['Enums']['equipment_tier']
type ExperienceLevel = Database['public']['Enums']['experience_level']
type GoalPreset = Database['public']['Enums']['goal_preset']
type SectionType = Database['public']['Enums']['section_type']
type MovementPattern = Database['public']['Enums']['movement_pattern']

// ─────────────────────────────────────────────────────────────────────────────
// Steps
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The two steps, in order (V4 REQ-003). The wizard's whole route is this
 * array: the place and its equipment, then the review. No Goal, Experience or
 * Limitations step is asked, and none is hidden behind one.
 */
export const ONBOARDING_STEPS = ['location', 'confirm'] as const

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

/** Every step's own heading, as the approved setup names it (UI-D01). */
export const STEP_TITLES: Record<OnboardingStep, string> = {
  location: 'Equipment',
  confirm: 'Review your setup',
}

// ─────────────────────────────────────────────────────────────────────────────
// Limitations copy
// ─────────────────────────────────────────────────────────────────────────────
//
// U17: one wording for onboarding's step and Settings' card, and durable
// wording — a limitation stays until it is changed, so nothing here suggests a
// few weeks. The ticks are the hard exclusions; the note is context only.

/** What a limitation is, said once above the ticks. */
export const LIMITATIONS_INTRO =
  'Ongoing limitations apply to every workout until you change them.'

export const LIMITATIONS_NOTE_PLACEHOLDER = 'Left shoulder — no heavy overhead work.'

/** The note's guidance while it can be written. */
export const LIMITATIONS_NOTE_HELP =
  'Context only. The ticks above are what leave movements out.'

/**
 * The note's guidance while nothing is ticked. The note is stored on the
 * pattern rows, so with none there is nowhere for it to persist — the text is
 * kept as a draft and written with the first movement ticked.
 */
export const LIMITATIONS_NOTE_NEEDS_PATTERN =
  'Tick a movement first. The note is kept with what you tick.'

export function stepNumber(step: OnboardingStep): number {
  return ONBOARDING_STEPS.indexOf(step) + 1
}

// ─────────────────────────────────────────────────────────────────────────────
// Vocabularies
// ─────────────────────────────────────────────────────────────────────────────

export interface Option<T extends string> {
  readonly value: T
  readonly label: string
  readonly description?: string
}

/** Catalog equipment ids, with the name a person would use for them. */
export const EQUIPMENT: readonly Option<string>[] = [
  { value: 'bodyweight', label: 'Bodyweight' },
  { value: 'resistance_bands', label: 'Resistance bands' },
  { value: 'foam_roller', label: 'Foam roller' },
  { value: 'dumbbells', label: 'Dumbbells' },
  { value: 'kettlebells', label: 'Kettlebells' },
  { value: 'pullup_bar', label: 'Pull-up bar' },
  { value: 'barbell', label: 'Barbell' },
  { value: 'box', label: 'Plyo box' },
  { value: 'cable_machine', label: 'Cable machine' },
  { value: 'rowing_machine', label: 'Rowing machine' },
  { value: 'assault_bike', label: 'Assault bike' },
  { value: 'battle_ropes', label: 'Battle ropes' },
  { value: 'assisted_pullup_dip', label: 'Assisted pull-up / dip' },
  { value: 'leg_press', label: 'Leg press' },
  { value: 'leg_curl_extension', label: 'Leg curl / extension' },
  { value: 'hack_squat', label: 'Hack squat' },
] as const

/**
 * What each tier starts you with. Cumulative on purpose — a fuller gym has
 * everything a sparser one has — so the accordion is an edit to a sensible
 * answer rather than a list to build from nothing.
 */
const MINIMAL = ['bodyweight', 'resistance_bands', 'foam_roller'] as const
const HOME = [...MINIMAL, 'dumbbells', 'kettlebells', 'pullup_bar'] as const
const BUILDING = [...HOME, 'barbell', 'box', 'cable_machine', 'rowing_machine'] as const
const FULL = [
  ...BUILDING,
  'assault_bike',
  'battle_ropes',
  'assisted_pullup_dip',
  'leg_press',
  'leg_curl_extension',
  'hack_squat',
] as const

export const EQUIPMENT_BY_TIER: Record<EquipmentTier, readonly string[]> = {
  minimal: MINIMAL,
  home: HOME,
  building: BUILDING,
  full: FULL,
}

export const TIERS: readonly Option<EquipmentTier>[] = [
  { value: 'minimal', label: 'Minimal', description: 'Bodyweight, bands, a roller' },
  { value: 'home', label: 'Home gym', description: 'Dumbbells, kettlebells, a bar to hang from' },
  { value: 'building', label: 'Building gym', description: 'Barbell, cables, a rower' },
  { value: 'full', label: 'Full gym', description: 'Commercial floor — machines and all' },
] as const

export const EXPERIENCE_LEVELS: readonly Option<ExperienceLevel>[] = [
  {
    value: 'new',
    label: 'New to this',
    description: 'Still learning the movements. More guidance is helpful.',
  },
  {
    value: 'some',
    label: 'Some experience',
    description: 'Know the basics. Comfortable with common exercises.',
  },
  {
    value: 'confident',
    label: 'Confident',
    description: 'Just tell me what to do. I’ll figure it out.',
  },
] as const

export const GOALS: readonly Option<GoalPreset>[] = [
  { value: 'strength', label: 'Strength', description: 'Heavy lifts, longer rest' },
  { value: 'hypertrophy', label: 'Hypertrophy', description: 'Volume and time under tension' },
  { value: 'conditioning', label: 'Conditioning', description: 'Circuits, shorter rest' },
  { value: 'balanced', label: 'Balanced', description: 'A little of everything' },
] as const

/**
 * Which sections a preset turns on — the pool a Goal correction stores
 * (`settings.ts`) and the earlier five-step onboarding committed. The V4 setup
 * asks no Goal: its first-setup sections are `V4_SETUP_DEFAULTS`.
 */
export const SECTIONS_BY_GOAL: Record<GoalPreset, readonly SectionType[]> = {
  strength: ['warmup', 'primary_lift', 'accessory', 'core', 'cooldown'],
  hypertrophy: ['warmup', 'primary_lift', 'accessory', 'core', 'cooldown'],
  conditioning: ['warmup', 'conditioning', 'core', 'cooldown'],
  balanced: [
    'warmup',
    'mobility',
    'primary_lift',
    'accessory',
    'core',
    'conditioning',
    'cooldown',
  ],
  // Not offered as a standing goal (see the header); present so the record
  // stays total over the enum rather than partial over the four that are.
  active_recovery: ['warmup', 'mobility', 'cooldown'],
}

const SECTION_COPY: Record<SectionType, Option<SectionType>> = {
  warmup: {
    value: 'warmup',
    label: 'Warm-up',
    description: 'Light movement to get your body ready',
  },
  mobility: {
    value: 'mobility',
    label: 'Mobility',
    description: 'Focused flexibility and range of motion work',
  },
  primary_lift: {
    value: 'primary_lift',
    label: 'Primary lift',
    description: 'The main heavy movement — squats, deadlifts, presses',
  },
  accessory: {
    value: 'accessory',
    label: 'Accessory',
    description: 'Supporting work for the primary lift',
  },
  skill_power: {
    value: 'skill_power',
    label: 'Skill / power',
    description: 'Explosive movements — jumps, throws, Olympic lifts',
  },
  carries: {
    value: 'carries',
    label: 'Carries',
    description: 'Loaded carries — farmer’s walks, suitcase carry',
  },
  core: {
    value: 'core',
    label: 'Core',
    description: 'Rotational and stability work for your midsection',
  },
  stability_balance: {
    value: 'stability_balance',
    label: 'Stability / balance',
    description: 'Single-leg work, proprioception focus',
  },
  conditioning: {
    value: 'conditioning',
    label: 'Conditioning',
    description: 'Cardio, circuits, or higher-intensity finishers',
  },
  cooldown: {
    value: 'cooldown',
    label: 'Cooldown',
    description: 'Stretching and recovery to end the session',
  },
}

/**
 * Every section a person can be offered, in the enum's order: the enum, less
 * the values `section-selectability.ts` marks as having no catalog support.
 */
export const SECTIONS: readonly Option<SectionType>[] =
  Constants.public.Enums.section_type
    .filter((section) => !NON_SELECTABLE_SECTIONS.includes(section))
    .map((section) => SECTION_COPY[section])

/**
 * The stable label a section is shown under in Review and in the workout,
 * derived from its type and from nothing else (REQ-011). A generated
 * `section_title` stays on the payload for compatibility, but it is prose: it
 * neither names a section on screen nor decides anything about one. The words
 * are the ones onboarding and Settings offer the section in, so the label a
 * person turned on is the label they train under.
 */
export function sectionTypeLabel(type: SectionType): string {
  return SECTION_COPY[type].label
}

const PATTERN_LABELS: Record<MovementPattern, string> = {
  squat: 'Squatting',
  hinge: 'Hinging — deadlifts, swings',
  press: 'Pressing',
  pull: 'Pulling',
  power: 'Explosive work — jumps, throws',
  unilateral: 'Single-leg and single-arm work',
  conditioning: 'Hard conditioning',
}

export const MOVEMENT_PATTERNS: readonly Option<MovementPattern>[] =
  Constants.public.Enums.movement_pattern.map((pattern) => ({
    value: pattern,
    label: PATTERN_LABELS[pattern],
  }))

// ─────────────────────────────────────────────────────────────────────────────
// The draft
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Everything the user has entered, at any point in the wizard.
 *
 * It is one flat object rather than a value per step, and that is the whole of
 * "Back returns to Equipment with edits retained": the step index is a
 * separate piece of state that nothing here reads, so moving between steps
 * cannot discard anything by construction.
 *
 * It holds only what setup asks — the place's name, its gym setup and its
 * equipment. Nothing here can carry a Goal, an Experience or a limitation, so
 * none can be committed as though it had been answered.
 */
export interface OnboardingDraft {
  readonly tier: EquipmentTier | null
  /** The place's name as typed; trimmed only when it is committed. */
  readonly name: string
  readonly equipment: readonly string[]
}

/** Nothing answered. The gym setup starts as a question, not as a default. */
export const EMPTY_DRAFT: OnboardingDraft = {
  tier: null,
  name: '',
  equipment: [],
}

export type OnboardingAction =
  | { readonly type: 'tier'; readonly value: EquipmentTier }
  | { readonly type: 'name'; readonly value: string }
  | { readonly type: 'equipment'; readonly value: string }

function toggle<T>(list: readonly T[], value: T): readonly T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value]
}

/** Keeps a toggled set in its vocabulary's order, so it reads the same twice. */
function ordered<T>(vocabulary: readonly T[], chosen: readonly T[]): readonly T[] {
  return vocabulary.filter((item) => chosen.includes(item))
}

/**
 * The reducer. Three rules are worth stating because they are the difference
 * between a preset and a trap:
 *
 *   * Picking a gym setup **replaces** the equipment it presets — that is what
 *     the wireframe means by "populates equipment toggles".
 *   * Picking the one already picked replaces nothing. Otherwise every return
 *     visit to Equipment would silently undo the edits the list was for, and
 *     "Back returns to Equipment with edits retained" would be false for
 *     exactly the users who used it.
 *   * The place is named after its setup until the athlete names it. A blank
 *     name, or the name the previous setup gave it, follows the setup; a name
 *     the athlete typed is never overwritten.
 */
export function onboardingReducer(
  draft: OnboardingDraft,
  action: OnboardingAction,
): OnboardingDraft {
  switch (action.type) {
    case 'tier': {
      if (draft.tier === action.value) return draft
      const named =
        draft.name.trim() !== '' && (draft.tier === null || draft.name !== locationName(draft.tier))
      return {
        tier: action.value,
        name: named ? draft.name : locationName(action.value),
        equipment: EQUIPMENT_BY_TIER[action.value],
      }
    }
    case 'name':
      return draft.name === action.value ? draft : { ...draft, name: action.value }
    case 'equipment':
      return {
        ...draft,
        equipment: ordered(
          EQUIPMENT.map((item) => item.value),
          toggle(draft.equipment, action.value),
        ),
      }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// What a step needs, and what the whole thing produces
// ─────────────────────────────────────────────────────────────────────────────

/** Why Equipment cannot be left before a gym setup is chosen. */
export const CHOOSE_SETUP_REASON = 'Choose the setup closest to yours.'

/** Why Equipment cannot be left with a blank place name (`locations_name_not_blank`). */
export const NAME_PLACE_REASON = 'Give this place a name.'

/**
 * Why a step cannot be left yet, or null when it can.
 *
 * A sentence rather than a boolean: a disabled Continue with no reason
 * attached is a dead control, and the screen puts this text where the control
 * is. These are the only two things setup requires, and both are on screen.
 */
export function blockedReason(step: OnboardingStep, draft: OnboardingDraft): string | null {
  switch (step) {
    case 'location':
      if (draft.tier === null) return CHOOSE_SETUP_REASON
      return draft.name.trim() === '' ? NAME_PLACE_REASON : null
    case 'confirm':
      return null
  }
}

export function canAdvance(step: OnboardingStep, draft: OnboardingDraft): boolean {
  return blockedReason(step, draft) === null
}

/** The name a place takes from its gym setup until the athlete names it. */
export function locationName(tier: EquipmentTier): string {
  return TIERS.find((option) => option.value === tier)?.label ?? tier
}

export function labelOf<T extends string>(
  options: readonly Option<T>[],
  value: T,
): string {
  return options.find((option) => option.value === value)?.label ?? value
}

// ─────────────────────────────────────────────────────────────────────────────
// A refused commit
// ─────────────────────────────────────────────────────────────────────────────

/** `A`, `A and B`, `A, B and C`. */
function listed(items: readonly string[]): string {
  return items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`
}

/** The pattern as the limitations step names it, without its examples. */
function patternName(pattern: string): string {
  const label = MOVEMENT_PATTERNS.find((option) => option.value === pattern)?.label ?? pattern
  return label.split(' — ')[0] ?? label
}

/**
 * REQ-011. The sentence a refused commit is presented as: which section cannot
 * be generated, and which answer — the equipment, or what is worked around —
 * leaves it with nothing. One sentence pair per failure class, in the words
 * the steps themselves use, so the thing named is a thing the athlete ticked.
 *
 * A section the athlete did not turn on can still fail: a recovery session
 * always has a warm-up, mobility and a cooldown, whatever the toggles say.
 * Turning it off is then not a correction, and the sentence does not offer it.
 */
export function viabilityRefusalMessage(failures: readonly ViabilityFailure[]): string {
  return refusalMessage(failures, true)
}

/**
 * V4 REQ-003. The same sentences for a refused setup commit, offering only the
 * correction setup has. The setup asks no Goal and shows no section, so its
 * sections are the setup defaults, not something the athlete turned on: no
 * sentence tells them to turn a section off or to work around less. What
 * Equipment can change is the equipment, so that is the one remedy named.
 */
export function setupRefusalMessage(failures: readonly ViabilityFailure[]): string {
  return refusalMessage(failures, false)
}

function refusalMessage(
  failures: readonly ViabilityFailure[],
  sectionsAreChoices: boolean,
): string {
  const sentences: string[] = []

  const sectionsOf = (matching: readonly ViabilityFailure[]) =>
    listed(
      ordered(
        Constants.public.Enums.section_type,
        matching.flatMap((failure) => (failure.section === null ? [] : [failure.section])),
      ).map((section) => SECTION_COPY[section].label),
    )

  /** Whether the athlete turned the failing sections on, and so can turn them off. */
  const chosen = (matching: readonly ViabilityFailure[]) =>
    sectionsAreChoices && matching.every((failure) => failure.blocksProposedGoal)

  if (failures.some((failure) => failure.failureClass === 'no_sections')) {
    sentences.push('A workout needs at least one section.')
  }

  const gaps = failures.filter((failure) => failure.failureClass === 'catalog_gap')
  if (gaps.length > 0) {
    const sections = sectionsOf(gaps)
    sentences.push(
      chosen(gaps)
        ? `CLEAR has no exercises for ${sections} yet. Turn off ${sections}.`
        : `CLEAR has no exercises for ${sections} yet.`,
    )
  }

  const unequipped = failures.filter((failure) => failure.failureClass === 'missing_equipment')
  if (unequipped.length > 0) {
    const sections = sectionsOf(unequipped)
    const equipment = unequipped.flatMap((failure) =>
      failure.incompatibleChoice.kind === 'equipment' ? failure.incompatibleChoice.equipment : [],
    )
    const held = ordered(
      EQUIPMENT.map((item) => item.value),
      equipment,
    ).map((item) => labelOf(EQUIPMENT, item))

    sentences.push(
      `Nothing in ${sections} can be done with ${
        held.length === 0 ? 'no equipment chosen' : `the equipment you chose (${held.join(', ')})`
      }. ${
        !sectionsAreChoices
          ? 'Add equipment to your setup.'
          : chosen(unequipped)
            ? `Add equipment to your setup, or turn off ${sections}.`
            : `Recovery sessions always include ${sections}, so add equipment to your setup.`
      }`,
    )
  }

  const excluded = failures.filter((failure) => failure.failureClass === 'athlete_exclusion')
  if (excluded.length > 0) {
    const sections = sectionsOf(excluded)
    const targets = excluded.flatMap((failure) =>
      failure.incompatibleChoice.kind === 'exclusion'
        ? failure.incompatibleChoice.exclusions.map((exclusion) =>
            exclusion.scope === 'movement_pattern' ? patternName(exclusion.target) : exclusion.target,
          )
        : [],
    )
    const named = listed([...new Set(targets)])

    const subject = `Working around ${named === '' ? 'these movements' : named} leaves nothing for ${sections}.`
    sentences.push(
      !sectionsAreChoices
        ? subject
        : `${subject} ${
            chosen(excluded)
              ? `Work around less, or turn off ${sections}.`
              : `Recovery sessions always include ${sections}, so work around less.`
          }`,
    )
  }

  return sentences.join(' ')
}

/**
 * The draft as the payload `complete_setup` receives (V4 REQ-003), or `null`
 * when it is not one yet.
 *
 * The place, its gym setup and its equipment are the athlete's answers; the
 * Goal and sections are `V4_SETUP_DEFAULTS`, sent with the version that names
 * them so the commit stamps their default provenance. No Experience is sent —
 * `setupCommitSchema` has no key for one — and no limitation: the commit
 * leaves constraints as they are.
 *
 * Null rather than a thrown error or a half-filled payload: the screen only
 * reaches the commit through `canAdvance` on the step before it, so a null
 * here means the wizard was driven somewhere it cannot be driven by hand, and
 * the button that would have sent it is disabled instead.
 */
export function toSetupCommit(draft: OnboardingDraft): SetupCommit | null {
  const name = draft.name.trim()
  if (draft.tier === null || name === '') return null

  return {
    location_name: name,
    location_tier: draft.tier,
    equipment: [...draft.equipment],
    goal_preset: V4_SETUP_DEFAULTS.goal_preset,
    enabled_sections: [...V4_SETUP_DEFAULTS.enabled_sections],
    defaults_version: V4_SETUP_DEFAULTS.defaults_version,
  }
}
