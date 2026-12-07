/**
 * V4 TASK-013 (AC-V4-013-02, AC-V4-013-03) — the prepared context's declared
 * bound inside the existing strict full assembled-prompt size check.
 *
 * The check itself is not restated or relaxed. TASK-001 recorded where it
 * lives (`scripts/v4/v4-baseline.json`, `promptSizeCheck`): the describe
 * "reviewed V3 budget and request isolation" in
 * `src/test/generation-prompt.test.ts`, whose case "does not materially grow
 * the fixture prompt" holds the whole assembled prompt to
 * `REVIEWED_V3_TOTAL_BYTES + PROMPT_GROWTH_TOLERANCE_BYTES + LADDER_TIMING_PROMPT_BYTES`.
 * That case keeps running, unchanged, in `npm test`, and so does TASK-009's
 * wrapper (`v4-assembled-prompt-size.test.ts`).
 *
 * This file finds the same check, proves it is still there and unweakened,
 * reads its bound out of its own source, and applies it to:
 *
 *   1. the complete request carrying the representative context the lookup
 *      produces for the fixture's candidates (summary and movement guidance);
 *   2. the complete request carrying a block of the declared maximum size
 *      (`PREPARED_CONTEXT_BOUND.maxBytes`) — the worst any context can add,
 *      because the serializer never exceeds it; and
 *   3. an adversarial context far past every cap, through the real serializer.
 *
 * Offline; no model call, no backend.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  OUTPUT_CONTRACT,
  PREPARED_CONTEXT_NONE,
  SYSTEM_PROMPT,
  assemblePrompt,
  byteLength,
  preparedContextBlock,
} from '../../supabase/functions/_shared/prompt.ts'
import type { CompactTrainingContext } from '../state/schemas'
import { PREPARED_CONTEXT_BOUND, compactTrainingContextFor } from '../state/v4-generation-context'
import { promptInput } from '../test/generation-prompt-fixtures'
import { REPRESENTATIVE_BLOCK, TODAY, decision, keyOf, storedRows, storedSummary } from '../test/v4-generation-context-fixtures'

const repoRoot = resolve(import.meta.dirname, '../..')
const read = (path: string) => readFileSync(resolve(repoRoot, path), 'utf-8')

interface SizeCheckRecord {
  readonly location: { readonly path: string; readonly describe: string; readonly test: string }
  readonly anchors: readonly { readonly path: string; readonly contains: string }[]
}

/** TASK-001's record of where the strict check lives. */
const RECORD = (JSON.parse(read('scripts/v4/v4-baseline.json')) as { promptSizeCheck: SizeCheckRecord }).promptSizeCheck
const SOURCE = read(RECORD.location.path)
const START = SOURCE.indexOf(RECORD.location.describe)
/** The existing describe's own text, up to the next top-level describe. */
const CHECK = SOURCE.slice(START, SOURCE.indexOf('\ndescribe(', START + 1))

/** A number the existing check declares, read from its own source. */
function declared(name: string): number {
  const match = new RegExp(`const ${name} = ([\\d_]+)\\n`).exec(CHECK)
  if (!match) throw new Error(`${RECORD.location.path} no longer declares ${name}`)
  return Number(match[1].replaceAll('_', ''))
}

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The existing check's ladder allowance expression, as it is written there, and evaluated. */
const LADDER_EXPRESSION = `byteLength(SYSTEM_PROMPT.slice(SYSTEM_PROMPT.indexOf('\\n\\nLADDER TIMING'), SYSTEM_PROMPT.indexOf('\\n\\nREP AND SET'))) +
    byteLength(OUTPUT_CONTRACT.split('\\n').find((line) => line.includes('"ladder_timing"')) ?? '') + 1`
