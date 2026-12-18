import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  ACTIVE_RECOVERY_INTENSITY_MAX,
  OUTPUT_CONTRACT,
  PROMPT_VERSION,
  SYSTEM_PROMPT,
  assemblePrompt,
  buildUserMessage,
  byteLength,
  effectiveIntensity,
  resolveEffectiveRequest,
  serializeCandidate,
  withRetryCorrection,
  type PromptInput,
  type RequestedSession,
} from '../../supabase/functions/_shared/prompt.ts'
import { OMITTABLE_KEYS } from '../../supabase/functions/_shared/claude.ts'
import {
  ACTIVE_RECOVERY_SECTIONS,
  SESSION_FOCUSES,
  createCandidatesClient,
  type Candidate,
  type SectionType,
  type SessionFocus,
} from '../data/candidates'
import { INTENSITY_BY_GOAL } from '../state/intensity'
import {
  PROGRAM_SECTIONS,
  programFromGoal,
  programGoalOf,
  programSectionsOf,
} from '../state/program'
import {
  CONTRACT_VERSION,
  LADDER_TIMING_MODES,
  LEGACY_CONTRACT_VERSION,
  SNAPSHOT_SCHEMAS,
} from '../state/schemas'
import { FOCUS_PATTERNS } from '../state/session-suggestion'
import { durationCeilingMins } from '../../supabase/functions/_shared/duration.ts'
import { createCandidatesDouble } from './candidates-double'
import {
  CANDIDATE_LIBRARY,
  legacyLibraryBlock,
  legacyLibraryRows,
  legacySystemPrompt,
  promptInput,
  sectionFixture,
} from './generation-prompt-fixtures'

// GEN-02b. The prompt is a specification document that happens to be a string,
// so these tests treat it as one: the system prompt is compared to the spec's
// own fenced block byte for byte, and the user message is compared to the order
// §3 fixes rather than to a snapshot nobody would read again.
//
// The three negatives matter as much as the shape. The prompt must not carry
// the exercise library, must not carry facts Claude is forbidden to return, and
// must not restate a rule the candidate query already enforced — each of those
// is a thing the old prompt did, and each is measurable here.

const repoRoot = resolve(import.meta.dirname, '../..')

const read = (relativePath: string) => readFileSync(resolve(repoRoot, relativePath), 'utf-8')

const SPEC = 'docs/specs/generation/PROMPT_v4.md'

/** The first fenced `text` block of the spec — §2's system prompt. */
function specSystemPrompt(): string {
  const match = read(SPEC).match(/^```text\n([\s\S]*?)\n```$/m)
  if (!match) throw new Error(`${SPEC} no longer contains a fenced system prompt`)

  return match[1]
}

