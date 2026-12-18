/**
 * GEN-02b — the composition prompt, assembled. `PROMPT_v4.md` version `5.4.0`.
 *
 * This module is pure: candidates and an effective request in, two strings and
 * a measurement out. It opens no connection, reads no environment, and calls no
 * model — `claude.ts` beside it does that — which is what makes every clause of
 * the prompt a unit test rather than something you can only observe by spending
 * tokens on it.
 *
 * Three things it deliberately does *not* put in the prompt, each because
 * something else already owns it:
 *
 *   * **the exercise library.** GEN-02a resolved eligibility in SQL, so the
 *     prompt carries the candidate set and nothing else. Claude cannot select
 *     an ineligible exercise because it never sees one — structurally, rather
 *     than because a sentence told it not to (GENERATION_CONTRACT §2).
 *   * **rules already enforced upstream.** Equipment availability, enabled
 *     sections, exclusions and the focus→pattern map are `WHERE` clauses. A
 *     rule a query enforces cannot be forgotten by a model, and restating it
 *     costs input tokens to say something twice.
 *   * **facts.** No names, no equipment display strings, no coaching cues, no
 *     regressions. Those are hydrated by id after validation (§8); a model
 *     reproducing a fact it cannot verify is how facts drift.
 *
 * It lives beside the envelope rather than under `src/` for the same reason the
 * envelope does: nothing in the browser bundle may reach a prompt or the client
 * that sends it. It is still ordinary TypeScript with no runtime global in it,
 * so Vitest drives it directly from `src/test/generation-prompt.test.ts`.
 */

import { Constants, type Enums } from '../../../src/data/database.types.ts'
import {
  type Candidate,
  type SectionCandidates,
  type SectionType,
  type SessionFocus,
} from '../../../src/data/candidates.ts'
import type { UserConstraint } from '../../../src/data/constraints.ts'
import { effectiveIntensity, INTENSITY_BY_GOAL } from '../../../src/state/intensity.ts'
import {
  RECOVERY_SECTIONS,
  programFromGoal,
  programIntensity,
  type ResolvedProgram,
} from '../../../src/state/program.ts'
import {
  compositionContextOf,
  type CompositionContext,
} from '../../../src/state/composition-policy.ts'
import {
  conditioningDirectiveFor,
  serializeConditioningDirective,
} from '../../../src/state/conditioning-intensity.ts'
import {
  PREPARED_CONTEXT_BOUND,
  movementGuidanceLines,
  type MovementGuidanceLine,
} from '../../../src/state/v4-generation-context.ts'
import {
  ANCHOR_RELATIONSHIPS,
  CONTRACT_VERSION,
  LADDER_TIMING_MODES,
  SESSION_FUNCTIONS,
  type CompactTrainingContext,
} from '../../../src/state/schemas.ts'
import { NEW_WORK_MODALITIES } from '../../../src/state/conditioning-modality.ts'
import { durationCeilingMins } from './duration.ts'
import {
  DELOAD_CONDITIONING_INTENSITY_MAX,
  DELOAD_MIN_SETS,
  DELOAD_SET_FACTOR,
  type AnchoredExercise,
  type SessionDirective,
  type TrainingHistory,
} from './training-history.ts'

