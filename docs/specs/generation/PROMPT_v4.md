# CLEAR composition prompt — contract 4.2

> **Prompt version:** `5.11.0`\
> **Contract version:** `4.2.0`\
> **Status:** implementation-ready baseline  
> **Why the filename says v4:** it marks the v4 architecture checkpoint. The prompt itself is
> version 5 because removing the library dump and moving eligibility into code is a major prompt change.  
> **5.1.0 (OVR-02):** the `TRAINING HISTORY` block, the session directive it carries, and the
> instruction never to compute a load. Contract version unchanged — no output field moved.\
> **5.1.1:** enabled sections are available choices, not mandatory membership; compose the closest
> useful workout for the time and explain adjustments. Main work gives the workout its coherent
> theme and goal character; saved experience is supplied only when known. Contract version unchanged.
> **5.1.2:** encode superset shared rest on its block; reject positive member rest that execution
> intentionally ignores. No field relocation, rest minimum, stored-row or contract-version change.\
> **5.2.0 (REQ-010, U31):** request `overview` and every `section_notes` as null; remove the
> clauses that asked for adjustment explanations in the overview or section notes and for the
> deload/re-entry RPE ceiling in `section_notes`. The prose is removed, not relocated. Numerical
> directive rules (set multiplier and floor, unchanged reps, conditioning intensity, re-entry set
> reduction) are unchanged. Contract version unchanged — both keys stay required and
> `string | null`, so the parsed shape did not move. Restoration: `GENERATION_CONTRACT.md` §13.\
> **5.2.1 (REQ-009, U27):** the athlete requests one 1–10 intensity for every goal; the existing
> per-goal ranges (strength 3–10, hypertrophy 3–9, conditioning 4–10, balanced 1–10,
> active recovery 1–3; `src/state/intensity.ts`) are applied downstream as `effective_intensity`, and the
> rep guidance names that value. No rule, output field, progression policy or contract-version change.\
> **5.3.0 (REQ-018, E03):** the `LADDER TIMING` rules and the block key `ladder_timing`
> (`scheduled_starts`, free-paced `for_time`, `capped_window`), requested only now that the key
> validates (TASK-038) and persists (TASK-039). Round count, interval and cap are the model's choice
> per session; no value is standard. A composition rule was added, so the prompt is a minor bump; the
> generated output gained a key, so the contract moves to `4.2.0` (`GENERATION_CONTRACT.md` §5.1, §10).

This is the composition policy for `GEN-02b`. It carries forward the useful coaching judgment
from v3 while honoring the v4.1 boundary: code resolves eligibility and candidates; Claude selects
and structures only; code validates, hydrates facts, and persists.

> **5.4.0 (reviewed V3):** compact conditioning composition, execution-only block notes and eligible progressing squat-anchor retention. Existing ladder timing/contract4.2 and code-owned loads unchanged. Owner-approved size budget recorded in tests.

> **5.5.0 (V4 TASK-005, REQ-005):** one Balanced program. `GOAL SHAPES` is replaced at the source by
> `PROGRAM` (the former balanced shape, plus the explicit one-workout Recovery session that was the
> `active_recovery` shape); the Goal-shaped clauses in `PRIORITY`, `LOAD GUIDANCE`,
> `TRAINING HISTORY AND DIRECTIVES` (including the hypertrophy rep-band preference) and `DURATION`
> now name the program. The request states `program` and `recovery` instead of a Goal, and saved
> athlete Experience is no longer sent. The resolver is `src/state/program.ts`. No output field
> moved; contract version unchanged.

