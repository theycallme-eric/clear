/**
 * The V4 pre-release prompt/check agreement fix (prompt 5.10.0): every rule
 * that can refuse a model answer is stated in the prompt the model receives.
 *
 * A release rehearsal found the instructions (prompt 5.9.0) and the checks that
 * can reject an answer disagreeing, so a real answer could fail on both
 * attempts and end `generation.exhausted`. This file enumerates the
 * validator's rule registries — `HARD_CHECKS` (1–7), `DURATION_CHECK` (8),
 * `EXECUTION_INVARIANTS`, `MODALITY_CHECKS` and `LOAD_RANGE_CHECK` — plus the
 * schema-level refusals that matter (parse, strict keys, the modality enum,
 * ladder timing), maps each to the prompt text that states it, and fails when a
 * rule has no mapping or a mapped sentence is missing. A refusal added to
 * `validate.ts` outside those registries fails the tripwire below, so a future
 * rule cannot be added silently.
 *
 * The prompt is the one assembled for a Balanced, full-body, 45-minute,
 * Intensity-5 request over the committed seed's six default pools: the system
 * prompt, the user message and the output contract it ends with. Offline; no
 * model call, no backend.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'

import {
  DURATION_TOLERANCE,
  SIDES_PER_SIDED_SET,
  TRANSITION_SECONDS,
  WORK_PER_SET_SECONDS,
  durationCeilingMins,
} from '../../supabase/functions/_shared/duration.ts'
import { OMITTABLE_KEYS } from '../../supabase/functions/_shared/claude.ts'
import {
  CORE_HOST_SECTIONS,
  OUTPUT_CONTRACT,
  SYSTEM_PROMPT,
  assemblePrompt,
  type AssembledPrompt,
} from '../../supabase/functions/_shared/prompt.ts'
import {
  DURATION_CHECK,
  EXECUTION_INVARIANTS,
  HARD_CHECKS,
  LADDER_TIMING_GENERATION_ACTIVE,
  LOAD_RANGE_CHECK,
  MODALITY_CHECKS,
} from '../../supabase/functions/_shared/validate.ts'
import { NEW_WORK_MODALITIES, TIMED_CARRY_IDS } from '../state/conditioning-modality'
import { PROGRAM_SECTIONS } from '../state/program'
import { RISKY_MINUTES, seedPromptInput } from '../test/v4-risky-shape-fixtures'

const repoRoot = resolve(import.meta.dirname, '../..')
const read = (path: string) => readFileSync(resolve(repoRoot, path), 'utf-8')

const LIMIT = durationCeilingMins(RISKY_MINUTES)

/**
 * Schema-level refusals (`generationOutputSchema`, `parseCompletion`) that are
 * not one of `HARD_CHECKS`' rows but turn an answer into a failed attempt.
 */
const SCHEMA_REFUSALS = ['json_only', 'strict_keys', 'modality_enum', 'ladder_timing'] as const

/** Every rule id that can refuse an answer, read from the registries themselves. */
function ruleRegistry(): string[] {
  return [
    ...HARD_CHECKS.map((check) => `hard:${check.number}`),
    `duration:${DURATION_CHECK.number}`,
    ...Object.keys(EXECUTION_INVARIANTS).map((invariant) => `execution:${invariant}`),
    ...Object.keys(MODALITY_CHECKS).map((rule) => `modality:${rule}`),
    `load_range:${LOAD_RANGE_CHECK}`,
    ...SCHEMA_REFUSALS.map((refusal) => `schema:${refusal}`),
  ]
}