describe('the system prompt against PROMPT_v4.md §2', () => {
  it('is the spec’s own text, byte for byte', () => {
    expect(SYSTEM_PROMPT).toBe(specSystemPrompt())
  })

  it('states the version the spec states', () => {
    expect(read(SPEC)).toContain(`**Prompt version:** \`${PROMPT_VERSION}\``)
    expect(read(SPEC)).toContain(`**Contract version:** \`${CONTRACT_VERSION}\``)
  })

  it('carries composition judgment — the arc, the program, the structures', () => {
    // V4 REQ-005: PROGRAM replaced GOAL SHAPES at the source; V4 REQ-008
    // (5.6.0) replaced PROGRAM with the one shared BALANCED COMPOSITION policy.
    expect(SYSTEM_PROMPT).not.toContain('GOAL SHAPES')
    expect(SYSTEM_PROMPT).not.toMatch(/^PROGRAM$/m)
    for (const heading of [
      'PRIORITY',
      'BALANCED COMPOSITION',
      'STRUCTURES',
      'REP AND SET GUIDANCE',
      'LOAD GUIDANCE',
      'SECTION COMPOSITION',
      'HISTORY AND VARIETY',
      'DURATION',
    ]) {
      expect(SYSTEM_PROMPT).toContain(heading)
    }
  })

  it('restores a main-work theme without turning coaching purposes into mandatory sections', () => {
    expect(SYSTEM_PROMPT).toContain('coherent theme from chosen main work and focus: ramp → main work → support → descent')
    // V4 REQ-008 (5.6.0): the policy states it once — priorities, not required
    // sections, in an execution order that suits the session.
    expect(SYSTEM_PROMPT).toContain('These are priorities, not required sections; order\nexecution to suit the session.')
    expect(SYSTEM_PROMPT).toContain('focal/supporting, contrasting/balancing, prep/recovery or general conditioning')
    expect(SYSTEM_PROMPT).toContain("Encode\ntheir job and theme link with the schema's session_function and anchor_relationship values.")
    expect(SYSTEM_PROMPT).toContain("Prepare the main work's candidate components; protect rehearsal before heat-building.")
    expect(SYSTEM_PROMPT).toContain('targets muscles actually worked')
    expect(SYSTEM_PROMPT).toContain('its amount fits the available time')
    expect(SYSTEM_PROMPT).toContain('Timed blocks enable a clock; never timer_type=none')
    expect(SYSTEM_PROMPT).toContain('not random novelty')
    expect(SYSTEM_PROMPT).not.toContain('40–50%')
    expect(SYSTEM_PROMPT).not.toContain('50–60%')
    expect(SYSTEM_PROMPT).not.toMatch(/^- [a-z_]+: warmup →/m)
  })

  // Was "…balances squat/hinge within lower-body work and press/pull within
  // upper-body work…": V4 REQ-008 (5.6.0) asks for productive recurrence and
  // complementary patterns with no forced alternation or quota.
  it('uses supplied history for recurrence and complementary patterns without forced alternation, quotas or invented history', () => {
    expect(SYSTEM_PROMPT).toContain('Respect the chosen focus.')
    expect(SYSTEM_PROMPT).toContain('Use supplied history for productive recurrence, complementary patterns\nand useful variety')
    expect(SYSTEM_PROMPT).toContain('no forced squat/hinge alternation, biceps every upper session or novelty quota.')
    expect(SYSTEM_PROMPT).toContain('Useful lifts may repeat across days; do not infer absent history.')
    expect(SYSTEM_PROMPT).not.toContain('balance squat/hinge within lower-body work')
  })

  it('stamped 5.2.1 for the per-goal effective intensity without moving the contract (REQ-009)', () => {
    // History since 5.3.0 / 4.2.0: 5.2.1 shipped on the 4.1.0 contract.
    expect(LEGACY_CONTRACT_VERSION).toBe('4.1.0')
    expect(read(SPEC)).toMatch(/\*\*5\.2\.1 \(REQ-009, U27\):\*\*[\s\S]*?contract-version change\./)
    // V4 REQ-008 (5.6.0) removed the intensity-scaled lifting reps at their
    // source; only conditioning reps still read the (effective) intensity.
    expect(SYSTEM_PROMPT).not.toContain('Standard reps by effective_intensity:')
    expect(SYSTEM_PROMPT).toContain('Lifting ignores intensity:')
    expect(SYSTEM_PROMPT).toContain('Conditioning reps by intensity:')
    // The ranges the spec states are the table `effectiveIntensity` applies.
    for (const [goal, { min, max }] of Object.entries(INTENSITY_BY_GOAL)) {
      expect(read(SPEC)).toContain(`${goal.replace('_', ' ')} ${min}–${max}`)
    }
  })

  it('requests null introductions without moving the contract (REQ-010)', () => {
    expect(LEGACY_CONTRACT_VERSION).toBe('4.1.0')
    expect(SYSTEM_PROMPT).toContain('Write no workout overview or section introduction.')
    // Prompt 5.11.0: the contract no longer lists either key; the server writes
    // both as null before the strict schema, which still requires them.
    expect(OUTPUT_CONTRACT).not.toMatch(/overview|section_notes/)
    expect(OMITTABLE_KEYS.workout).toContain('overview')
    expect(OMITTABLE_KEYS.section).toContain('section_notes')
    // The removed clauses, gone from source and (byte-for-byte above) from the spec.
    expect(SYSTEM_PROMPT).not.toMatch(/in\s+overview or section_notes/)
    expect(SYSTEM_PROMPT).not.toMatch(/RPE ceiling/)
    expect(SYSTEM_PROMPT).not.toMatch(/the\s+overview\./)
    expect(read(SPEC)).toContain('**5.2.0 (REQ-010, U31):**')
  })

  it('stamps the compact answer as 5.11.0 over the prompt/check agreement fix and V4 REQ-013, REQ-007, REQ-009, REQ-008 and REQ-005, with unchanged contract 4.2.0 and readable 4.1.0', () => {
    expect(PROMPT_VERSION).toBe('5.11.0')
    expect(CONTRACT_VERSION).toBe('4.2.0')
    expect(read(SPEC)).toContain('**5.3.0 (REQ-018, E03):**')
    expect(read(SPEC)).toContain('**5.4.0 (reviewed V3):**')
    expect(read(SPEC)).toContain('**5.5.0 (V4 TASK-005, REQ-005):**')
    expect(read(SPEC)).toContain('**5.6.0 (V4 TASK-009, REQ-008):**')
    expect(read(SPEC)).toContain('**5.7.0 (V4 TASK-010, REQ-009):**')
    expect(read(SPEC)).toContain('**5.8.0 (V4 TASK-007, REQ-007):**')
    expect(read(SPEC)).toContain('**5.9.0 (V4 TASK-013, REQ-013):**')
    expect(read(SPEC)).toContain('**5.10.0 (V4 pre-release prompt/check agreement, 2026-12-09):**')
    expect(read(SPEC)).toContain('**5.11.0 (compact answer, 2026-12-18):**')
    // Additive: sessions and favorites stamped before the key still restore.
    // 4.3.0 is TASK-002's V4 reader (optional keys only): the prompt still
    // stamps 4.2.0, and every older stamp reads through the same schema.
    expect(Object.keys(SNAPSHOT_SCHEMAS).sort()).toEqual(['4.1.0', '4.2.0', '4.3.0'])
    expect(SNAPSHOT_SCHEMAS[LEGACY_CONTRACT_VERSION]).toBe(SNAPSHOT_SCHEMAS[CONTRACT_VERSION])
    expect(SNAPSHOT_SCHEMAS['4.3.0']).toBe(SNAPSHOT_SCHEMAS[CONTRACT_VERSION])
    expect(read('docs/specs/generation/GENERATION_CONTRACT.md')).toContain(
      'Contract `4.2.0` with prompt `5.3.0` (REQ-018, E03)',
    )
  })

  it('asks for ladder timing as its own field, every mode named, beside the rep pattern', () => {
    const section = SYSTEM_PROMPT.slice(SYSTEM_PROMPT.indexOf('LADDER TIMING'))
    expect(section).toContain('Rep pattern and timing are separate.')
    for (const mode of LADDER_TIMING_MODES) {
      expect(section).toContain(`- ${mode} (`)
      expect(OUTPUT_CONTRACT).toContain(mode)
    }
    expect(OUTPUT_CONTRACT).toMatch(/"ladder_timing": "null \| \{mode: [a-z_|]+, rounds, interval_seconds, cap_seconds\}"/)
    // Interval length and round count are the model's choice, never a default.
    expect(section).toContain('none is standard')
    expect(section).toContain('round k starts at (k − 1) × interval_seconds')
    expect(section).toContain('cap_seconds bounds the whole ladder and equals timer_seconds')
    expect(section).toContain('free-paced; interval_seconds and cap_seconds null')
  })

  it('hardcodes no five-round or three-minute ladder anywhere it instructs', () => {
    for (const text of [SYSTEM_PROMPT, OUTPUT_CONTRACT]) {
      expect(text).not.toMatch(/\b(five|5)[ -]rounds?\b/i)
      expect(text).not.toMatch(/\b(three|3)[ -]minutes?\b/i)
      expect(text).not.toMatch(/\b180\b/)
    }
  })

  it('puts superset shared rest where execution reads it rather than on ignored members', () => {
    expect(SYSTEM_PROMPT).toContain('shared rest only in round_rest_seconds, member rest_seconds 0/null')
  })

  it('forbids the facts hydration owns', () => {
    expect(SYSTEM_PROMPT).toContain(
      'do not return exercise\nnames, equipment display strings, coaching cues, regressions, or factual catalog content',
    )
  })

  it('never dumps the exercise library, which is what version 5 means', () => {
    expect(SYSTEM_PROMPT).not.toContain('EXERCISE LIBRARY')
    // The old prompt's own words for the rule the candidate query now makes
    // structurally true. A sentence cannot enforce it; a `WHERE` clause can.
    expect(SYSTEM_PROMPT).not.toMatch(/you MUST only use exercise_id values/i)
  })
})