> **5.6.0 (V4 TASK-009, REQ-008):** one compact `BALANCED COMPOSITION` policy, shared by full
> generation and the `generate-section` swap (which reuses this system prompt and appends only its
> slot directive), replaces `PROGRAM` at the source. Allocation priority: relevant preparation →
> anchor and its rest → first accessory grouping → one meaningful conditioning piece → more
> accessories → optional standalone core; priorities, not required sections, with execution order
> suiting the session. Conditioning is usual; it may be omitted only when `PREPARED CONTEXT` marks
> recent substantial conditioning (completed, measured, strictly over 50% of allotted time) or no
> meaningful piece fits, and accessories are kept either way. Purposeful core is integrated;
> standalone core is lowest priority. The superseded intensity instructions are removed at their
> source: lifting uses the accepted ordinary bands whatever the intensity (anchor about 3×5 with
> 2–3 min rest, accessories 2–3×8–12 with 60–90 s rest, standalone core 2–3 sets; lifting load
> `rir` 2–3, `prior_session` or bodyweight), the warmup no longer gates prep on intensity, and only
> conditioning reps still scale with it. `HISTORY AND VARIETY` asks for productive recurrence
> without forced squat/hinge alternation, biceps-every-upper-session or novelty quotas, and
> `DURATION` counts preparation, cooldown, setup, transitions, separate sides and prescribed rest,
> with the tolerance a check rather than a target. `CONDITIONING COMPOSITION` no longer sizes "a
> typical 30-minute conditioning request" at 15–20 minutes (a Goal-era allocation that would make
> conditioning substantial by default); conditioning fits the time protected work leaves. The
> request gains `PREPARED CONTEXT` (§3). The
> code half of the policy is `src/state/composition-policy.ts`. No output field moved; contract
> version unchanged.

> **5.7.0 (V4 TASK-010, REQ-009):** new work is prescribed in reps or time. Each conditioning block
> holds one modality for every movement ("all reps or all time"), beside its own clock or cap; the
> prompt asks for no distance or calories, carries stay timed and never take reps, a ladder whose
> movements share each window uses `scheduled_starts` (a plain EMOM alternates by minute), and a
> shorter ladder is not held to a main ladder's 50–60 total reps each. The metre-based rowing
> estimate is removed with the distance it implied; conditioning "may be heavily loaded". Everything
> else in `CONDITIONING COMPOSITION` is V3's reviewed text, unchanged. `validate.ts` refuses the rest
> through the existing bounded correction (`src/state/conditioning-modality.ts`). The output contract
> is byte-identical: `distance` and its units stay in the vocabulary because legacy sessions,
> favorites and readers still hold them. Contract version unchanged.