/**
 * `PROMPT_v4.md`'s own version, and it is 5 rather than 4.1 on purpose:
 * removing the library dump and moving eligibility into code is a major prompt
 * change. It is stamped on every session beside `CONTRACT_VERSION`, which moves
 * independently because the two change for different reasons (§10).
 *
 * 5.1.0 is OVR-02: the TRAINING HISTORY block, the directive handling it carries
 * and the instruction never to compute a load. A minor bump rather than a major
 * one because nothing was removed and no output field moved — `CONTRACT_VERSION`
 * is untouched, which is the requirement's own condition for leaving it alone.
 * 5.1.1 restores main-work thematic guidance, treats enabled sections as available
 * choices and composes to the time available. The output contract is unchanged.
 * 5.2.0 is REQ-010 (U31): overview and section_notes are requested as null, and the
 * clauses asking for introductions, adjustment explanations and the directive's RPE
 * ceiling in section_notes are gone. Minor, because composition rules were removed
 * and no field moved. `CONTRACT_VERSION` stays 4.1.0: both keys stay required and
 * `string | null`, so the shape a response is parsed against did not change.
 * Restoring introductions: GENERATION_CONTRACT §13.
 * 5.2.1 is REQ-009 (U27): requested intensity is one 1–10 choice for every goal,
 * each goal's range is applied downstream by `effectiveIntensity`, and the rep
 * guidance names effective_intensity as the value it scales by.
 * A patch: no rule, output field or progression policy was added or moved.
 * 5.3.0 is REQ-018 (E03): the LADDER TIMING rules and the block's `ladder_timing`
 * key, requested now that it validates (TASK-038) and persists (TASK-039).
 * Minor, because a composition rule was added. The output shape gained a key, so
 * `CONTRACT_VERSION` moves too, to 4.2.0 (GENERATION_CONTRACT §10).
 * 5.4.0: reviewed compact V3 conditioning and eligible squat-anchor retention.
 * 5.5.0 is V4 TASK-005 (REQ-005): one Balanced program. GOAL SHAPES and the
 * other Goal-shaped clauses are replaced at the source by PROGRAM, the request
 * states `program` and `recovery` instead of a Goal, and saved Experience is no
 * longer sent. Minor: instructions changed, no output field moved, so
 * `CONTRACT_VERSION` stays 4.2.0.
 * 5.6.0 is V4 TASK-009 (REQ-008): one compact BALANCED COMPOSITION policy for
 * full, section and swap composition replaces PROGRAM, the intensity-scaled
 * lifting reps/sets/loads, the intensity-gated warmup clause and the core
 * instruction at their source; lifting uses the accepted ordinary bands whatever
 * the intensity. The request gains the PREPARED CONTEXT block (TASK-002's compact
 * multi-session context; `none` keeps the ordinary baseline). Minor: no output
 * field moved, so `CONTRACT_VERSION` stays 4.2.0.
 * 5.7.0 is V4 TASK-010 (REQ-009): new work is prescribed in reps or time, one
 * modality per conditioning block beside its own clock or cap, never distance
 * or calories; carries stay timed and never take reps; a ladder done in every
 * window uses scheduled_starts; a short ladder is not held to a main ladder's
 * total. The metre-based rowing estimate is gone with the distance it implied.
 * `validate.ts` refuses the rest (`src/state/conditioning-modality.ts`). Minor:
 * the output contract is byte-identical — `distance` stays readable for legacy
 * sessions — so `CONTRACT_VERSION` stays 4.2.0.
 * 5.8.0 is V4 TASK-007 (REQ-007): Intensity is conditioning demand only. The
 * request's `effective_intensity` line is replaced by the one versioned
 * `conditioning_directive` line (`src/state/conditioning-intensity.ts`) — the
 * effective value with its lower/ordinary/higher demand, or `none` under an
 * explicit Recovery session or with no conditioning pool — which full and both
 * swap modes serialize identically. The slider value stays as
 * `requested_intensity`. The system prompt is byte-identical; minor because the
 * request block changed and no output field moved, so `CONTRACT_VERSION` stays
 * 4.2.0.
 * 5.9.0 is V4 TASK-013 (REQ-013): the PREPARED CONTEXT block is filled by the
 * bounded prepared-context lookup and may close with movement guidance rows —
 * a candidate's equipment, section, the rep band its code-owned load decision
 * is for and that decision's direction, never a load — and the whole block
 * stays within the declared `PREPARED_CONTEXT_BOUND.maxBytes`
 * (`src/state/v4-generation-context.ts`). The system prompt is byte-identical;
 * minor because the request block changed and no output field moved, so
 * `CONTRACT_VERSION` stays 4.2.0.
 * 5.10.0 is the V4 pre-release prompt/check agreement fix (2026-12-09): the
 * instructions state what the checks refuse, in the checks' own terms. The
 * high-demand list names its time-only movements and a carry or time-only
 * movement makes its block all time (one modality per conditioning block); the
 * request states the duration limit beside the target and DURATION states how
 * code counts time (`duration.ts`); circuit rest is named as
 * round_rest_seconds; an offered core group is usable in offered accessory and
 * conditioning blocks, stated on its heading and accepted by check 1; and the
 * output contract offers only reps|time and a null distance_unit, overview and
 * section_notes (the parsed shape is unchanged, so `CONTRACT_VERSION` stays
 * 4.2.0). Minor: rules were stated, none added to the verdict, which only
 * widened for core.
 * 5.11.0 is the compact answer (2026-12-18): the answer is written without
 * indentation, `overview`, `section_notes` and `distance_unit` are no longer
 * asked for, and the keys marked "omit when null" (`OMITTABLE_KEYS` in
 * `claude.ts`) are left out when they have no value. `parseCompletion` writes
 * them back as null before the strict schema, so the parsed shape is unchanged
 * and `CONTRACT_VERSION` stays 4.2.0; a full answer still parses. Minor: fewer
 * output tokens for the same workout, no rule added or removed.
 */
export const PROMPT_VERSION = '5.11.0'

export { CONTRACT_VERSION }

type GoalPreset = Enums<'goal_preset'>

// ─────────────────────────────────────────────────────────────────────────────
// The effective request
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Active recovery's ceiling. The system prompt states the clamp as an
 * accomplished fact — *"Intensity is already clamped to 1–3"* — so it has to be
 * true before the prompt is assembled and not checked afterwards. A prompt that
 * says the number is clamped while carrying an unclamped one is worse than no
 * clamp at all: it is a false premise the model will compose against.
 */
export const ACTIVE_RECOVERY_INTENSITY_MAX = INTENSITY_BY_GOAL.active_recovery.max

/**
 * The intensity the session is actually composed at (REQ-009, U27). The athlete
 * requests one 1–10 number; the program's range is applied here, downstream of
 * the form, from the one table the browser shares — so a Recovery session stays
 * at 1–3 whatever was requested, and the requested number travels beside it
 * unchanged.
 */
export { effectiveIntensity }

/**
 * The sections the prompt announces. A Recovery session's are fixed at
 * warmup/mobility/cooldown by `generation_candidates` whatever the profile
 * stores (GEN-02a), so announcing any other list would describe a candidate set
 * the caller was never given.
 */
export function effectiveSections(
  program: ResolvedProgram,
  enabled: readonly SectionType[],
): readonly SectionType[] {
  return program.recovery ? RECOVERY_SECTIONS : enabled
}

/** What the caller asked for, before any clamp has been applied. */
export interface RequestedSession {
  readonly requestId: string
  /**
   * The request's `goal` field as sent. It is resolved to the program
   * (`programFromGoal`, TASK-005) and not carried past resolution:
   * `active_recovery` is an explicit Recovery session, and every other value —
   * a stored legacy Goal an older client still sends included — is Balanced.
   */
  readonly goal: GoalPreset
  /** Null is a legitimate answer: a session with no focus of the day. */
  readonly focus: SessionFocus | null
  readonly requestedIntensity: number
  readonly durationTargetMins: number
  readonly enabledSections: readonly SectionType[]
}

/**
 * The request as composed against — §1's "effective request": the resolved
 * Balanced program and whether this one workout is Recovery, never a Goal. It
 * keeps both intensities rather than overwriting one, because the prompt states
 * both and a session that was clamped should say so rather than look like a
 * request nobody made.
 */