describe('the active-recovery clamp', () => {
  // The system prompt says "Intensity is already clamped to 1–3" as a statement
  // of fact. It has to be true before assembly, not checked after it.
  it('is applied before the prompt is built', () => {
    const input = promptInput({
      request: resolveEffectiveRequest({
        requestId: 'req_abc123_def456',
        goal: 'active_recovery',
        focus: 'full_body',
        requestedIntensity: 9,
        durationTargetMins: 30,
        enabledSections: ['warmup', 'primary_lift', 'conditioning'],
      }),
    })

    const message = buildUserMessage(input)

    // The clamp is applied to the request before assembly (and saved as the
    // session's effective intensity). V4 TASK-007: Recovery composes no
    // conditioning, so the directive says the slider applies to nothing.
    expect(input.request.effectiveIntensity).toBe(ACTIVE_RECOVERY_INTENSITY_MAX)
    expect(message).toContain('requested_intensity: 9')
    expect(message).toContain('conditioning_directive: v1 none')
    expect(message).not.toContain('effective_intensity:')
  })

  it('leaves an intensity already inside the range alone', () => {
    expect(effectiveIntensity('active_recovery', 2)).toBe(2)
    expect(effectiveIntensity('active_recovery', 3)).toBe(3)
    expect(effectiveIntensity('active_recovery', 10)).toBe(3)
  })

  it('applies every other goal’s §2.2 range downstream of the 1–10 request (U27)', () => {
    expect(effectiveIntensity('strength', 1)).toBe(3)
    expect(effectiveIntensity('strength', 10)).toBe(10)
    expect(effectiveIntensity('hypertrophy', 10)).toBe(9)
    expect(effectiveIntensity('hypertrophy', 2)).toBe(3)
    expect(effectiveIntensity('conditioning', 1)).toBe(4)
    expect(effectiveIntensity('balanced', 1)).toBe(1)
    expect(effectiveIntensity('balanced', 10)).toBe(10)
  })

  // V4 TASK-007: the effective value travels in the versioned conditioning
  // directive, where conditioning can be composed; this request offers none.
  it('carries every requested 1–10 unchanged into the message beside its effective value', () => {
    for (const goal of Object.keys(INTENSITY_BY_GOAL) as (keyof typeof INTENSITY_BY_GOAL)[]) {
      for (let requested = 1; requested <= 10; requested += 1) {
        const request = resolveEffectiveRequest({
          requestId: 'req_abc123_def456',
          goal,
          focus: 'full_body',
          requestedIntensity: requested,
          durationTargetMins: 30,
          enabledSections: ['warmup', 'primary_lift', 'cooldown'],
        })
        // V4 REQ-005: the program's range — Balanced's 1–10, or Recovery's 1–3 —
        // whatever Goal the request carried.
        const { min, max } = INTENSITY_BY_GOAL[programGoalOf(programFromGoal(goal))]
        const effective = Math.min(max, Math.max(min, requested))
        const message = buildUserMessage(promptInput({ request }))

        expect(request.requestedIntensity).toBe(requested)
        expect(request.effectiveIntensity).toBe(effective)
        expect(message).toContain(`requested_intensity: ${requested}\n`)
        expect(message).toContain('conditioning_directive: v1 none\n')
        const withConditioning = buildUserMessage(promptInput({
          request: { ...request, effectiveSections: [...request.effectiveSections, 'conditioning'] },
        }))
        if (!programFromGoal(goal).recovery) {
          expect(withConditioning).toMatch(new RegExp(`conditioning_directive: v1 intensity ${effective} (lower|ordinary|higher) demand\n`))
        }
      }
    }
  })

  it('announces the sections generation actually composed for', () => {
    // `generation_candidates` overrides `enabled_sections` for this goal, so a
    // prompt echoing the profile's toggles would describe a candidate set the
    // caller was never given.
    const request = resolveEffectiveRequest({
      requestId: 'req_abc123_def456',
      goal: 'active_recovery',
      focus: null,
      requestedIntensity: 3,
      durationTargetMins: 30,
      enabledSections: ['warmup', 'primary_lift', 'conditioning'],
    })

    expect(request.effectiveSections).toEqual(ACTIVE_RECOVERY_SECTIONS)
    expect(buildUserMessage(promptInput({ request }))).toContain(
      `enabled_sections: [${ACTIVE_RECOVERY_SECTIONS.join(',')}]`,
    )
  })
})