> **5.8.0 (V4 TASK-007, REQ-007):** Intensity is conditioning work/time demand only. The request's
> `effective_intensity` line is replaced by one versioned `conditioning_directive` line, built by
> `src/state/conditioning-intensity.ts` and serialized identically for full generation and both
> `generate-section` swap modes: `v1 intensity <effective> <lower|ordinary|higher> demand` (1–4
> lower, 5–7 ordinary, 8–10 higher — the edges of the prompt's own conditioning bands), or
> `v1 none` under an explicit Recovery session or when no conditioning pool is offered (the
> request's `recovery` and `enabled_sections` lines say which). The slider
> value stays as `requested_intensity`. The swap's conditioning slot is told to meet the directive
> rather than restating the number. The system prompt is byte-identical (lifting already ignored
> intensity since 5.6.0); code no longer derives a lifting RIR from intensity either. No output
> field moved; contract version unchanged.

> **5.9.0 (V4 TASK-013, REQ-013):** `PREPARED CONTEXT` is filled by one bounded, authenticated,
> user-scoped lookup of the stored prepared context (`supabase/functions/_shared/prepared-context.ts`,
> `src/state/v4-generation-context.ts`): the summary's recent sessions and periods, then — when this
> request's candidates have supported guidance — movement guidance rows naming the movement, its
> equipment, the section and rep band a code-owned load decision is for, and that decision's
> direction (`increase`, `hold` or `decrease`). Never a load: the app fills every load after
> generation. The whole block is held to the declared, versioned `PREPARED_CONTEXT_BOUND`
> (`v4-prepared-context-bound.1`, 600 bytes), which the strict assembled-prompt check covers. The
> system prompt is byte-identical; no output field moved; contract version unchanged.

> **5.10.0 (V4 pre-release prompt/check agreement, 2026-12-09):** the instructions state what the
> checks refuse, in the checks' own terms; no check was added. `CONDITIONING COMPOSITION` splits the
> high-demand list into rep-friendly and `time-only` movements and states that a carry or time-only
> movement makes its block all time (`validate.ts` refuses a conditioning block that mixes reps and
> time). `DURATION` states how code counts time — 40 s per set or round of each movement, twice when
> `per_side`, rest between sets or rounds, a timed block's whole timer or cap, and 30 s per exercise
> and per section (`duration.ts`) — and the request states the limit beside the target
> (`effective_duration_target_mins: 45 (limit 54)`: the target plus the 20% tolerance, rounded,
> `durationCeilingMins`). Circuit rest is named as `round_rest_seconds`. When the core group is
> offered beside an accessory or conditioning group, its heading says it is also usable there
> (`CANDIDATES — core (also usable in accessory and conditioning)`) and check 1 accepts it there with
> the core candidate's own equipment; a section regeneration or swap is offered one group and is told
> nothing. The output contract offers `reps|time` only and asks for `distance_unit`, `overview` and
> every `section_notes` as `null` (the system prompt already asked for the two introductions as
> null); the parsed shape is unchanged, so the contract version stays `4.2.0`. A refused answer's
> correction now also reports a duration overrun beside its other failures (§4). The removed
> `Your estimated_duration_mins is diagnostic only; code checks plausibility.` is still said by the
> contract's `estimated_duration_mins` line, and `recovery favors gentle mobility` by `BALANCED
> COMPOSITION`'s recovery line.

> **5.11.0 (compact answer, 2026-12-18):** the answer is shorter for the same workout. The output
> contract asks for compact JSON (no indentation or line breaks), no longer lists `overview`,
> `section_notes` or `distance_unit`, and marks `omit` the keys that are left out when they have no
> value: `timer_seconds`, `block_notes`, the four target fields, `tempo` and `load_value`. Every other
> key is still always present. `parseCompletion` (`claude.ts`, `OMITTABLE_KEYS`) writes the left-out
> keys back as `null` before the strict schema, so the parsed shape is unchanged, a full answer still
> parses, and the contract version stays `4.2.0`. A value the schema requires is refused whether it
> was left out or written as null. The system prompt says `Write no workout overview or section
> introduction.` and `otherwise omit it` for `block_notes`.

## 1. Inputs and ownership

The caller supplies:

- effective request: the resolved program (always `balanced`) and whether this one workout is an
  explicit Recovery session, focus/anchor, the requested 1–10 intensity (the slider value) and the
  versioned conditioning directive derived from it — the effective value (Recovery's 1–3;
  `src/state/intensity.ts`) and its conditioning demand, or `none` where no conditioning can be
  composed (`src/state/conditioning-intensity.ts`) — duration target, the program's available
  sections (never a stored Goal or the profile's hidden section toggles; `src/state/program.ts`);
- no athlete Experience level: it is not sent and chooses no pool, branch, format or number;
- recent-history summary and explicit soft preferences;
- the prepared compact multi-session context (TASK-002 `compactTrainingContextSchema`), from
  TASK-013's one bounded lookup of the stored records for this request's candidates, or nothing:
  absent, failed, timed-out or unreadable context is the ordinary Balanced baseline and never refuses
  the request. Its summary is composition's; its movement guidance is numeric filling's, and the
  request states only which candidate, section and rep band a load decision is for and its
  direction, never the load;
- the program's composable pools: an empty preparation, anchor, accessory or cooldown pool refuses
  the request before any model call, while an empty conditioning or standalone-core pool is left out
  of `enabled_sections` (`src/state/composition-policy.ts`);
- candidates grouped by section, with IDs, patterns, roles, components, muscles, usable equipment,
  and `can_be_primary` where relevant;
- the exact output schema from `GENERATION_CONTRACT.md` §5.

Never send the full exercise library, coaching cues, regressions, display-name dictionaries, or
rules already enforced by candidate retrieval. Claude must not invent IDs, names, equipment, cues,
regressions, or an authoritative duration.

## 2. System prompt

```text
You compose personalized workouts for CLEAR from a pre-resolved candidate set.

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

BALANCED COMPOSITION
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
Choose non-loaded, non-explosive movement; no finishers or timed blocks.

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
- Primary chooses one `can_be_primary` compound relevant to the focus; availability is resolved.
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
circuits have rounds, and the JSON matches the schema. Return JSON only.
```

## 3. User-message assembly

Build the user message in this stable order so recordings can be diffed:

```text
REQUEST
request_id: <uuid>
program: balanced
recovery: <true for an explicit Recovery session, else false>
focus: <focus or none>
requested_intensity: <int>
conditioning_directive: v1 intensity <int> <lower|ordinary|higher> demand | v1 none
effective_duration_target_mins: <int> (limit <target × 1.2, rounded>)
enabled_sections: [...]

RECENT HISTORY
<compact pattern-frequency and recent-ID summary, or "none">

PREPARED CONTEXT (multi-session summary as of <date>)
attendance sessions/completed: <start>..<end> <n>/<n>; …
date | focus | completed | conditioning share | purposeful core
<one row per summarized session, newest first: share as a percentage or "unknown", marked
"substantial" only when completed, measured and strictly over 50%; core yes | no | unknown>
movement | equipment | section | reps | load decision
<one row per candidate with supported guidance: rep band "5" or "8-12"; increase | hold | decrease>
<the heading has no "(multi-session summary …)" when only movement guidance is known; with no
usable context at all: "PREPARED CONTEXT" then "none">

TRAINING HISTORY (labels and confidence only — the app fills every load after generation)
exercise_id | equipment | confidence | sessions | last trained | note
<one line per anchored exercise, most recently trained first, at most 40, or "none">
SESSION DIRECTIVE: normal | deload | re_entry
DIRECTIVE RULES: <the directive's numeric rules; omitted under "normal">
CONDITIONING TREND: ready | hold | backing_off

SOFT PREFERENCES
<avoid/prefer-not entries and free-text notes, or "none">

CANDIDATES — <section_type>
<one compact record per candidate; the core heading adds "(also usable in accessory and conditioning)",
naming only the host groups this request offers, when the core group is offered beside one>

OUTPUT CONTRACT
<the exact JSON schema/enums from GENERATION_CONTRACT.md §5>
```

The candidate serializer is deterministic: stable section order, then stable exercise ID order.
That makes prompt-size and output-quality comparisons meaningful. The `TRAINING HISTORY` block is
deterministic the same way — most recently trained first, then exercise ID, then equipment.

`PREPARED CONTEXT` states the compact multi-session summary rather than interpreting it: dates and
attendance stay distinguishable, a share or core exposure nobody measured is `unknown` (never zero or
absent), and code marks the one comparison the policy relies on — `substantial` — so the model never
compares a number against 50%. There is no score, weighting window or quota.

The movement guidance rows (5.9.0) say which candidate, in which section and at which rep band, has a
code-owned load decision, and its direction: `increase` only from a ready, current decision still
inside the engine's own validity date and never under an explicit Recovery request; `hold` for a hold,
a recognized higher actual, or any still-valid demonstrated reference held after a failed refresh,
another policy version or a lapsed increase; `decrease`. Pending, invalidated or number-less records
are not stated. No load or unit appears, for the reason `TRAINING HISTORY` gives below. The block is
bounded (`PREPARED_CONTEXT_BOUND`): at most the three newest sessions and two periods of the last 14
days, three movement rows and 600 bytes, rows left out from the last movement, then the oldest session
and period, if a block would still exceed it.

`TRAINING HISTORY` carries labels and confidence and **never an anchor value**, which is
`OVR-01_progressive-overload.md` open question 6 decided: the model selects and structures, code fills
every load after generation, and a number in the prompt is a number that ends up narrated in a
coaching cue where it contradicts the computed one. `DIRECTIVE RULES` states the deload's set
multiplier as a multiplier for the same reason — the arithmetic belongs to code.

## 4. Retry addendum

Retry exactly once. Reuse the original prompt and append only the typed failure:

```text
RETRY CORRECTION
The prior response failed: <error code>.
<specific invalid ID/field or named duration-overrun block>
Return a complete corrected JSON object. Do not explain the correction.
```

Never ask the model to patch a partial object. A second failure becomes `generation.exhausted`.

Since 5.10.0 the correction names every refused field (up to ten) and, when the answer also runs past
the duration limit, the overrunning block and totals on a final line — the error code stays the first
failing check's. Without that line an overrun hidden behind another failure was first reported only
by the second, last attempt. Every refusal of a parsed answer reports it, the swap and section
scope checks included. A section regeneration reports the whole session's overrun when its reply
holds one section; a swap reports its reply's when the reply holds one section and one block. An
answer that does not parse reports nothing about duration.

## 5. Measurement and fixtures

GEN-02b records prompt version, contract version, input/output tokens, and serialized prompt bytes.
The implementation fixture set must include one valid request for the program, with and without
Recovery, and one malformed response
for each retryable error family. Compare `5.0.0` prompt bytes/tokens with the captured v3 baseline;
the result belongs in the GEN-02b PR, not in this static spec.
