/**
 * V4 TASK-009 (AC-V4-008-07) — the focused wrapper around the existing strict
 * full assembled-prompt size check.
 *
 * The check itself is not restated or relaxed here. TASK-001 recorded where it
 * lives (`scripts/v4/v4-baseline.json`, `promptSizeCheck`): the describe
 * "reviewed V3 budget and request isolation" in
 * `src/test/generation-prompt.test.ts`, whose case "does not materially grow the
 * fixture prompt" holds the whole assembled prompt — system prompt plus user
 * message, candidates and output contract included — to
 * `REVIEWED_V3_TOTAL_BYTES + PROMPT_GROWTH_TOLERANCE_BYTES + LADDER_TIMING_PROMPT_BYTES`.
 * That case keeps running, unchanged, in `npm test`.
 *
 * This wrapper:
 *
 *   1. finds that check through TASK-001's record and proves it is still there
 *      and unweakened — every recorded anchor, the two declared numbers read
 *      out of its own source (so there is one source for the bound, not a
 *      copy), its ladder expression verbatim, and its assertion verbatim;
 *   2. runs the same assertion on the same fixture prompt; and
 *   3. as the baseline's own limit asks ("V4 context added to the assembled
 *      prompt must stay inside this full-prompt check rather than be measured
 *      as a fragment"), runs it on the complete assembled request carrying the
 *      prepared multi-session context the composition policy reads.
 *
 * Offline; no model call, no backend.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  OUTPUT_CONTRACT,
  SYSTEM_PROMPT,
  assemblePrompt,
  byteLength,
} from '../../supabase/functions/_shared/prompt.ts'
import { promptInput } from '../test/generation-prompt-fixtures'
import { PREPARED_CONTEXT_BLOCK, preparedContextFixture } from '../test/v4-composition-fixtures'

const repoRoot = resolve(import.meta.dirname, '../..')
const read = (path: string) => readFileSync(resolve(repoRoot, path), 'utf-8')

interface SizeCheckRecord {
  readonly location: { readonly path: string; readonly describe: string; readonly test: string }
  readonly anchors: readonly { readonly path: string; readonly contains: string }[]
}

/** TASK-001's record of where the strict check lives. */
const RECORD = (JSON.parse(read('scripts/v4/v4-baseline.json')) as { promptSizeCheck: SizeCheckRecord })
  .promptSizeCheck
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

/** The existing check's ladder allowance expression, as it is written there. */
const LADDER_EXPRESSION = `byteLength(SYSTEM_PROMPT.slice(SYSTEM_PROMPT.indexOf('\\n\\nLADDER TIMING'), SYSTEM_PROMPT.indexOf('\\n\\nREP AND SET'))) +
    byteLength(OUTPUT_CONTRACT.split('\\n').find((line) => line.includes('"ladder_timing"')) ?? '') + 1`

/** The same expression, evaluated. */
const LADDER_TIMING_PROMPT_BYTES =
  byteLength(SYSTEM_PROMPT.slice(SYSTEM_PROMPT.indexOf('\n\nLADDER TIMING'), SYSTEM_PROMPT.indexOf('\n\nREP AND SET'))) +
  byteLength(OUTPUT_CONTRACT.split('\n').find((line) => line.includes('"ladder_timing"')) ?? '') + 1

const REVIEWED_V3_TOTAL_BYTES = declared('REVIEWED_V3_TOTAL_BYTES')
const PROMPT_GROWTH_TOLERANCE_BYTES = declared('PROMPT_GROWTH_TOLERANCE_BYTES')
const BOUND = REVIEWED_V3_TOTAL_BYTES + PROMPT_GROWTH_TOLERANCE_BYTES + LADDER_TIMING_PROMPT_BYTES

describe('the existing strict assembled-prompt size check, found where TASK-001 recorded it', () => {
  it('is still there, with every recorded anchor in place', () => {
    expect(START).toBeGreaterThanOrEqual(0)
    const anchors = RECORD.anchors.filter((anchor) => anchor.path === RECORD.location.path)
    expect(anchors.length).toBeGreaterThanOrEqual(4)
    for (const anchor of anchors) expect(SOURCE, anchor.contains).toContain(anchor.contains)
  })

  it('keeps its bound: the reviewed V3 total, the 256-byte tolerance and the measured ladder allowance', () => {
    expect(REVIEWED_V3_TOTAL_BYTES).toBe(14_661)
    expect(PROMPT_GROWTH_TOLERANCE_BYTES).toBe(256)
    // The allowance is the same expression, and it measures a real section:
    // both headings are found, so the slice cannot silently widen.
    expect(collapse(CHECK)).toContain(collapse(LADDER_EXPRESSION))
    expect(SYSTEM_PROMPT.indexOf('\n\nLADDER TIMING')).toBeGreaterThan(0)
    expect(SYSTEM_PROMPT.indexOf('\n\nREP AND SET')).toBeGreaterThan(SYSTEM_PROMPT.indexOf('\n\nLADDER TIMING'))
    expect(LADDER_TIMING_PROMPT_BYTES).toBeGreaterThan(0)
    expect(LADDER_TIMING_PROMPT_BYTES).toBeLessThan(800)
  })

  it('keeps its assertion over the whole assembled fixture prompt, verbatim', () => {
    expect(CHECK).toContain("it('does not materially grow the fixture prompt', () => {")
    expect(collapse(CHECK)).toContain(
      collapse(`const measured = assemblePrompt(promptInput()).measurement
    expect(measured.totalBytes).toBeLessThanOrEqual(
      REVIEWED_V3_TOTAL_BYTES + PROMPT_GROWTH_TOLERANCE_BYTES + LADDER_TIMING_PROMPT_BYTES,
    )`),
    )
  })
})

describe('the strict check, run on the V4 assembled request (AC-V4-008-07)', () => {
  const none = assemblePrompt(promptInput())
  const withContext = assemblePrompt(promptInput({ context: preparedContextFixture() }))

  it('holds the fixture prompt — now stating PREPARED CONTEXT none — to the unchanged bound', () => {
    expect(none.user).toContain('\n\nPREPARED CONTEXT\nnone\n\n')
    expect(none.measurement.totalBytes).toBeLessThanOrEqual(BOUND)
  })

  it('holds the complete request — candidates, contracts and prepared context — to the same bound', () => {
    // Complete: the shared policy in the system prompt, the context, every
    // candidate group and the output contract, measured as one prompt.
    expect(withContext.system).toBe(SYSTEM_PROMPT)
    expect(withContext.user).toContain(PREPARED_CONTEXT_BLOCK)
    expect(withContext.user).toContain('CANDIDATES — primary_lift')
    expect(withContext.user).toContain(`OUTPUT CONTRACT\n${OUTPUT_CONTRACT}`)
    expect(withContext.measurement.totalBytes).toBe(
      byteLength(withContext.system) + byteLength(withContext.user),
    )
    expect(withContext.measurement.totalBytes).toBeLessThanOrEqual(BOUND)
  })

  it('measures the context inside the full prompt, never as a fragment', () => {
    expect(withContext.measurement.totalBytes - none.measurement.totalBytes).toBe(
      byteLength(PREPARED_CONTEXT_BLOCK) - byteLength('PREPARED CONTEXT\nnone'),
    )
  })

  it('leaves headroom under the bound for the bounded lookup TASK-013 adds', () => {
    // Recorded in docs/journal/workout-v4-20261203/TASK-009.md, not a new limit.
    expect(BOUND - withContext.measurement.totalBytes).toBeGreaterThan(0)
  })
})