/** Where each rule is stated to the model. Every phrase must be in the assembled prompt. */
const STATED: Readonly<Record<string, readonly string[]>> = {
  'hard:1': [
    'Select only exercise_id\nvalues present in the candidate group for that section.',
    '"exercise_id": "an id from this section\'s candidate group"',
    // Prompt 5.10.0: the offered core group is part of its hosts' groups.
    `CANDIDATES — core (also usable in ${CORE_HOST_SECTIONS.join(' and ')})`,
    'Integrate purposeful core into accessory or conditioning work',
  ],
  'hard:2': [
    "Select equipment only from that\ncandidate's usable_equipment.",
    '"equipment": "a value from that candidate\'s usable_equipment"',
  ],
  'hard:3': [
    'Choose a useful subset of enabled_sections; never a disabled section.',
    '— only an enabled section"',
    `enabled_sections: [${PROGRAM_SECTIONS.join(',')}]`,
  ],
  'hard:4': [
    '"target_value": "int > 0 when target_kind is fixed, else omit"',
    '"target_min": "int > 0 when target_kind is range, else omit"',
    '"target_max": "int > target_min when target_kind is range, else omit"',
    '"target_sequence": "[int > 0, …] of two or more when target_kind is sequence, else omit"',
  ],
  // New work never prescribes distance (modality:distance), so the unit is never
  // needed. Since 5.11.0 the contract does not list it and the server writes it
  // as null (OMITTABLE_KEYS).
  'hard:5': ['Never distance or calories.', `"modality": "${NEW_WORK_MODALITIES.join('|')}",`],
  'hard:6': [
    '"timer_seconds": "int > 0 | omit — required for emom, amrap, for_time"',
    '"rounds": "int > 0 | null — required for circuit, null when open-ended"',
    'timed structures have clocks,\ncircuits have rounds',
  ],
  'hard:7': ['"load_value": "number | omit — required unless load_type is bodyweight, prior_session or none"'],
  'duration:8': [
    `effective_duration_target_mins: ${RISKY_MINUTES} (limit ${LIMIT})`,
    `Code counts ${WORK_PER_SET_SECONDS}s per set or round of each movement (twice\nif per_side)`,
    "rest between sets or rounds, a timed block's whole timer or cap",
    `${TRANSITION_SECONDS}s per exercise\nand per section; over the limit fails.`,
    'its tolerance is a check, never a target.',
  ],
  'execution:ladder_timing_inactive': ['ladder_timing is null unless a timed block has a ladder\nrep_scheme.'],
  'execution:enabled_clock': ['Timed blocks enable a clock; never timer_type=none.'],
  'execution:superset_member_rest': ['shared rest only in round_rest_seconds, member rest_seconds 0/null.'],
  'modality:distance': ['Never distance or calories.', `"modality": "${NEW_WORK_MODALITIES.join('|')}",`],
  'modality:timed_carry': ['Carries use time, usually 30–45s', 'no carry reps or invented weights.'],
  'modality:one_modality': [
    '- Conditioning uses two to four movements per block, all reps or all time,',
    'A carry or time-only movement makes its block all time.',
    '; time-only rowing-machine, assault-bike, sled-push, sled-pull, battle-ropes.',
  ],
  'modality:scheduled_ladder': [
    'When both movements share each window, use scheduled_starts',
    '- scheduled_starts (emom|for_time): round k starts at (k − 1) × interval_seconds;\n  timer_seconds = rounds × interval_seconds; round_rest_seconds null.',
  ],
  'load_range:7': [
    "Use only the contract's load_type/load_value representation.",
    'Return exactly this JSON object as compact JSON',
  ],
  'schema:json_only': ['Return one JSON object matching the supplied schema and no other text.', 'Return JSON only.'],
  'schema:strict_keys': [
    'A key marked omit is left out when it has no value; every other key is always present, and\nnull when it has no value.',
  ],
  'schema:modality_enum': [`"modality": "${NEW_WORK_MODALITIES.join('|')}",`],
  'schema:ladder_timing': [
    'rounds = each\ntarget_sequence length; block rounds null or equal.',
    '- capped_window (for_time|amrap): cap_seconds bounds the whole ladder and equals timer_seconds.',
    '"ladder_timing": "null | {mode: ',
  ],
}

let assembled: AssembledPrompt
let prompt: string

beforeAll(async () => {
  assembled = assemblePrompt(await seedPromptInput())
  prompt = `${assembled.system}\n\n${assembled.user}`
})