describe('available parts and time-aware composition instructions', () => {
  const mirror = JSON.parse(read('src/test/generation-reliability/owner-mirror.json')) as {
    goal: RequestedSession['goal']
    enabledSections: SectionType[]
    equipment: string[]
  }

  async function resolvedPrompt(
    goal: RequestedSession['goal'],
    focus: SessionFocus,
    durationTargetMins: number,
  ) {
    const url = 'https://project.supabase.co'
    const anonKey = 'anon-key'
    const accessToken = 'user-token'
    const userId = 'user-1'
    const client = createCandidatesClient({
      url,
      anonKey,
      accessToken,
      fetch: createCandidatesDouble({
        url,
        anonKey,
        users: { [accessToken]: userId },
        profiles: {
          [userId]: {
            goalPreset: goal,
            enabledSections: mirror.enabledSections,
            locations: [{ id: 'location-home', isDefault: true, equipment: mirror.equipment }],
          },
        },
      }).fetch,
    })
    // V4 REQ-005: the program's pools, whatever the stored customization says.
    const program = programFromGoal(goal)
    const candidates = await client.retrieve({
      userId, focus, goal: programGoalOf(program), sections: programSectionsOf(program),
    })
    if (!candidates.ok) throw new Error(`retrieval failed: ${candidates.error.code}`)

    const request = resolveEffectiveRequest({
      requestId: 'req_section_prompt',
      goal,
      focus,
      requestedIntensity: goal === 'active_recovery' ? 9 : 6,
      durationTargetMins,
      enabledSections: candidates.value.map((section) => section.section),
    })
    return {
      request,
      assembled: assemblePrompt(promptInput({
        request,
        sections: [...candidates.value].reverse(),
        preferences: { constraints: [], notes: null },
      })),
    }
  }

  const candidateHeadings = (user: string) =>
    user.split('\n')
      .filter((line) => line.startsWith('CANDIDATES — '))
      // The heading's notes — a relaxed floor, and since prompt 5.10.0 the core
      // group's host sections — are not part of the section's name.
      .map((line) => line.replace(/ \(.*\)$/, ''))

  // Independent request inputs, not arcs parsed from the prompt or fabricated
  // model workouts. These prove what composition is asked, not what it produces.
  // V4 REQ-005: every Goal a request carries composes the one Balanced program;
  // only an explicit Recovery session changes what is asked.
  // V4 REQ-008 (5.6.0): the one BALANCED COMPOSITION policy is the character.
  for (const { goal, focus, character } of [
    { goal: 'strength', focus: 'upper_body', character: 'Compose useful Balanced training within the\neffective duration and candidates.' },
    { goal: 'hypertrophy', focus: 'upper_body', character: 'Compose useful Balanced training within the\neffective duration and candidates.' },
    { goal: 'conditioning', focus: 'full_body', character: 'Compose useful Balanced training within the\neffective duration and candidates.' },
    { goal: 'balanced', focus: 'upper_body', character: 'Compose useful Balanced training within the\neffective duration and candidates.' },
    { goal: 'active_recovery', focus: 'full_body', character: 'recovery true: gentle mobility and recovery flow only.' },
  ] as const) {
    it.each([15, 60, 90])(`${goal} carries a %i-minute target and available choices without a required output count`, async (minutes) => {
      const { request, assembled } = await resolvedPrompt(goal, focus, minutes)

      expect(assembled.user).toContain(
        `program: balanced\nrecovery: ${goal === 'active_recovery'}\nfocus: ${focus}`,
      )
      expect(assembled.user).not.toMatch(/^goal:/m)
      expect(assembled.user).toContain(
        `effective_duration_target_mins: ${minutes} (limit ${durationCeilingMins(minutes)})`,
      )
      expect(assembled.user).toContain(`enabled_sections: [${request.effectiveSections.join(',')}]`)
      expect(candidateHeadings(assembled.user)).toEqual(
        request.effectiveSections.map((section) => `CANDIDATES — ${section}`),
      )
      expect(assembled.user).toContain('SOFT PREFERENCES\nnone')
      expect(assembled.system).not.toContain('Goals set character')
      expect(assembled.system).toContain(character)
      expect(assembled.system).toContain('Choose a useful subset of enabled_sections; never a disabled section.')
      // V4 REQ-008 (5.6.0): DURATION drops work by reverse priority and keeps
      // protected rest, rather than "prioritize the program's main work".
      expect(assembled.system).toContain('When short, drop by\nreverse priority: more accessories and standalone core, then conditioning, never a token finisher.')
      // Prompt 5.10.0: DURATION's "recovery favors gentle mobility" went; the
      // BALANCED COMPOSITION recovery line still says it.
      expect(assembled.system).toContain('recovery true: gentle mobility and recovery flow only.')
      expect(assembled.system).toContain('Never shorten prescribed rest.')
      expect(assembled.system).toContain('its tolerance is a check, never a target.')
      expect(assembled.system).toContain('More time earns useful work, not filler')
      // REQ-010 (U31): adjustments are no longer narrated anywhere.
      expect(assembled.system).not.toContain('Explain omissions or adjustments')
      expect(assembled.system).toContain('selected sections follow candidate-group order')
      expect(assembled.system).not.toContain('section order matches the goal shape')
      expect(assembled.system).not.toContain('never omit a section')
      expect(assembled.system).not.toContain('Include every resolved enabled_sections entry')
    })
  }

  // Was "keeps customized available parts without prescribing an eight-part
  // workout": the stored customization is a hidden legacy value (V4 REQ-005).
  it('offers the program’s parts, not a stored customization, without prescribing a six-part workout', async () => {
    const { request, assembled } = await resolvedPrompt(mirror.goal, 'upper_body', 15)

    expect(mirror.enabledSections).toContain('skill_power')
    expect(request.effectiveSections).toEqual(PROGRAM_SECTIONS)
    expect(candidateHeadings(assembled.user)).not.toContain('CANDIDATES — mobility')
    expect(candidateHeadings(assembled.user)).not.toContain('CANDIDATES — skill_power')
    expect(assembled.system).not.toContain('Include every resolved enabled_sections entry')
  })

  it('still limits active recovery availability and intensity before assembly', async () => {
    const { request, assembled } = await resolvedPrompt('active_recovery', 'full_body', 15)

    expect(request.effectiveSections).toEqual(ACTIVE_RECOVERY_SECTIONS)
    expect(request.effectiveIntensity).toBe(ACTIVE_RECOVERY_INTENSITY_MAX)
    expect(assembled.user).toContain(`enabled_sections: [${ACTIVE_RECOVERY_SECTIONS.join(',')}]`)
    expect(candidateHeadings(assembled.user)).toEqual(
      ACTIVE_RECOVERY_SECTIONS.map((section) => `CANDIDATES — ${section}`),
    )
    expect(assembled.user).toContain('program: balanced\nrecovery: true\n')
    expect(assembled.system).toContain('recovery true: gentle mobility and recovery flow only.')
  })
})