const LADDER_TIMING_PROMPT_BYTES =
  byteLength(SYSTEM_PROMPT.slice(SYSTEM_PROMPT.indexOf('\n\nLADDER TIMING'), SYSTEM_PROMPT.indexOf('\n\nREP AND SET'))) +
  byteLength(OUTPUT_CONTRACT.split('\n').find((line) => line.includes('"ladder_timing"')) ?? '') + 1

const REVIEWED_V3_TOTAL_BYTES = declared('REVIEWED_V3_TOTAL_BYTES')
const PROMPT_GROWTH_TOLERANCE_BYTES = declared('PROMPT_GROWTH_TOLERANCE_BYTES')
/** The existing check's bound, unchanged. */
const BOUND = REVIEWED_V3_TOTAL_BYTES + PROMPT_GROWTH_TOLERANCE_BYTES + LADDER_TIMING_PROMPT_BYTES

/** The lookup's answer for the prompt fixture's own candidates, from the stored records. */
const representative = compactTrainingContextFor(storedRows(), { date: TODAY, recovery: false, sections: promptInput().sections })

describe('the existing strict assembled-prompt size check, found where TASK-001 recorded it', () => {
  it('is still there, unweakened: every recorded anchor, its two declared numbers, its ladder allowance and its assertion', () => {
    expect(START).toBeGreaterThanOrEqual(0)
    const anchors = RECORD.anchors.filter((anchor) => anchor.path === RECORD.location.path)
    expect(anchors.length).toBeGreaterThanOrEqual(4)
    for (const anchor of anchors) expect(SOURCE, anchor.contains).toContain(anchor.contains)

    expect(REVIEWED_V3_TOTAL_BYTES).toBe(14_661)
    expect(PROMPT_GROWTH_TOLERANCE_BYTES).toBe(256)
    expect(collapse(CHECK)).toContain(collapse(LADDER_EXPRESSION))
    expect(SYSTEM_PROMPT.indexOf('\n\nREP AND SET')).toBeGreaterThan(SYSTEM_PROMPT.indexOf('\n\nLADDER TIMING'))
    expect(LADDER_TIMING_PROMPT_BYTES).toBeGreaterThan(0)
    expect(LADDER_TIMING_PROMPT_BYTES).toBeLessThan(800)

    expect(CHECK).toContain("it('does not materially grow the fixture prompt', () => {")
    expect(collapse(CHECK)).toContain(
      collapse(`const measured = assemblePrompt(promptInput()).measurement
    expect(measured.totalBytes).toBeLessThanOrEqual(
      REVIEWED_V3_TOTAL_BYTES + PROMPT_GROWTH_TOLERANCE_BYTES + LADDER_TIMING_PROMPT_BYTES,
    )`),
    )
  })
})

