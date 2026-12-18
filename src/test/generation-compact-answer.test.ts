/**
 * Prompt 5.11.0's compact answer. The model may leave out the null keys named
 * in `OMITTABLE_KEYS` and writes no indentation; `parseCompletion` writes the
 * left-out keys back as null before the strict schema.
 *
 * What these hold: a compact answer is the same workout as its full form — the
 * same parsed object, so the same verdict from the checks and the same saved
 * session — a full answer still parses unchanged, and nothing refused before is
 * accepted now: a value the schema requires is refused whether it was left out
 * or written as null, a key outside the list is still a missing key, and an
 * unknown or cut-off answer is still refused. Offline; no model call.
 */
import { describe, expect, it } from 'vitest'

import {
  GenerationFailure,
  OMITTABLE_KEYS,
  parseCompletion,
  restoreOmittedNulls,
  stripCodeFence,
} from '../../supabase/functions/_shared/claude.ts'
import { OUTPUT_CONTRACT } from '../../supabase/functions/_shared/prompt.ts'
import { validateComposition } from '../../supabase/functions/_shared/validate.ts'
import type { GenerationOutput } from '../state/schemas'
import { loadRecordings } from './generation-reliability/composition-lane'
import { VALID_RESPONSE } from './generation-response-fixtures'
import {
  amrapBlock,
  answerWith,
  cappedLadderBlock,
  coreInAccessorySection,
  coreInConditioningBlock,
  emomBlock,
  everyWindowEmomLadder,
  forTimeBlock,
  mixedAndOverrunAnswer,
  seedPromptInput,
  timedCarryBlock,
} from './v4-risky-shape-fixtures'

type Json = Record<string, unknown>

const children = (record: Json, key: string): Json[] => record[key] as Json[]

/** Without the keys in `keys` whose value is null; any other value is kept. */
function dropNulls(record: Json, keys: readonly string[]): Json {
  return Object.fromEntries(Object.entries(record).filter(([key, value]) => !(keys.includes(key) && value === null)))
}

/** `answer` as a compact answer: every omittable key that is null left out, no whitespace. */
function compact(answer: unknown): string {
  const workout = answer as Json
  return JSON.stringify({
    ...dropNulls(workout, OMITTABLE_KEYS.workout),
    sections: children(workout, 'sections').map((section) => ({
      ...dropNulls(section, OMITTABLE_KEYS.section),
      blocks: children(section, 'blocks').map((block) => ({
        ...dropNulls(block, OMITTABLE_KEYS.block),
        exercises: children(block, 'exercises').map((exercise) => dropNulls(exercise, OMITTABLE_KEYS.exercise)),
      })),
    })),
  })
}

/** The first block, or the first exercise of it, of a section — for targeted edits. */
const block = (answer: Json, section: number, index = 0) => children(children(answer, 'sections')[section], 'blocks')[index]
const exercise = (answer: Json, section: number, index = 0) => children(block(answer, section), 'exercises')[index]

const stored = (answer: unknown): Json => JSON.parse(JSON.stringify(answer)) as Json
const validResponse = (): Json => JSON.parse(stripCodeFence(VALID_RESPONSE)) as Json

/** Every stand-in answer the generation tests use, in its full form. */
const FULL_ANSWERS: ReadonlyArray<readonly [string, unknown]> = [
  ['the valid stand-in', validResponse()],
  ...Object.entries(loadRecordings().recordings).map(
    ([name, recording]) => [`recording ${name}`, (recording as unknown as { response: unknown }).response] as const,
  ),
  ['an EMOM', answerWith([emomBlock()])],
  ['an AMRAP', answerWith([amrapBlock()])],
  ['a for-time block', answerWith([forTimeBlock()])],
  ['a scheduled EMOM ladder', answerWith([everyWindowEmomLadder()])],
  ['a capped ladder', answerWith([cappedLadderBlock()])],
  ['a timed carry circuit', answerWith([timedCarryBlock()])],
  ['core inside conditioning', answerWith([coreInConditioningBlock()])],
  ['core inside accessory work', answerWith([timedCarryBlock()], coreInAccessorySection())],
  ['a mixed block that runs over', mixedAndOverrunAnswer()],
]

function parsed(text: string): GenerationOutput {
  const result = parseCompletion(text)
  if (!result.ok) throw new Error(`did not parse: ${result.error.detail}`)
  return result.value
}

/** The refused field paths of `answer`, or an empty list when it parses. */
function refusedPaths(answer: unknown): string[] {
  const result = parseCompletion(JSON.stringify(answer))
  if (result.ok) return []
  expect(result.error.code).toBe(GenerationFailure.MALFORMED)
  return (result.error.issues ?? []).map((issue) => issue.path)
}