describe('the user message against PROMPT_v4.md §3', () => {
  const message = buildUserMessage(promptInput())

  it('is assembled in the spec’s stable order', () => {
    const headings = message
      .split('\n')
      .filter((line) =>
        /^(REQUEST|RECENT HISTORY|TRAINING HISTORY|SOFT PREFERENCES|CANDIDATES — |OUTPUT CONTRACT)/.test(
          line,
        ),
      )

    expect(headings).toEqual([
      'REQUEST',
      'RECENT HISTORY',
      'TRAINING HISTORY (labels and confidence only — the app fills every load after generation)',
      'SOFT PREFERENCES',
      'CANDIDATES — warmup',
      'CANDIDATES — primary_lift',
      'CANDIDATES — accessory',
      'OUTPUT CONTRACT',
    ])
  })

  // Was "states both intensities…": V4 TASK-007 states the slider value and the
  // versioned conditioning directive. This fixture offers no conditioning pool.
  it('states the requested intensity, its conditioning directive and the effective duration target', () => {
    // The fixture request carries a strength Goal; it composes the program.
    expect(message).toContain('program: balanced\nrecovery: false\n')
    expect(message).not.toMatch(/^goal:/m)
    expect(message).toContain('focus: lower_body')
    expect(message).toContain('requested_intensity: 8\nconditioning_directive: v1 none\n')
    expect(message).not.toContain('effective_intensity:')
    expect(message).toContain('effective_duration_target_mins: 45')
  })

  // Was "carries saved experience %s only when supplied" and "does not invent
  // experience…": V4 REQ-005 sends no Experience at all, known or not.
  it('carries no athlete Experience and invents no level', () => {
    expect(message).toContain('focus: lower_body\nrequested_intensity: 8')
    expect(message).not.toMatch(/experience|beginner|advanced|novice/i)
    expect(SYSTEM_PROMPT).not.toMatch(/experience/i)
  })

  it('summarizes history compactly rather than dumping sessions', () => {
    expect(message).toContain('recent_focuses: upper_body, full_body, lower_body')
    expect(message).toContain('patterns: press(3) pull(2) squat(1)')
    expect(message).toContain('recent_exercise_ids: back-squat, deadlift')
  })

  it('passes soft constraints and notes as ranking signals, never as filters', () => {
    expect(message).toContain('prefer_not: exercise:walking-lunges')
    expect(message).toContain('avoid: movement_pattern:power')
    expect(message).toContain('notes: "left shoulder has been a bit cranky"')
  })

  it('says none rather than printing an empty heading', () => {
    const empty = buildUserMessage(
      promptInput({
        history: { focuses: [], patterns: [], exerciseIds: [] },
        preferences: { constraints: [], notes: null },
      }),
    )

    expect(empty).toContain('RECENT HISTORY\nnone')
    expect(empty).toContain('SOFT PREFERENCES\nnone')
  })

  it('carries the output contract’s enums from the database’s own vocabulary', () => {
    expect(message).toContain(OUTPUT_CONTRACT)
    expect(OUTPUT_CONTRACT).toContain('standard|superset|circuit|emom|amrap|for_time')
    expect(OUTPUT_CONTRACT).toContain('fixed|range|sequence')
    expect(OUTPUT_CONTRACT).toContain('percent_1rm|rir|bodyweight|prior_session|absolute|none')
    expect(OUTPUT_CONTRACT).toContain('estimated_duration_mins')
    expect(OUTPUT_CONTRACT).toContain('diagnostic only, never authoritative')
  })
})