describe('the declared prepared-context bound, inside the strict check (AC-V4-013-02)', () => {
  const none = assemblePrompt(promptInput())
  const withContext = assemblePrompt(promptInput({ context: representative }))

  it('holds the complete request with the lookup’s representative context — summary and movement guidance — to the unchanged bound', () => {
    expect(representative?.movements).toHaveLength(3)
    expect(withContext.system).toBe(SYSTEM_PROMPT)
    expect(withContext.user).toContain(`\n\n${REPRESENTATIVE_BLOCK}\n\n`)
    expect(withContext.user).toContain('CANDIDATES — primary_lift')
    expect(withContext.user).toContain(`OUTPUT CONTRACT\n${OUTPUT_CONTRACT}`)
    expect(withContext.measurement.totalBytes).toBe(byteLength(withContext.system) + byteLength(withContext.user))
    expect(withContext.measurement.totalBytes).toBeLessThanOrEqual(BOUND)
  })

  it('measures the context inside the full prompt: the block replaces `none`, byte for byte', () => {
    expect(none.user).toContain(`\n\n${PREPARED_CONTEXT_NONE}\n\n`)
    expect(withContext.measurement.totalBytes - none.measurement.totalBytes).toBe(
      byteLength(REPRESENTATIVE_BLOCK) - byteLength(PREPARED_CONTEXT_NONE),
    )
  })

  it('holds the request carrying a block of the declared maximum to the same bound — the worst any context can add', () => {
    const worst = none.measurement.totalBytes - byteLength(PREPARED_CONTEXT_NONE) + PREPARED_CONTEXT_BOUND.maxBytes
    expect(worst).toBeLessThanOrEqual(BOUND)
    // The representative context sits inside the declared maximum.
    expect(byteLength(REPRESENTATIVE_BLOCK)).toBeLessThan(PREPARED_CONTEXT_BOUND.maxBytes)
  })

  it('runs an adversarial context, past every cap, through the real serializer and the same bound', () => {
    const long = (index: number) => `single-arm-${'very-long-movement-name-'.repeat(2)}${index}`
    const candidates = Array.from({ length: 4 }, (_, index) => ({
      ...promptInput().sections[1].candidates[0],
      exerciseId: long(index),
      usableEquipment: ['adjustable_dumbbells_pair'],
    }))
    const sections = promptInput().sections.map((section) =>
      section.section === 'primary_lift' ? { ...section, candidates: [...section.candidates, ...candidates] } : section,
    )
    const flood: CompactTrainingContext = {
      version: 1,
      summary: {
        ...storedSummary(),
        sessions: storedSummary().sessions.map((session) => ({ ...session, session_focus: 'upper_body' as const, conditioning_share: 0.504, purposeful_core: null })),
      },
      movements: candidates.map((candidate) => {
        const key = keyOf(candidate.exerciseId, 'adjustable_dumbbells_pair', 'primary_lift', 'range:10-15')
        return {
          exercise_id: candidate.exerciseId,
          equipment: 'adjustable_dumbbells_pair',
          status: 'ready' as const,
          role: 'primary' as const,
          reference: null,
          decision: decision('decrease', key, 50),
          conditioning_range: null,
          context_key: key,
        }
      }),
    }
    const block = preparedContextBlock({ context: flood, sections })
    expect(byteLength(block)).toBeLessThanOrEqual(PREPARED_CONTEXT_BOUND.maxBytes)
    // The same candidates with no context, then with the flood: the flood adds at most the bound.
    const bare = assemblePrompt(promptInput({ sections }))
    const flooded = assemblePrompt(promptInput({ sections, context: flood }))
    expect(flooded.user).toContain(`\n\n${block}\n\n`)
    expect(flooded.measurement.totalBytes - bare.measurement.totalBytes).toBeLessThanOrEqual(
      PREPARED_CONTEXT_BOUND.maxBytes - byteLength(PREPARED_CONTEXT_NONE),
    )
  })
})

describe('the bytes the prepared context adds, measured (AC-V4-013-03)', () => {
  it('records the representative addition and the worst case separately, as measured numbers rather than claims', () => {
    const none = assemblePrompt(promptInput()).measurement.totalBytes
    const added = byteLength(REPRESENTATIVE_BLOCK) - byteLength(PREPARED_CONTEXT_NONE)
    const measured = {
      bound: PREPARED_CONTEXT_BOUND.version,
      strictBound: BOUND,
      fixtureWithoutContext: none,
      representativeAddedBytes: added,
      fixtureWithRepresentative: none + added,
      worstCaseAddedBytes: PREPARED_CONTEXT_BOUND.maxBytes - byteLength(PREPARED_CONTEXT_NONE),
      headroomAtWorstCase: BOUND - (none + PREPARED_CONTEXT_BOUND.maxBytes - byteLength(PREPARED_CONTEXT_NONE)),
    }
    // Recorded in docs/journal/workout-v4-20261203/TASK-013.md with the source commit.
    process.stdout.write(`TASK-013 prepared-context bytes ${JSON.stringify(measured)}\n`)
    expect(measured.representativeAddedBytes).toBeGreaterThan(0)
    expect(measured.headroomAtWorstCase).toBeGreaterThanOrEqual(0)
  })
})