describe('every rule that can refuse an answer is stated in the prompt the model receives', () => {
  it('assembles the Balanced full-body 45-minute Intensity-5 request over the six default pools', () => {
    expect(assembled.system).toBe(SYSTEM_PROMPT)
    expect(assembled.user).toContain('program: balanced\nrecovery: false\nfocus: full_body\nrequested_intensity: 5')
    expect(assembled.user).toContain(`enabled_sections: [${PROGRAM_SECTIONS.join(',')}]`)
    expect(PROGRAM_SECTIONS).toHaveLength(6)
    expect(assembled.user.endsWith(`OUTPUT CONTRACT\n${OUTPUT_CONTRACT}`)).toBe(true)
  })

  it('maps every registered rule, and maps nothing that is not a rule', () => {
    const rules = ruleRegistry()
    const unmapped = rules.filter((rule) => !(rule in STATED))
    expect(unmapped, 'a rule that can refuse an answer must be stated in the prompt and mapped here').toEqual([])
    expect(Object.keys(STATED).filter((rule) => !rules.includes(rule))).toEqual([])
  })

  it.each(ruleRegistry())('states %s in the assembled prompt', (rule) => {
    for (const phrase of STATED[rule] ?? []) expect(prompt, `${rule}: ${phrase}`).toContain(phrase)
  })

  it('refuses nothing in validate.ts outside the registries (a new refusal must be registered and mapped)', () => {
    const source = read('supabase/functions/_shared/validate.ts')
    // checks 3, 1 and 2; the three EXECUTION_INVARIANTS; the modality loop; the load-range loop.
    expect(source.match(/violations\.push\(/g)).toHaveLength(8)
    for (const invariant of Object.keys(EXECUTION_INVARIANTS)) {
      expect(source).toContain(`check: EXECUTION_INVARIANTS.${invariant},`)
    }
    expect(source).toContain('check: MODALITY_CHECKS[violation.rule],')
    expect(source).toContain('check: LOAD_RANGE_CHECK,')
    // The inactive-gate refusal cannot fire while the gate is open; it stays mapped for when it can.
    expect(LADDER_TIMING_GENERATION_ACTIVE).toBe(true)
  })
})

describe('the prompt states the checks in their own numbers', () => {
  it('states duration the way duration.ts counts it, with this request’s limit beside its target', () => {
    expect(WORK_PER_SET_SECONDS).toBe(40)
    expect(TRANSITION_SECONDS).toBe(30)
    expect(SIDES_PER_SIDED_SET).toBe(2)
    expect(LIMIT).toBe(Math.round(RISKY_MINUTES * (1 + DURATION_TOLERANCE)))
    expect(LIMIT).toBe(54)
    expect(assembled.user).toContain(`effective_duration_target_mins: 45 (limit 54)`)
  })

  it('names carries the way the checker finds them, and offers new work only reps or time', () => {
    for (const id of TIMED_CARRY_IDS) expect(id).toMatch(/carry$/)
    expect(NEW_WORK_MODALITIES).toEqual(['reps', 'time'])
    // No distance value or key is offered. The key stays in the strict schema;
    // since 5.11.0 the server writes it as null before parsing.
    expect(OUTPUT_CONTRACT).not.toMatch(/distance/)
    expect(OMITTABLE_KEYS.exercise).toContain('distance_unit')
  })

  it('pairs no rep-friendly high-demand movement with a time-only one in the same list', () => {
    const section = SYSTEM_PROMPT.slice(SYSTEM_PROMPT.indexOf('CONDITIONING COMPOSITION'), SYSTEM_PROMPT.indexOf('\n\nHISTORY AND VARIETY'))
    const [reps, timeOnly] = /available: ([^.]+)\./.exec(section)?.[1].split('; time-only ') ?? []
    expect(reps.split(', ')).toEqual(['burpees', 'db-thruster', 'swing', 'snatch', 'box-jumps', 'squat-jumps', 'high-pulls'])
    expect(timeOnly.split(', ')).toEqual(['rowing-machine', 'assault-bike', 'sled-push', 'sled-pull', 'battle-ropes'])
  })
})