describe('the candidate serializer', () => {
  it('sends what composition needs and nothing hydration owns', () => {
    const line = serializeCandidate(CANDIDATE_LIBRARY['back-squat'])

    expect(line).toBe(
      '  back-squat | patterns:[squat] | role:compound_lift' +
        ' | components:[knee-flexion,hip-flexion,brace,upper-back-tension]' +
        ' | muscles:[core:stabilizer,erectors:stabilizer,glutes:primary,' +
        'hamstrings:synergist,quads:primary]' +
        ' | equipment:[barbell] | can_be_primary',
    )
  })

  it('omits a field the candidate has nothing for', () => {
    // A mobility candidate carries no movement pattern — it is eligible for its
    // role, not its pattern (§3) — and `patterns:[]` says that no better than
    // leaving it out does.
    expect(serializeCandidate(CANDIDATE_LIBRARY['cat-cow'])).not.toContain('patterns:')
    expect(serializeCandidate(CANDIDATE_LIBRARY['glute-bridge'])).not.toContain('can_be_primary')
  })

  it('is deterministic: section order, then exercise id order', () => {
    const forward = buildUserMessage(promptInput())
    const shuffled = buildUserMessage(
      promptInput({
        sections: [
          sectionFixture('accessory', ['walking-lunges', 'glute-bridge', 'bulgarian-split-squat']),
          sectionFixture('primary_lift', ['front-squat', 'deadlift', 'back-squat']),
          sectionFixture('warmup', ['worlds-greatest-stretch', 'cat-cow', '90-90-stretch']),
        ],
      }),
    )

    expect(shuffled).toBe(forward)
  })

  it('records a relaxed section instead of widening quietly', () => {
    const relaxed = buildUserMessage(
      promptInput({
        sections: [{ ...sectionFixture('accessory', ['glute-bridge']), relaxed: true }],
      }),
    )

    expect(relaxed).toContain('CANDIDATES — accessory (pattern predicate relaxed to reach the floor)')
  })
})

describe('what the prompt refuses to contain', () => {
  const message = buildUserMessage(promptInput())

  it('contains no exercise outside the resolved candidate set', () => {
    const resolved = new Set(
      promptInput().sections.flatMap((section) =>
        section.candidates.map((candidate) => candidate.exerciseId),
      ),
    )

    for (const [id, candidate] of Object.entries(CANDIDATE_LIBRARY)) {
      if (resolved.has(id)) continue
      expect(message).not.toContain(candidate.exerciseId)
    }
  })

  it('contains no catalog name, cue, regression or display string', () => {
    for (const candidate of Object.values(CANDIDATE_LIBRARY)) {
      expect(message).not.toContain(candidate.name)
    }
    expect(message).not.toMatch(/coaching_cues|regression|equipment_display/i)
  })

  it('restates no rule the candidate query already enforced', () => {
    // Availability, exclusions and section eligibility are `WHERE` clauses in
    // `generation_candidates`. Repeating them costs input tokens to say
    // something the model could not act against anyway.
    expect(message).not.toMatch(/available equipment/i)
    expect(message).not.toMatch(/you MUST only use/i)
    expect(message).not.toMatch(/excluded/i)
  })
})

describe('the retry addendum against PROMPT_v4.md §4', () => {
  const user = buildUserMessage(promptInput())
  const retry = withRetryCorrection(user, {
    code: 'generation.malformed_prescription',
    detail: 'sections[0].blocks[0].exercises[1].distance_unit: required',
  })

  it('reuses the original prompt and appends only the typed failure', () => {
    expect(retry.startsWith(user)).toBe(true)
    expect(retry.slice(user.length)).toBe(
      '\n\nRETRY CORRECTION\n' +
        'The prior response failed: generation.malformed_prescription.\n' +
        'sections[0].blocks[0].exercises[1].distance_unit: required\n' +
        'Return a complete corrected JSON object. Do not explain the correction.',
    )
  })

  it('never asks the model to patch a partial object', () => {
    expect(retry).toContain('Return a complete corrected JSON object')
    expect(retry).not.toMatch(/fix the|patch|only the field/i)
  })

  it('omits the detail line when there is no specific field to name', () => {
    const bare = withRetryCorrection(user, { code: 'generation.upstream', detail: null })

    expect(bare.slice(user.length)).toBe(
      '\n\nRETRY CORRECTION\n' +
        'The prior response failed: generation.upstream.\n' +
        'Return a complete corrected JSON object. Do not explain the correction.',
    )
  })
})

