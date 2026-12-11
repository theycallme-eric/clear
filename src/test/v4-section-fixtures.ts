/**
 * V4 TASK-017 (REQ-017, UI-D05) — the variable-section compositions the
 * section navigation proofs play through the offline generation test double
 * (`composition-lane.ts`): the shipped `generate-workout` pipeline with
 * recorded model replies over the committed seed's candidates. No model is
 * called and nothing is metered.
 *
 * Shared by `src/state/v4-variable-sections.test.ts` and the route proof
 * `e2e/v4/task-017-sections.spec.ts`. Built from TASK-016's sections
 * (`v4-guide-fixtures.ts`), so the guides are the producer's own.
 *
 * Gallery UI-D05's four examples, as compositions of one Home-gym, Full-body
 * Balanced athlete:
 *
 *   * `normal`      (45 min) Warm-up, Primary lift, Accessory, Conditioning,
 *                   Cooldown — five sections;
 *   * `short`       (25 min) conditioning and standalone core omitted — four;
 *   * `accessories` (45 min) a second useful accessory grouping, kept inside
 *                   the one real accessory section as a second block — five;
 *   * `core`        (60 min) the second grouping plus standalone core, after
 *                   Conditioning as the model ordered it — six.
 *
 * `forcedCoreWorkout` is the illegal reply AC-V4-017-04 is about: the core
 * section given an accessory movement (`lateral-raises`, catalogued for the
 * accessory section only). The existing candidate check refuses it, and the
 * corrected reply is `core`.
 */
import type { Enums } from '../data/database.types'
import type { GenerationOutput, WorkoutBlock, WorkoutSection } from '../state/schemas'
import {
  accessories,
  anchor,
  conditioning,
  cooldown,
  core,
  ORDINARY_MINUTES,
  SHORT_MINUTES,
  warmup,
} from './v4-guide-fixtures'

export const SECTIONS_TITLE = 'V4 TASK-017 Balanced full body'
export const CORE_MINUTES = 60

/** The accessory movement the illegal reply forces into the core section. */
export const FORCED_ACCESSORY = 'lateral-raises'

/**
 * A second useful accessory grouping — a lunge/press superset, 2 rounds —
 * represented as a second block of the same accessory section: no new section
 * type and no second accessory section.
 */
export function accessoryGroupings(): WorkoutSection {
  const section = accessories()
  const [first] = section.blocks
  const second: WorkoutBlock = {
    ...first,
    rounds: 2,
    exercises: first.exercises.map((exercise, index) => ({
      ...exercise,
      exercise_id: index === 0 ? 'goblet-reverse-lunges' : 'arnold-press',
    })),
  }
  return { ...section, blocks: [first, second] }
}

/** Standalone core holding an accessory movement the catalog does not list for core. */
export function forcedAccessoryCore(): WorkoutSection {
  const section = core()
  const [block] = section.blocks
  return {
    ...section,
    blocks: [{
      ...block,
      exercises: [{ ...block.exercises[0], exercise_id: FORCED_ACCESSORY, equipment: 'dumbbells', per_side: false }],
    }],
  }
}

function workout(sections: readonly WorkoutSection[], estimate: number): GenerationOutput {
  return { title: SECTIONS_TITLE, overview: null, sections: [...sections], estimated_duration_mins: estimate }
}

export type SectionVariant = 'normal' | 'short' | 'accessories' | 'core'

export interface SectionCase {
  readonly variant: SectionVariant
  readonly minutes: number
  /** The model replies, in order (the last is the accepted one). */
  readonly replies: readonly GenerationOutput[]
  /** The accepted composition's section types, in the order composed. */
  readonly types: readonly Enums<'section_type'>[]
  /** The same sections as the screens name them (`sectionTypeLabel`). */
  readonly labels: readonly string[]
  /** Blocks per section: 0 for a guide. */
  readonly blocks: readonly number[]
}

export function coreFitsWorkout(): GenerationOutput {
  return workout([warmup(), anchor(), accessoryGroupings(), conditioning(), core(), cooldown()], CORE_MINUTES)
}

export function forcedCoreWorkout(): GenerationOutput {
  return workout([warmup(), anchor(), accessoryGroupings(), conditioning(), forcedAccessoryCore(), cooldown()], CORE_MINUTES)
}

export const SECTION_CASES: Readonly<Record<SectionVariant, SectionCase>> = {
  normal: {
    variant: 'normal',
    minutes: ORDINARY_MINUTES,
    replies: [workout([warmup(), anchor(), accessories(), conditioning(), cooldown()], ORDINARY_MINUTES)],
    types: ['warmup', 'primary_lift', 'accessory', 'conditioning', 'cooldown'],
    labels: ['Warm-up', 'Primary lift', 'Accessory', 'Conditioning', 'Cooldown'],
    blocks: [0, 1, 1, 1, 0],
  },
  short: {
    variant: 'short',
    minutes: SHORT_MINUTES,
    replies: [workout([warmup(), anchor(), accessories(), cooldown()], SHORT_MINUTES)],
    types: ['warmup', 'primary_lift', 'accessory', 'cooldown'],
    labels: ['Warm-up', 'Primary lift', 'Accessory', 'Cooldown'],
    blocks: [0, 1, 1, 0],
  },
  accessories: {
    variant: 'accessories',
    minutes: ORDINARY_MINUTES,
    replies: [workout([warmup(), anchor(), accessoryGroupings(), conditioning(), cooldown()], ORDINARY_MINUTES)],
    types: ['warmup', 'primary_lift', 'accessory', 'conditioning', 'cooldown'],
    labels: ['Warm-up', 'Primary lift', 'Accessory', 'Conditioning', 'Cooldown'],
    blocks: [0, 1, 2, 1, 0],
  },
  core: {
    variant: 'core',
    minutes: CORE_MINUTES,
    replies: [forcedCoreWorkout(), coreFitsWorkout()],
    types: ['warmup', 'primary_lift', 'accessory', 'conditioning', 'core', 'cooldown'],
    labels: ['Warm-up', 'Primary lift', 'Accessory', 'Conditioning', 'Core', 'Cooldown'],
    blocks: [0, 1, 2, 1, 1, 0],
  },
}