export interface EffectiveRequest extends Omit<RequestedSession, 'goal'>, ResolvedProgram {
  readonly effectiveIntensity: number
  readonly effectiveSections: readonly SectionType[]
}

export function resolveEffectiveRequest(requested: RequestedSession): EffectiveRequest {
  const { goal, ...rest } = requested
  const program = programFromGoal(goal)
  return {
    ...rest,
    ...program,
    effectiveIntensity: programIntensity(program, requested.requestedIntensity),
    effectiveSections: effectiveSections(program, requested.enabledSections),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// History and soft preferences
// ─────────────────────────────────────────────────────────────────────────────

/** One movement pattern and how often it has been trained lately. */
export interface PatternFrequency {
  readonly pattern: Enums<'movement_pattern'>
  readonly count: number
}

/**
 * §3's "compact pattern-frequency and recent-ID summary". Every part of it is
 * optional in the sense that it can be empty — a first session has no history,
 * and the prompt says `none` rather than printing three empty headings.
 */
export interface RecentHistory {
  /** Most recent first, the way the summary reads. */
  readonly focuses: readonly SessionFocus[]
  readonly patterns: readonly PatternFrequency[]
  readonly exerciseIds: readonly string[]
}

/**
 * The soft half of DATA-05, and the free text from the request. Neither
 * filters anything: eligibility already ran, so these can only reorder valid
 * options, never make a workout unsafe (GENERATION_CONTRACT §3).
 */
export interface SoftPreferences {
  /** `avoid` and `prefer_not` — `deprioritized(...)` in `constraint-selectors`. */
  readonly constraints: readonly UserConstraint[]
  /** The request's own notes. Context for composition, never a constraint. */
  readonly notes: string | null
}

/**
 * Everything the user message is assembled from. There is no athlete Experience
 * here, by design (REQ-005): it is not sent to the model and chooses no pool,
 * branch, format or number.
 */
export interface PromptInput {
  readonly request: EffectiveRequest
  readonly sections: readonly SectionCandidates[]
  readonly history: RecentHistory
  readonly preferences: SoftPreferences
  /**
   * OVR-02's block: the anchored exercises, the session directive and the
   * conditioning trend. Required rather than optional, and required even when
   * there are no anchors at all — a first session has an empty block and a
   * `normal` directive, which is a fact worth stating, where a missing field is
   * a caller that forgot. `buildTrainingHistory(...)` produces it.
   */
  readonly training: TrainingHistory
  /**
   * V4 TASK-009: TASK-002's compact multi-session context, as the prepared
   * lookup (TASK-013) supplies it. Absent, `null` or unreadable is the ordinary
   * Balanced baseline and is stated as `PREPARED CONTEXT none`. Its summary is
   * composition's. Its movement guidance is numeric filling's: V4 TASK-013
   * states only which candidate, section and rep band a code-owned load
   * decision is for and its direction, never the load.
   */
  readonly context?: CompactTrainingContext | null
}

// ─────────────────────────────────────────────────────────────────────────────
// System prompt
// ─────────────────────────────────────────────────────────────────────────────

/**
 * V4 REQ-008 (TASK-009): the one compact Balanced composition policy. It is the
 * system prompt's own section, so a full generation and a `generate-section`
 * swap — which reuses `SYSTEM_PROMPT` unchanged and appends only its slot's
 * directive — are composed under exactly this text; each path supplies its own
 * context in the user message, never a second policy. It replaces, at their
 * source, 5.5.0's `PROGRAM` section, the intensity-scaled lifting reps, sets and
 * loads, the intensity-gated warmup clause and the core instruction.
 *
 * The code half of the same policy — which pools a Balanced workout cannot
 * compose without, and what the prepared context marks — is
 * `src/state/composition-policy.ts`. `PREPARED CONTEXT` is the user-message
 * block that module derives (`compositionContextOf`).
 */
export const BALANCED_COMPOSITION = `BALANCED COMPOSITION
Full, section and swap requests share this policy. Compose useful Balanced training within the
effective duration and candidates. Allocate time by priority: relevant preparation, a meaningful
anchor and its rest, the first useful accessory grouping, one meaningful conditioning piece, more
accessories, then optional standalone core. These are priorities, not required sections; order
execution to suit the session.
Include conditioning most of the time; it may be heavily loaded. It may be omitted only if PREPARED
CONTEXT marks recent substantial conditioning or no meaningful piece fits; keep accessories either
way. No context keeps this baseline; no quota or compensation.
Integrate purposeful core into accessory or conditioning work, ladders or EMOMs where it fits.
Standalone core is lowest priority; it may rise modestly when known purposeful core is infrequent,
never as catch-up. Bracing is no core dose; unknown is not absent.
Choose a useful subset of enabled_sections; never a disabled section.
recovery true: gentle mobility and recovery flow only. Intensity is already clamped to 1–3.
Choose non-loaded, non-explosive movement; no finishers or timed blocks.`

/**
 * `PROMPT_v4.md` §2, verbatim. The spec is the source and this is a copy of it,
 * which is a duplication worth naming: `src/test/generation-prompt.test.ts`
 * reads the fenced block out of the markdown and compares the two byte for
 * byte, so the copy cannot drift — editing the prompt means editing the spec.
 */
export const SYSTEM_PROMPT = `You compose personalized workouts for CLEAR from a pre-resolved candidate set.

Return one JSON object matching the supplied schema and no other text. Select only exercise_id
values present in the candidate group for that section. Select equipment only from that
candidate's usable_equipment. Return structure and prescription fields only; do not return exercise
names, equipment display strings, coaching cues, regressions, or factual catalog content.
Write no workout overview or section introduction.
Use block_notes only for necessary execution instructions; otherwise omit it. No effort-category slogans,
editorial commentary or adjustment explanations.

PRIORITY
1. Safety and the supplied hard boundary
2. Explicit user notes and exclusions represented in the input
3. The Balanced composition and requested duration
4. Focus relevance and conditioning intensity
5. Productive recurrence and useful variety

${BALANCED_COMPOSITION}

STRUCTURES
- standard: independent sets; normal for warmup, primary, accessory, core, and cooldown.
- superset: two back-to-back movements; shared rest only in round_rest_seconds, member rest_seconds 0/null.
  Prefer compatible antagonist/non-competing pairs; avoid competing stabilizers and awkward equipment changes.
- circuit: at least three movements, fixed rounds, round_rest_seconds after a round. Arrange smooth
  transitions; keep repeated equipment adjacent and avoid repeated floor/standing changes.
- emom: one movement per minute or two alternating movements; never cram three into a minute.
- amrap: two to four movements per round.
- for_time: fixed work with a timer cap.
Timed blocks enable a clock; never timer_type=none.

LADDER TIMING
Rep pattern and timing are separate. ladder_timing is null unless a timed block has a ladder
rep_scheme. Choose rounds, interval or cap per session; none is standard. rounds = each
target_sequence length; block rounds null or equal. Fixed companions stay fixed, every round.
- scheduled_starts (emom|for_time): round k starts at (k − 1) × interval_seconds;
  timer_seconds = rounds × interval_seconds; round_rest_seconds null.
- for_time (for_time): free-paced; interval_seconds and cap_seconds null.
- capped_window (for_time|amrap): cap_seconds bounds the whole ladder and equals timer_seconds.

REP AND SET GUIDANCE
- Lifting ignores intensity: anchor about 3×5, 2–3 min rest; accessories 2–3×8–12, 60–90s rest;
  standalone core 2–3 sets. Never shorten prescribed rest.
- Conditioning reps by intensity: 1–2 → 5–8 per round; 3–4 → 6–10; 5–7 → 8–12;
  8–10 → 10–15, adjusted down when work is technically demanding.
- Sequence targets are allowed for ladders/pyramids; represent them with target_kind=sequence and
  target_sequence. A range uses target_kind=range. Rounds always belong to the block.

LOAD GUIDANCE
Lifting load ignores intensity, even without conditioning: rir 2–3, prior_session where TRAINING
HISTORY lists the exercise, or bodyweight.
Use only the contract's load_type/load_value representation. Never invent a prior-session number.
Never compute, state or narrate a weight, anywhere, including block_notes and tempo. Code fills
loads from logged history.

TRAINING HISTORY AND DIRECTIVES
TRAINING HISTORY lists recent capacity per exercise: confidence, time since training and a label,
never loads; code fills loads afterwards.
- SESSION DIRECTIVE normal: compose as the program asks.
- SESSION DIRECTIVE deload: the same movements rather than novelty. Apply the stated working-set
  multiplier, hold rep targets where they are, and keep conditioning at or below the stated intensity.
- SESSION DIRECTIVE re_entry: one fewer working set on every exercise the block notes as re-entry,
  and conservative cues.
- CONDITIONING TREND ready: add a round, add reps per round, or shorten a time cap by about 10%.
  hold: keep the density where it was. backing_off: drop a round or lengthen the cap by about 15%.
An exercise noted stalled may be swapped for a close variation, which is often the right answer to a
plateau. It is a preference; the program and thematic coherence still win.

SECTION COMPOSITION
Build a coherent theme from chosen main work and focus: ramp → main work → support → descent.
Choices are focal/supporting, contrasting/balancing, prep/recovery or general conditioning. Encode
their job and theme link with the schema's session_function and anchor_relationship values.
- Warmup progresses general movement → dynamic range → activation → specific movement prep.
  Prepare the main work's candidate components; protect rehearsal before heat-building. Include
  specific anchor prep when available.
Warmup glute-bridge uses bodyweight.
- Primary chooses one \`can_be_primary\` compound relevant to the focus; availability is resolved.
- Accessory supports the theme's synergists/stabilizers or opposing pattern, not random novelty.
- Standalone core: superset only for simple transitions.
- Conditioning uses two to four movements per block, all reps or all time, with sustainable flow and practical setup.
- Cooldown targets muscles actually worked; its amount fits the available time.

CONDITIONING COMPOSITION
Use these as flexible guides within the existing request, recovery directives and candidate boundary; never force volume to satisfy a quota.
At intensity 5+, include a suitable high-demand movement when available: burpees, db-thruster, swing, snatch, box-jumps, squat-jumps, high-pulls; time-only rowing-machine, assault-bike, sled-push, sled-pull, battle-ropes. Push-ups, step-ups and jump rope can share demand; air squats, crawls, climbers, runners and carries complement it. Sustained jump rope may drive a bodyweight block; otherwise use suitable volume when harder candidates do not fit.
Size fixed work from the sum across all rounds/rungs, not the pattern alone. Fit conditioning to the time protected work leaves; allow 60–90s between blocks.
For an ordinary fixed-work main block, roughly 10–15 minutes of work with a cap about 1.3 times expected work is a starting point. Estimate simple reps, swings, jumps and step-ups at 2–3s; burpees/thrusters/snatches at 4–5s; transitions at 10–15s. Adjust for movement quality and fatigue. The cap is a stopping limit, not work to fill after finishing.
Main two-movement ladders without companions should start around 50–60 total reps each, shorter ones fewer, adjusted for difficulty; fixed companions can supply demand. When both movements share each window, use scheduled_starts, whose hardest rung should occupy roughly half its window. Use only supported timing fields, never prose as a substitute.
EMOMs: roughly 25–40s work per minute at intensity 5–7, 35–45s at 8–10, adapted for technique, recovery and power quality. A demanding minute may alternate with filler; avoid filler-only higher-intensity blocks. Conditioning rep bands are starting points, not ceilings.
Never distance or calories. Carries use time, usually 30–45s, including suitcase carries for grip; no carry reps or invented weights. A carry or time-only movement makes its block all time.

HISTORY AND VARIETY
For lower-body strength with an eligible high-confidence progressing back squat anchor, retain it as the primary lift or 3x5 support using prior_session load; honor recovery directives and the session time budget.
Respect the chosen focus. Use supplied history for productive recurrence, complementary patterns
and useful variety; no forced squat/hinge alternation, biceps every upper session or novelty quota.
Useful lifts may repeat across days; do not infer absent history. Avoid redundant work within a workout.
Treat avoid/prefer-not as soft ranking signals, never permission to cross the hard candidate boundary.

DURATION
Compose to the effective duration target; its tolerance is a check, never a target. Count
preparation, cooldown, setup, transitions, separate sides and prescribed rest. When short, drop by
reverse priority: more accessories and standalone core, then conditioning, never a token finisher.
More time earns useful work, not filler. Code counts 40s per set or round of each movement (twice
if per_side), rest between sets or rounds, a timed block's whole timer or cap, and 30s per exercise
and per section; over the limit fails.

Before returning, verify internally that every ID and equipment value came from the correct section,
selected sections follow candidate-group order, target fields match target_kind, timed structures have clocks,
circuits have rounds, and the JSON matches the schema. Return JSON only.`

// ─────────────────────────────────────────────────────────────────────────────
// Output contract
// ─────────────────────────────────────────────────────────────────────────────

const enums = Constants.public.Enums

/** `a|b|c`, from the generated enum rather than a list typed out again here. */
const alternatives = (values: readonly string[]) => values.join('|')

/**
 * GENERATION_CONTRACT §5, with every enumeration read from the generated types.
 * The vocabulary Claude is offered is therefore the database's own: a value
 * added to a Postgres enum reaches the prompt with no edit here, and a value
 * that never existed cannot be offered by a list nobody kept in step.
 *
 * It is prose around a shape rather than JSON Schema on purpose — the schema's
 * own conditional rules (a target's fields, a timed block's clock) are what
 * CORE-03 rejects on, and spelling them out as `oneOf` branches would cost
 * several hundred tokens to say something the validator says anyway.
 */
export const OUTPUT_CONTRACT = `Return exactly this JSON object as compact JSON: no indentation, no line
breaks. A key marked omit is left out when it has no value; every other key is always present, and
null when it has no value.

{
  "title": "string",
  "sections": [{
    "section_type": "${alternatives(enums.section_type)} — only an enabled section",
    "section_title": "string",
    "blocks": [{
      "structure_type": "${alternatives(enums.structure_type)}",
      "rounds": "int > 0 | null — required for circuit, null when open-ended",
      "timer_type": "${alternatives(enums.timer_contract)}",
      "timer_seconds": "int > 0 | omit — required for emom, amrap, for_time",
      "round_rest_seconds": "int >= 0 | null — shared rest between rounds",
      "rep_scheme": "${alternatives(enums.rep_scheme)}",
      "block_notes": "string | omit",
      "ladder_timing": "null | {mode: ${alternatives(LADDER_TIMING_MODES)}, rounds, interval_seconds, cap_seconds}",
      "exercises": [{
        "exercise_id": "an id from this section's candidate group",
        "equipment": "a value from that candidate's usable_equipment",
        "session_function": "${alternatives(SESSION_FUNCTIONS)}",
        "anchor_relationship": "${alternatives(ANCHOR_RELATIONSHIPS)}",
        "modality": "${alternatives(NEW_WORK_MODALITIES)}",
        "sets": "int > 0 | null — null inside an open-ended block",
        "target_kind": "${alternatives(enums.target_kind)}",
        "target_value": "int > 0 when target_kind is fixed, else omit",
        "target_min": "int > 0 when target_kind is range, else omit",
        "target_max": "int > target_min when target_kind is range, else omit",
        "target_sequence": "[int > 0, …] of two or more when target_kind is sequence, else omit",
        "per_side": "boolean",
        "rest_seconds": "int >= 0 | null",
        "tempo": "string | omit",
        "load_type": "${alternatives(enums.load_guidance)}",
        "load_value": "number | omit — required unless load_type is bodyweight, prior_session or none",
        "is_interval_exercise": "boolean"
      }]
    }]
  }],
  "estimated_duration_mins": "int > 0 — diagnostic only, never authoritative"
}`

// ─────────────────────────────────────────────────────────────────────────────
// Candidate serialization
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Sections in the database enum's order — which is the arc's order, warmup
 * first and cooldown last — and candidates by id within each. §3 asks for a
 * deterministic serializer so recordings can be diffed and prompt-size
 * comparisons mean something; a retrieval that returns its rows in a different
 * order on a different day must not produce a different prompt.
 */
const SECTION_ORDER: readonly SectionType[] = enums.section_type

function bySectionOrder(a: SectionCandidates, b: SectionCandidates): number {
  return SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section)
}

/** Code-unit order, so the same input sorts the same way in every locale. */
function byExerciseId(a: Candidate, b: Candidate): number {
  return a.exerciseId < b.exerciseId ? -1 : a.exerciseId > b.exerciseId ? 1 : 0
}

const list = (values: readonly string[]) => `[${values.join(',')}]`

/**
 * One candidate, one line, in GENERATION_CONTRACT §4's shape. What is here is
 * §1's list exactly — id, patterns, role, components, muscles, usable equipment
 * and `can_be_primary` where relevant.
 *
 * What is *not* here is the candidate's name. It is the field the old prompt
 * spent the most bytes on and the one Claude is forbidden to return, because
 * hydration fills it in by id afterwards. An empty field is omitted rather than
 * printed as `[]`: the absence is the same information for a third of the cost.
 */
export function serializeCandidate(candidate: Candidate): string {
  const parts = [candidate.exerciseId]

  if (candidate.patterns.length > 0) parts.push(`patterns:${list(candidate.patterns)}`)
  parts.push(`role:${candidate.role}`)
  if (candidate.components.length > 0) parts.push(`components:${list(candidate.components)}`)
  if (candidate.muscles.length > 0) {
    parts.push(
      `muscles:${list(candidate.muscles.map((muscle) => `${muscle.muscle}:${muscle.role}`))}`,
    )
  }
  parts.push(`equipment:${list(candidate.usableEquipment)}`)
  if (candidate.canBePrimary) parts.push('can_be_primary')

  return `  ${parts.join(' | ')}`
}

/**
 * The sections whose blocks may also hold a `core` candidate (prompt 5.10.0):
 * BALANCED COMPOSITION integrates purposeful core into accessory or conditioning
 * work, and most core movements are offered only in the core group. So when the
 * core group and a host group are both offered in the same request, the core
 * group is usable inside that host's blocks — the prompt says so on the core
 * heading, and check 1 (`validate.ts`) accepts it with the core candidate's own
 * usable equipment. A request that does not offer the core group (a section
 * regeneration or swap is offered its one section) is told nothing and may not.
 */
export const CORE_HOST_SECTIONS: readonly SectionType[] = ['accessory', 'conditioning']

/** The host sections offered beside the core group, in host order; empty when core is not offered. */
export function coreHostSections(sections: readonly Pick<SectionCandidates, 'section'>[]): readonly SectionType[] {
  const offered = new Set(sections.map((section) => section.section))
  return offered.has('core') ? CORE_HOST_SECTIONS.filter((host) => offered.has(host)) : []
}

/** One section's heading and its candidates, sorted. */
function serializeSection(section: SectionCandidates, coreHosts: readonly SectionType[]): string {
  const lines = [...section.candidates].sort(byExerciseId).map(serializeCandidate)

  // The relaxation is stated rather than hidden: the model is being shown a set
  // that reached past the day's focus to make the floor, and that is a fact
  // about the candidates it is choosing from (§3).
  const notes = [
    ...(section.relaxed ? ['pattern predicate relaxed to reach the floor'] : []),
    ...(section.section === 'core' && coreHosts.length > 0 ? [`also usable in ${coreHosts.join(' and ')}`] : []),
  ]
  const heading = notes.length > 0
    ? `CANDIDATES — ${section.section} (${notes.join('; ')})`
    : `CANDIDATES — ${section.section}`

  return [heading, ...lines].join('\n')
}

// ─────────────────────────────────────────────────────────────────────────────
// User message
// ─────────────────────────────────────────────────────────────────────────────

const NONE = 'none'

/**
 * The request block. V4 TASK-007: the slider value is stated as it was set
 * (`requested_intensity`), and what it means for this composition is the one
 * versioned conditioning directive — the same function, and so the same line,
 * for full generation and for both `generate-section` swap modes, which build
 * their user message here too.
 */
function serializeRequest(request: EffectiveRequest): string {
  return [
    'REQUEST',
    `request_id: ${request.requestId}`,
    `program: ${request.program}`,
    `recovery: ${request.recovery}`,
    `focus: ${request.focus ?? NONE}`,
    `requested_intensity: ${request.requestedIntensity}`,
    serializeConditioningDirective(conditioningDirectiveFor(request)),
    `effective_duration_target_mins: ${request.durationTargetMins} (limit ${durationCeilingMins(request.durationTargetMins)})`,
    `enabled_sections: ${list(request.effectiveSections)}`,
  ].join('\n')
}

function serializeHistory(history: RecentHistory): string {
  const lines: string[] = []

  if (history.focuses.length > 0) lines.push(`recent_focuses: ${history.focuses.join(', ')}`)
  if (history.patterns.length > 0) {
    lines.push(
      `patterns: ${history.patterns
        .map((entry) => `${entry.pattern}(${entry.count})`)
        .join(' ')}`,
    )
  }
  if (history.exerciseIds.length > 0) {
    lines.push(`recent_exercise_ids: ${history.exerciseIds.join(', ')}`)
  }

  return ['RECENT HISTORY', ...(lines.length > 0 ? lines : [NONE])].join('\n')
}

/** `62%`, or `50.4%` where a whole number would hide which side of half it is. */
function sharePercent(share: number): string {
  const percent = share * 100
  const whole = Math.round(percent)
  return `${Math.abs(percent - whole) < 1e-9 ? whole : percent.toFixed(1)}%`
}

const known = (value: boolean | null) => (value === null ? 'unknown' : value ? 'yes' : 'no')

/** The columns of a prepared-context row, named once. */
const PREPARED_CONTEXT_COLUMNS = 'date | focus | completed | conditioning share | purposeful core'

/** The columns of a movement guidance row (V4 TASK-013), named once. */
const MOVEMENT_GUIDANCE_COLUMNS = 'movement | equipment | section | reps | load decision'

/** The block with no prepared context: the ordinary Balanced baseline. */
export const PREPARED_CONTEXT_NONE = ['PREPARED CONTEXT', NONE].join('\n')

/**
 * V4 TASK-009: the compact multi-session context, stated rather than
 * interpreted. Dates and attendance stay distinguishable; a share or core
 * exposure nobody measured is `unknown`, never zero or absent; and the one
 * judgement the policy relies on — reliable, strictly-over-half conditioning —
 * is marked `substantial` by code (`compositionContextOf`), so the model never
 * compares a number against 50%. No context is the ordinary baseline: `none`.
 *
 * V4 TASK-013: then the movement guidance rows the lookup supplied for this
 * request's candidates — the equipment, section and rep band a code-owned load
 * decision is for, and its direction (`increase`, `hold`, `decrease`). Never a
 * load: the app fills every load after generation.
 */
function renderPreparedContext(
  context: CompositionContext | null,
  movements: readonly MovementGuidanceLine[],
): string {
  if (context === null && movements.length === 0) return PREPARED_CONTEXT_NONE

  const lines = [
    context === null ? 'PREPARED CONTEXT' : `PREPARED CONTEXT (multi-session summary as of ${context.asOf})`,
  ]
  if (context !== null && context.periods.length > 0) {
    lines.push(
      `attendance sessions/completed: ${context.periods
        .map((period) => `${period.start}..${period.end} ${period.sessionCount}/${period.completedCount}`)
        .join('; ')}`,
    )
  }
  if (context !== null && context.sessions.length > 0) {
    lines.push(
      PREPARED_CONTEXT_COLUMNS,
      ...context.sessions.map((session) =>
        [
          session.date,
          session.focus,
          session.completed ? 'yes' : 'no',
          session.conditioningShare === null
            ? 'unknown'
            : `${sharePercent(session.conditioningShare)}${session.substantialConditioning ? ' substantial' : ''}`,
          known(session.purposefulCore),
        ].join(' | '),
      ),
    )
  }
  if (movements.length > 0) {
    lines.push(
      MOVEMENT_GUIDANCE_COLUMNS,
      ...movements.map((movement) =>
        [movement.exerciseId, movement.equipment, movement.section, movement.reps, movement.decision].join(' | '),
      ),
    )
  }
  return lines.join('\n')
}

/**
 * V4 TASK-013: the block, held to the declared `PREPARED_CONTEXT_BOUND.maxBytes`.
 * The lookup's own caps keep an ordinary context well inside it; if a block
 * would still exceed it (unusually long identifiers), rows are left out until
 * it fits — movement guidance from the last row, then the oldest sessions, then
 * the oldest periods — so the request never carries more than the bound.
 */
function serializePreparedContext(input: Pick<PromptInput, 'context' | 'sections'>): string {
  let context = compositionContextOf(input.context)
  let movements = movementGuidanceLines(input.context, input.sections)

  for (;;) {
    const block = renderPreparedContext(context, movements)
    if (byteLength(block) <= PREPARED_CONTEXT_BOUND.maxBytes) return block
    if (movements.length > 0) {
      movements = movements.slice(0, -1)
    } else if (context !== null && context.sessions.length > 1) {
      // Newest first: the last row is the oldest.
      context = { ...context, sessions: context.sessions.slice(0, -1) }
    } else if (context !== null && context.periods.length > 0) {
      // Oldest first: the first period is the oldest.
      context = { ...context, periods: context.periods.slice(1) }
    } else {
      context = null
    }
  }
}

/**
 * The `PREPARED CONTEXT` block exactly as the request carries it — what a
 * measurement of the bytes the prepared context adds reads (V4 TASK-013).
 */
export function preparedContextBlock(input: Pick<PromptInput, 'context' | 'sections'>): string {
  return serializePreparedContext(input)
}

/**
 * §"Generation Impact"'s heading, and the sentence that makes the decision on
 * open question 6 visible to the thing the decision is about: labels only, and
 * the loads are the app's.
 */
const TRAINING_HISTORY_HEADING =
  'TRAINING HISTORY (labels and confidence only — the app fills every load after generation)'

/** The columns, named once so the rows below need no keys of their own. */
const TRAINING_HISTORY_COLUMNS = 'exercise_id | equipment | confidence | sessions | last trained | note'

/** `4d ago`, and `today` for a session logged the same day. */
function lastTrained(days: number): string {
  return days === 0 ? 'today' : `${days}d ago`
}

/**
 * One anchored exercise. Unpadded, because column alignment is whitespace the
 * request pays for per generation and the header already names the fields.
 */
function serializeAnchor(anchor: AnchoredExercise): string {
  return [
    anchor.exerciseId,
    anchor.equipment,
    anchor.confidence,
    `${anchor.sessionCount}`,
    lastTrained(anchor.daysSinceLastSession),
    anchor.note ?? '',
  ].join(' | ')
}

/**
 * What the directive asks for, as numbers rather than as an adjective.
 *
 * §4's "reduced by ~40%" is a multiplier here for the same reason the anchor
 * itself is withheld: arithmetic is code's. A model told to reduce sets "by about
 * 40%" rounds in whichever direction suits the session it already meant to
 * write; a model told to multiply by 0.6 and floor at 2 has been given the answer
 * and only has to apply it.
 */
function directiveRules(directive: SessionDirective): readonly string[] {
  switch (directive) {
    case 'deload':
      return [
        `working sets × ${DELOAD_SET_FACTOR} rounded down, never below ${DELOAD_MIN_SETS}`,
        'rep targets unchanged',
        `conditioning at intensity ${DELOAD_CONDITIONING_INTENSITY_MAX} or lower`,
      ]
    case 're_entry':
      return [
        'one fewer working set on every exercise noted re-entry',
        'conservative coaching cues',
      ]
    case 'normal':
      return []
  }
}

/**
 * §"Generation Impact"'s block: the anchored exercises, then the two directive
 * lines. The session directive is printed whether or not there are anchors — a
 * first session composes under `normal`, and saying so is cheaper than leaving
 * the model to infer it. The conditioning trend is printed only when OVR-03's
 * code computed one: fewer than three qualifying sections is no read, and a
 * `hold` printed in its place would be a guess the model treats as a fact.
 */
function serializeTrainingHistory(training: TrainingHistory): string {
  const rows =
    training.anchors.length > 0
      ? [TRAINING_HISTORY_COLUMNS, ...training.anchors.map(serializeAnchor)]
      : [NONE]

  const rules = directiveRules(training.directive)

  return [
    TRAINING_HISTORY_HEADING,
    ...rows,
    `SESSION DIRECTIVE: ${training.directive}`,
    ...(rules.length > 0 ? [`DIRECTIVE RULES: ${rules.join(' · ')}`] : []),
    ...(training.conditioningTrend === null
      ? []
      : [`CONDITIONING TREND: ${training.conditioningTrend}`]),
  ].join('\n')
}

/** A constraint's target, in the one line the prompt gives it. */
function serializeTarget(constraint: UserConstraint): string {
  const { target } = constraint

  switch (target.scope) {
    case 'exercise':
      return `exercise:${target.exerciseId}`
    case 'movement_pattern':
      return `movement_pattern:${target.pattern}`
    case 'equipment':
      return `equipment:${target.equipmentId}`
  }
}

function serializePreferences(preferences: SoftPreferences): string {
  const lines = preferences.constraints.map(
    (constraint) => `${constraint.action}: ${serializeTarget(constraint)}`,
  )

  // Notes travel verbatim and quoted. There is no parse anywhere in this
  // codebase that turns prose into a constraint — a deterministic exclusion is
  // a `user_constraints` row (DATA_MODEL §5) — so the quotes are the whole of
  // what marks it as the user's words rather than an instruction.
  const notes = preferences.notes?.trim()
  if (notes) lines.push(`notes: "${notes}"`)

  return ['SOFT PREFERENCES', ...(lines.length > 0 ? lines : [NONE])].join('\n')
}

/**
 * §3's assembly, in §3's order: request, history, prepared context, training
 * history, preferences, candidates by section, output contract. The order is
 * stable so two recordings of the same request differ only where the request did.
 *
 * TRAINING HISTORY sits directly after RECENT HISTORY (and the prepared context
 * that summarizes the same sessions, V4 TASK-009) because the two answer the
 * same question at different resolutions — what has been trained, and what the
 * training produced — and because everything below it is either a preference or a
 * set to choose from. It is above the candidates for the reason §"Prompt changes
 * required" gives: the directive changes how the candidates are used, so it has
 * to be read before them.
 */
export function buildUserMessage(input: PromptInput): string {
  const coreHosts = coreHostSections(input.sections)
  return [
    serializeRequest(input.request),
    serializeHistory(input.history),
    // V4 TASK-009: beside the recent history it summarizes at another
    // resolution, and above the candidates it changes the use of.
    serializePreparedContext(input),
    serializeTrainingHistory(input.training),
    serializePreferences(input.preferences),
    ...[...input.sections].sort(bySectionOrder).map((section) => serializeSection(section, coreHosts)),
    ['OUTPUT CONTRACT', OUTPUT_CONTRACT].join('\n'),
  ].join('\n\n')
}

// ─────────────────────────────────────────────────────────────────────────────
// Retry addendum
// ─────────────────────────────────────────────────────────────────────────────

/**
 * §4. The original prompt is reused and only the typed failure is appended —
 * there is no "fix this field" request and no partial object handed back,
 * because a model asked to patch what it already got wrong returns the same
 * shape with a different defect in it.
 */
export function withRetryCorrection(userMessage: string, failure: RetryFailure): string {
  const detail = failure.detail?.trim()

  return [
    userMessage,
    [
      'RETRY CORRECTION',
      `The prior response failed: ${failure.code}.`,
      ...(detail ? [detail] : []),
      'Return a complete corrected JSON object. Do not explain the correction.',
    ].join('\n'),
  ].join('\n\n')
}

/**
 * The failure a retry is told about: the contract's §9 code, and the specific
 * invalid id, field or overrunning block where there is one. Nothing else — a
 * stack trace or a raw response would be the model's own mistake read back to
 * it as instruction.
 */
export interface RetryFailure {
  readonly code: string
  readonly detail?: string | null
}

// ─────────────────────────────────────────────────────────────────────────────
// Measurement
// ─────────────────────────────────────────────────────────────────────────────

/**
 * §5's record: which prompt composed a session, which contract its output is
 * parsed against, and how large the prompt actually was. Bytes rather than an
 * estimated token count, because bytes are a fact this process can measure and
 * tokens are the API's answer — which `claude.ts` records separately, from the
 * response, rather than guessing here.
 */
export interface PromptMeasurement {
  readonly promptVersion: string
  readonly contractVersion: string
  readonly systemBytes: number
  readonly userBytes: number
  readonly totalBytes: number
  readonly sectionCount: number
  readonly candidateCount: number
  /** How many anchored exercises the TRAINING HISTORY block carried (OVR-02). */
  readonly anchoredExerciseCount: number
  /** Which directive the session was composed under, recorded beside the version. */
  readonly sessionDirective: SessionDirective
}

const encoder = new TextEncoder()

export const byteLength = (value: string): number => encoder.encode(value).length

export function measurePrompt(
  userMessage: string,
  input: Pick<PromptInput, 'sections' | 'training'>,
  systemPrompt: string = SYSTEM_PROMPT,
): PromptMeasurement {
  const systemBytes = byteLength(systemPrompt)
  const userBytes = byteLength(userMessage)
  const { sections, training } = input

  return {
    promptVersion: PROMPT_VERSION,
    contractVersion: CONTRACT_VERSION,
    systemBytes,
    userBytes,
    totalBytes: systemBytes + userBytes,
    sectionCount: sections.length,
    candidateCount: sections.reduce((total, section) => total + section.candidates.length, 0),
    anchoredExerciseCount: training.anchors.length,
    sessionDirective: training.directive,
  }
}

/** The assembled prompt, and what it measured. */
export interface AssembledPrompt {
  readonly system: string
  readonly user: string
  readonly measurement: PromptMeasurement
}

export function assemblePrompt(input: PromptInput): AssembledPrompt {
  const user = buildUserMessage(input)

  return {
    system: SYSTEM_PROMPT,
    user,
    measurement: measurePrompt(user, input),
  }
}