describe('prompt 5.1.1 measured against the captured v4.0.0 baseline', () => {
  // PROMPT_v4.md §5 asks for the comparison and says the result belongs in the
  // GEN-02b change rather than in the static spec. This is that record, and it
  // is a test rather than a note so it cannot quietly stop being true.
  //
  // The baseline is the previous app's own prompt, read from the read-only
  // evidence under `docs/backend/evidence/` (REQ-008): its verbatim v4.0.0
  // system prompt, plus its library block rendered from the captured catalog
  // for *only* the exercises this request resolved as candidates. That second
  // part is a deliberate lower bound — the old function sent the whole
  // equipment-filtered library, roughly a hundred rows, where this renders the
  // nine that survived eligibility. The real v4 prompt was larger than the
  // number compared against here, so the reduction measured is the smallest
  // one that can be claimed.
  const input: PromptInput = promptInput()
  const assembled = assemblePrompt(input)
  const { measurement } = assembled

  const legacySystemBytes = byteLength(legacySystemPrompt(read))
  const legacyCandidateBytes = byteLength(legacyLibraryBlock(input.sections))
  const legacyLowerBound = legacySystemBytes + legacyCandidateBytes

  it('records the measurement §5 asks for', () => {
    expect(measurement).toEqual({
      promptVersion: PROMPT_VERSION,
      contractVersion: CONTRACT_VERSION,
      systemBytes: byteLength(SYSTEM_PROMPT),
      userBytes: byteLength(assembled.user),
      totalBytes: byteLength(SYSTEM_PROMPT) + byteLength(assembled.user),
      sectionCount: 3,
      candidateCount: 9,
      anchoredExerciseCount: 2,
      sessionDirective: 'normal',
    })
  })

  it('is measurably shorter than the old app’s, whole prompt to whole prompt', () => {
    expect(measurement.totalBytes).toBeLessThan(legacyLowerBound)
    // Owner-approved compact V3 budget excludes separately budgeted 5.3.0
    // ladder instructions; preserve that allowance explicitly, not twice.
    const ladderBytes = byteLength(SYSTEM_PROMPT.slice(SYSTEM_PROMPT.indexOf('\n\nLADDER TIMING'), SYSTEM_PROMPT.indexOf('\n\nREP AND SET'))) +
      byteLength(OUTPUT_CONTRACT.split('\n').find((line) => line.includes('"ladder_timing"')) ?? '') + 1
    expect((measurement.totalBytes - ladderBytes) / legacyLowerBound).toBeLessThan(0.67)
  })

  it('drops the system prompt by the ~40% GENERATION_CONTRACT §2 predicted', () => {
    expect(measurement.systemBytes / legacySystemBytes).toBeLessThan(0.65)
  })

  it('spends fewer bytes on a candidate than the library row spent on it', () => {
    // Row for row against the same nine exercises, this is the smaller half of
    // the saving: the name, the sections list and the regression reference are
    // gone, because hydration owns all three. The larger half is scope — nine
    // rows here against the hundred-odd the old function sent — and the whole
    // prompt comparison above is where that shows up.
    const v5 = input.sections.flatMap((section) => section.candidates).map(serializeCandidate)
    const legacy = legacyLibraryRows(input.sections)

    expect(v5).toHaveLength(legacy.length)
    expect(v5.reduce((total, line) => total + byteLength(line), 0)).toBeLessThan(
      legacy.reduce((total, line) => total + byteLength(line), 0),
    )
  })
})

describe('reviewed V3 budget and request isolation', () => {
  // Eric approved reviewed V3 rather than further compression. Largest frozen
  // experience fixture +256 incidental bytes; anchor correction uses headroom.
  // V4 TASK-005 sends no Experience; the bound below is unchanged.
  const REVIEWED_V3_TOTAL_BYTES = 14_661
  const PROMPT_GROWTH_TOLERANCE_BYTES = 256
  // REQ-018 (prompt 5.3.0) is a new section — exactly what the tolerance above
  // is not room for — so its cost is stated here rather than absorbed: the
  // LADDER TIMING rules plus one output-contract line, measured, and nothing
  // the Goal/Focus recovery may spend.
  const LADDER_TIMING_PROMPT_BYTES =
    byteLength(SYSTEM_PROMPT.slice(SYSTEM_PROMPT.indexOf('\n\nLADDER TIMING'), SYSTEM_PROMPT.indexOf('\n\nREP AND SET'))) +
    byteLength(OUTPUT_CONTRACT.split('\n').find((line) => line.includes('"ladder_timing"')) ?? '') + 1

  const assembled = assemblePrompt(promptInput())
  const userLines = assembled.user.split('\n')

  it('states the ladder timing allowance as the ladder section and nothing more', () => {
    expect(LADDER_TIMING_PROMPT_BYTES).toBeGreaterThan(0)
    expect(LADDER_TIMING_PROMPT_BYTES).toBeLessThan(800)
  })

  // Was parameterized by saved experience (undefined, confident); V4 REQ-005
  // removed Experience from the prompt, so there is one fixture prompt.
  it('does not materially grow the fixture prompt', () => {
    const measured = assemblePrompt(promptInput()).measurement
    expect(measured.totalBytes).toBeLessThanOrEqual(
      REVIEWED_V3_TOTAL_BYTES + PROMPT_GROWTH_TOLERANCE_BYTES + LADDER_TIMING_PROMPT_BYTES,
    )
  })

  it('states the program and the focus once each, in the user message', () => {
    expect(userLines.filter((line) => /^\s*goal:/.test(line))).toEqual([])
    expect(userLines.filter((line) => /^\s*program:/.test(line))).toEqual(['program: balanced'])
    expect(userLines.filter((line) => /^\s*recovery:/.test(line))).toEqual(['recovery: false'])
    expect(userLines.filter((line) => /^\s*focus:/.test(line))).toEqual(['focus: lower_body'])
    // Once as a line is not enough if the value is restated in prose elsewhere.
    // `recent_focuses` is history, not the request, and is the one other place
    // a focus value may legitimately appear.
    const restated = userLines.filter(
      (line) => line.includes('lower_body') && !line.startsWith('recent_focuses:'),
    )
    expect(restated).toEqual(['focus: lower_body'])
  })

  it('keeps the request’s program and focus out of the system prompt', () => {
    // PROGRAM describes the program, so its name is in the system prompt as
    // vocabulary. What must not be there is the request: no `goal:`,
    // `program:`, `recovery:` or `focus:` line, no focus value at all, and
    // nothing that changes when the request does.
    expect(assembled.system).not.toMatch(/^\s*(goal|program|recovery|focus):/m)
    // "power" is generic coaching vocabulary as well as an enum value.
    // Alternate-request equality below still verifies static system isolation.
    for (const focus of SESSION_FOCUSES.filter((value) => value !== 'power')) {
      expect(assembled.system).not.toContain(focus)
    }

    const other = assemblePrompt(
      promptInput({
        request: resolveEffectiveRequest({
          requestId: 'req_abc123_def456',
          goal: 'hypertrophy',
          focus: 'upper_body',
          requestedIntensity: 8,
          durationTargetMins: 45,
          enabledSections: ['warmup', 'primary_lift', 'accessory', 'core', 'cooldown'],
        }),
      }),
    )

    expect(other.system).toBe(assembled.system)
    expect(other.user).toContain('program: balanced\nrecovery: false\nfocus: upper_body')
  })
})