describe('a compact answer is the same workout as its full form', () => {
  it.each(FULL_ANSWERS)('%s parses to the same object, from fewer characters', (_name, answer) => {
    const full = parsed(JSON.stringify(answer, null, 2))
    const short = compact(answer)

    expect(parsed(short)).toStrictEqual(full)
    expect(short.length).toBeLessThan(JSON.stringify(answer).length)
    expect(short).not.toMatch(/\s"|":\s/)
  })

  it.each(FULL_ANSWERS.filter(([name]) => !name.startsWith('recording') && name !== 'the valid stand-in'))(
    '%s gets the same verdict from the checks',
    async (_name, answer) => {
      const input = await seedPromptInput()
      const full = validateComposition(parsed(JSON.stringify(answer)), input)
      const short = validateComposition(parsed(compact(answer)), input)

      expect(short).toStrictEqual(full)
    },
  )

  it('leaves a full answer exactly as it was, written values and nulls alike', () => {
    const answer = validResponse()
    expect(restoreOmittedNulls(answer)).toStrictEqual(answer)

    const workout = parsed(VALID_RESPONSE)
    expect(workout.overview).toBe('Squat-led session with unilateral accessory work.')
    expect(workout.sections[1].blocks[0].exercises[0]).toMatchObject({ tempo: '31X1', load_value: 78 })
  })

  it('restores only absent keys, and only those the contract lets the model leave out', () => {
    const answer = stored(answerWith([emomBlock()]))
    const bare = JSON.parse(compact(answer)) as Json
    const restored = restoreOmittedNulls(bare) as Json

    expect(restored).toStrictEqual(answer)
    // A required value is never invented: nothing but null is written.
    const exerciseKeys = Object.keys(exercise(restored, 0))
    expect(exerciseKeys.filter((key) => !Object.hasOwn(exercise(bare, 0), key)).every((key) => exercise(restored, 0)[key] === null)).toBe(true)
    // Anything that is not an object is left for the schema to refuse.
    expect(restoreOmittedNulls('not an object')).toBe('not an object')
    expect(restoreOmittedNulls({ sections: 'nope' })).toStrictEqual({ overview: null, sections: 'nope' })
  })
})

describe('nothing refused before is accepted now', () => {
  it('refuses a value the schema requires when it is left out, as when it is null', () => {
    const fixed = validResponse()
    delete exercise(fixed, 1).target_value
    expect(refusedPaths(fixed).some((path) => path.endsWith('target_value'))).toBe(true)

    const range = validResponse()
    delete exercise(range, 2).target_min
    expect(refusedPaths(range).some((path) => path.endsWith('target_min'))).toBe(true)

    const load = validResponse()
    delete exercise(load, 1).load_value
    expect(refusedPaths(load).some((path) => path.endsWith('load_value'))).toBe(true)

    const clock = stored(answerWith([emomBlock()]))
    delete block(clock, 3).timer_seconds
    expect(refusedPaths(clock).some((path) => path.endsWith('timer_seconds'))).toBe(true)
  })

  it.each(['sets', 'per_side', 'rest_seconds', 'is_interval_exercise', 'exercise_id', 'load_type'])(
    'still refuses an exercise with no %s',
    (key) => {
      const answer = validResponse()
      delete exercise(answer, 1)[key]
      expect(refusedPaths(answer).some((path) => path.endsWith(key))).toBe(true)
    },
  )

  it.each(['rounds', 'round_rest_seconds', 'structure_type', 'rep_scheme'])('still refuses a block with no %s', (key) => {
    const answer = validResponse()
    delete block(answer, 1)[key]
    expect(refusedPaths(answer).some((path) => path.endsWith(key))).toBe(true)
  })

  it('still refuses a key the contract does not know', () => {
    const answer = validResponse()
    exercise(answer, 1).notes = 'drive through the heels'
    expect(refusedPaths(answer)).not.toEqual([])
  })

  it('still refuses a cut-off answer before anything is restored', () => {
    const cut = compact(validResponse()).slice(0, 200)
    const result = parseCompletion(cut)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatchObject({ code: GenerationFailure.MALFORMED, detail: 'The response was not valid JSON.' })
  })
})

describe('the output contract and the restored keys agree', () => {
  const lines = [...OUTPUT_CONTRACT.matchAll(/^\s*"(\w+)": "([^"]*)"/gm)].map(([, key, value]) => ({ key, value }))
  const listed = new Set(lines.map(({ key }) => key))
  const omittable = new Set<string>(Object.values(OMITTABLE_KEYS).flat())

  it('marks omit exactly the restored keys it still lists', () => {
    const marked = lines.filter(({ value }) => /\bomit\b/.test(value)).map(({ key }) => key)
    expect(new Set(marked)).toStrictEqual(new Set([...omittable].filter((key) => listed.has(key))))
  })

  it('no longer lists the keys that are always null, which the server restores', () => {
    expect([...omittable].filter((key) => !listed.has(key)).sort()).toEqual(['distance_unit', 'overview', 'section_notes'])
  })

  it('asks for compact JSON and says what an unmarked key does', () => {
    expect(OUTPUT_CONTRACT).toContain('Return exactly this JSON object as compact JSON: no indentation, no line\nbreaks.')
    expect(OUTPUT_CONTRACT).toContain(
      'A key marked omit is left out when it has no value; every other key is always present, and\nnull when it has no value.',
    )
  })
})