describe('what Focus does to the candidates that can reach the model', () => {
  // REQ-013. Focus is not a word in the prompt that the model is asked to
  // honour; it is a predicate applied before the prompt exists. These run the
  // retrieval — the migration's rules, transcribed in src/test/candidates-double
  // — over the committed seed for the same user, location and sections, changing
  // only the focus, and compare what comes back.
  const URL_ = 'https://project.supabase.co'
  const ANON_KEY = 'anon-key'
  const TOKEN = 'user-token'
  const USER = 'user-1'

  const client = createCandidatesClient({
    url: URL_,
    anonKey: ANON_KEY,
    accessToken: TOKEN,
    fetch: createCandidatesDouble({
      url: URL_,
      anonKey: ANON_KEY,
      users: { [TOKEN]: USER },
      profiles: {
        [USER]: {
          goalPreset: 'strength',
          enabledSections: ['warmup', 'primary_lift', 'accessory', 'core', 'cooldown'],
          locations: [
            {
              id: 'location-home',
              isDefault: true,
              equipment: ['bodyweight', 'barbell', 'dumbbells', 'kettlebells', 'pullup_bar'],
            },
          ],
        },
      },
    }).fetch,
  })

  /** The primaries one focus admits, from a section the floor did not widen. */
  const primaries = async (focus: SessionFocus): Promise<Candidate[]> => {
    const result = await client.retrieve({ userId: USER, focus })
    if (!result.ok) throw new Error(`retrieval failed: ${result.error.code}`)

    const section = result.value.find((candidate) => candidate.section === 'primary_lift')
    if (!section) throw new Error(`${focus} resolved no primary_lift section`)
    // A relaxed section has dropped the focus predicate, and would prove nothing.
    expect(section.relaxed).toBe(false)

    return section.candidates.filter((candidate) => candidate.canBePrimary)
  }

  const ids = (candidates: readonly Candidate[]) =>
    candidates.map((candidate) => candidate.exerciseId)

  it('admits different primaries for lower_body and upper_body', async () => {
    const lower = ids(await primaries('lower_body'))
    const upper = ids(await primaries('upper_body'))

    expect(lower).not.toEqual(upper)
    // Each side has primaries the other never sees, and they are most of it.
    const lowerOnly = lower.filter((id) => !upper.includes(id))
    const upperOnly = upper.filter((id) => !lower.includes(id))
    const shared = lower.filter((id) => upper.includes(id))

    expect(lowerOnly.length).toBeGreaterThan(shared.length)
    expect(upperOnly.length).toBeGreaterThan(shared.length)
  })

  it('excludes from each what the other admits', async () => {
    const lower = await primaries('lower_body')
    const upper = await primaries('upper_body')

    // Named rather than counted: the lifts a reader would expect to see move.
    expect(ids(lower)).toContain('back-squat')
    expect(ids(upper)).not.toContain('back-squat')
    expect(ids(upper)).toContain('bench-press')
    expect(ids(lower)).not.toContain('bench-press')
  })

  it('admits a primary only for a pattern its focus maps to', async () => {
    const lower = await primaries('lower_body')
    const upper = await primaries('upper_body')
    const admittedBy = (focus: SessionFocus) => (candidate: Candidate) =>
      candidate.patterns.some((pattern) => FOCUS_PATTERNS[focus].includes(pattern))

    expect(lower.every(admittedBy('lower_body'))).toBe(true)
    expect(upper.every(admittedBy('upper_body'))).toBe(true)

    // The overlap is not a leak. A lift both focuses admit is one the catalog
    // gives a pattern from each — a barbell row is a pull held in a hinge — and
    // an upper-body-only primary never reaches a lower_body request, or back.
    const upperIds = ids(upper)
    const lowerIds = ids(lower)

    for (const candidate of lower) {
      expect(upperIds.includes(candidate.exerciseId)).toBe(admittedBy('upper_body')(candidate))
    }
    for (const candidate of upper) {
      expect(lowerIds.includes(candidate.exerciseId)).toBe(admittedBy('lower_body')(candidate))
    }
  })
})

describe('the assembled prompt', () => {
  it('is the system prompt, the user message, and what they measured', () => {
    const assembled = assemblePrompt(promptInput())

    expect(assembled.system).toBe(SYSTEM_PROMPT)
    expect(assembled.user).toBe(buildUserMessage(promptInput()))
    expect(assembled.measurement.promptVersion).toBe(PROMPT_VERSION)
    expect(assembled.measurement.candidateCount).toBe(9)
  })

  it('carries no secret anywhere in it', () => {
    const assembled = assemblePrompt(promptInput())

    expect(`${assembled.system}${assembled.user}`).not.toMatch(/api[_-]?key|sk-ant|authorization/i)
  })
})
