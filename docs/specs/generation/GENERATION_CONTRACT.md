# CLEAR — Generation Contract v4.1

> **Status:** proposal, revision 2
> **Revision 2:** output nests exercises under blocks · `rounds` removed as a modality · targets discriminated (fixed / range / sequence) · validation and duration operate on blocks.
> **Status:** proposal, for review
> **Implements:** `CHANGE_SET_v0.4.md` rev 3 §4 · `DATA_MODEL.md` §6
> **Replaces:** prompt v4.0.0 and the current `generate-workout` handler contract
> **Principle:** Claude composes. Code decides eligibility, computes duration, and owns facts.

**Owner-confirmed experience (2026-10-02):** stay on a program with little thought: open the
phone, check the suggested focus, choose available duration and today's intensity, then generate
on the way to the gym. Saved context does the background work; tweaking is available but should
not normally be necessary for a useful session. "Energy" is only a loose description of the
existing intensity control, not a new readiness model or rigid conversion.

---

## 1. The pipeline

```mermaid
flowchart TD
    R["Client request<br/>focus · intensity · duration · location · notes"]
    E["Resolve effective request<br/>profile + goal clamps + constraints"]
    C["Retrieve candidates<br/>SQL: focus → patterns, equipment, exclusions, sections"]
    P["Compose<br/>Claude picks from candidates"]
    V["Validate<br/>hard checks + duration plausibility"]
    H["Hydrate<br/>names, cues, regressions from catalog"]
    S["Persist<br/>prescribed state + versions"]

    R --> E --> C --> P --> V
    V -->|pass| H --> S
    V -->|fail, once| P
    V -->|fail twice| X["Typed generation error"]
```

Everything before **Compose** is deterministic. Everything after it is deterministic. Claude occupies exactly one step, and it is the one requiring judgment.

---

## 2. What moves out of the prompt

The current system prompt describes ~24 rules and the validator checks four. Rules enforced by a query cannot be forgotten by a model, so the enforceable ones move.

| Rule, today in prose | Becomes |
|---|---|
| Exercise Inclusion Rule — anchor match or role justification | The eligibility `WHERE` clause (§3) |
| *"Upper Body → Press OR Pull"* | A `focus_pattern_map` join |
| Equipment availability | `equipment_options && available` |
| Enabled sections | Per-section candidate lists |
| *"You MUST only use exercise_id values from this list"* | Structurally true — Claude only sees eligible IDs |
| Full library dump (~140 exercises, all metadata) | ~40 candidates per request, fewer fields each |
| Duration must fit ±10% | Computed and checked in code (§7) |
| Canonical names, equipment strings, cues, regressions | Hydrated by ID (§6) |

**Stays in the prompt** — these are composition judgment and belong to the model: the session arc · goal character and thematic relationships · intensity guidance · structure-type definitions · warmup component coverage · cooldown muscle targeting · variety · section scaling · ordering and pairing.

**Execution alignment (2026-10-02 repair):** generated EMOM, AMRAP and for-time blocks must
enable their declared clock (`timer_type` cannot be `none`). This generation-level check is
stricter than the stored block shape, which is unchanged. Standard sequence targets use their
rung count for computed work/rest, through the same prescription reader execution uses; a
conflicting nullable `sets` value must not under-count or over-count the ladder.

**Effect:** the system prompt drops roughly 40%, the candidate payload roughly 70%. Fewer input tokens, fewer output tokens, and fewer retries — the retry being the largest single latency cost, since it runs the whole generation twice.

---

## 3. Candidate retrieval

Runs before the prompt is built. One query per section.

```sql
WITH focus_patterns AS (
  SELECT movement_pattern FROM focus_pattern_map WHERE session_focus = $1
),
excluded_exercises AS (
  SELECT target_exercise_id FROM user_constraints
  WHERE user_id = $2 AND action = 'exclude' AND scope = 'exercise'
),
excluded_patterns AS (
  SELECT target_pattern FROM user_constraints
  WHERE user_id = $2 AND action = 'exclude' AND scope = 'movement_pattern'
),
excluded_equipment AS (
  SELECT target_equipment FROM user_constraints
  WHERE user_id = $2 AND action = 'exclude' AND scope = 'equipment'
)
SELECT ec.id, ec.name, ec.movement_patterns, ec.exercise_role,
       ec.component_movements, ec.muscles, ec.can_be_primary,
       ARRAY(SELECT e FROM unnest(ec.equipment_options) e
             WHERE e = ANY($3) AND e <> ALL(SELECT * FROM excluded_equipment)) AS usable_equipment
FROM exercise_catalog ec
WHERE
  -- thematic eligibility: pattern match, or a role that is focus-exempt
  ( ec.movement_patterns && ARRAY(SELECT * FROM focus_patterns)
    OR ec.exercise_role = ANY(ARRAY['conditioning','mobility','activation','cardio','stability']::exercise_role[]) )
  -- section eligibility
  AND ec.sections @> ARRAY[$4::section_type]
  -- equipment: at least one usable option survives
  AND ec.equipment_options && $3
  -- user constraints
  AND ec.id <> ALL (SELECT * FROM excluded_exercises)
  AND NOT (ec.movement_patterns && ARRAY(SELECT * FROM excluded_patterns))
  AND EXISTS (SELECT 1 FROM unnest(ec.equipment_options) e
              WHERE e = ANY($3) AND e <> ALL(SELECT * FROM excluded_equipment));
```

`usable_equipment` is computed per candidate, so Claude only ever sees equipment it is allowed to choose. An exercise whose every option is excluded never appears.

**Fallback:** if a section yields fewer than a floor (suggest 8), relax the pattern predicate for that section only and record `relaxed: true` on the request. The current code has a similar escape at 20 exercises; making it per-section and recorded means a thin library shows up in diagnostics instead of silently widening.

**Soft constraints** — `avoid` and `prefer_not` — do **not** filter. They pass to Claude as a short "deprioritize these" list. They cannot make a workout unsafe because eligibility already ran; they only reorder valid options.

---

## 4. What Claude receives

**System prompt:** composition rules only, per §2.

**User prompt:**

```
EFFECTIVE REQUEST
  focus: lower_body      intensity: 7 (requested 8, clamped by goal)
  goal: strength         duration: 45 min
  experience: confident  location: Home Gym

RECENT HISTORY
  last 3 focuses: upper_body, full_body, lower_body
  patterns trained this week: press(3) pull(2) squat(1)
  avoid repeating: back-squat, rdl, barbell-row, ...

DEPRIORITIZE (soft user preference)
  exercise: box-jump — "prefer not"

NOTES (context only — not a constraint)
  "left shoulder has been a bit cranky"

CANDIDATES — primary_lift
  deadlift | patterns:[hinge] | role:compound_lift | components:[hip-hinge,posterior-chain-activation,grip,brace]
           | muscles:[hamstrings:primary,glutes:primary,erectors:synergist] | equipment:[barbell,trap-bar] | can_be_primary
  ...

CANDIDATES — accessory
  ...
```

Candidates are grouped by section, carry only what composition needs, and never include coaching cues or regressions — those are hydrated later and would be output tokens spent reproducing data already stored.

**V4 (TASK-005, REQ-005, prompt `5.5.0`):** the illustration above predates V4. The request now
states `program: balanced` and `recovery: true|false` in place of a Goal, carries no athlete
Experience, and its candidate pools are the resolved program's (`src/state/program.ts`), not the
profile's stored Goal or section toggles. The exact assembly is `PROMPT_v4.md` §3.

**V4 (TASK-009, REQ-008, prompt `5.6.0`):** the request also states `PREPARED CONTEXT` — TASK-002's
compact multi-session summary, or `none` for the ordinary baseline. An empty conditioning or
standalone-core pool is left out of the request rather than refused; an empty preparation, anchor,
accessory or cooldown pool still refuses it (`src/state/composition-policy.ts`). Full generation and
the `generate-section` swap compose under the same system prompt and its one `BALANCED COMPOSITION`
policy. The output contract is unchanged (`4.2.0`).

**V4 (TASK-007, REQ-007, prompt `5.8.0`):** Intensity is conditioning work/time demand only. The
request states the slider value (`requested_intensity`) and one versioned compact
`conditioning_directive` (`src/state/conditioning-intensity.ts`) in place of `effective_intensity`:
`v1 intensity <effective> <lower|ordinary|higher> demand`, or `v1 none` under an explicit Recovery
session or with no conditioning pool. Full generation and both `generate-section` swap modes
serialize it with the same function, so a conditioning slot meets the same line and no number is
restated. No lifting number reads intensity: weight filling and Review's load suggestion invert at
`LIFTING_TARGET_RIR` (3, the lighter end of LOAD GUIDANCE's RIR 2–3) unless the model stated an RIR,
and deload/re-entry caps apply independently. A `4.3.0` reader also receives the session's
`request_meaning` (`_shared/request-meaning.ts`), saved with it on Start; a V4 session whose saved
composition holds no conditioning had no applied conditioning effect and is not labelled with an
Intensity. The output contract is unchanged (`4.2.0`).

**V4 (TASK-013, REQ-013, prompt `5.9.0`):** the request's `PREPARED CONTEXT` comes from one bounded,
authenticated, user-scoped read of the stored prepared context (`_shared/prepared-context.ts`): the
summary's recent sessions and periods, then movement guidance rows for this request's candidates —
movement, equipment, section, rep band and the direction of the code-owned load decision, never a
load. The block is held to the declared `PREPARED_CONTEXT_BOUND` (600 bytes,
`v4-prepared-context-bound.1`); a failed, slow or unreadable read is the ordinary baseline. Request
keys and the output contract are unchanged (`4.2.0`).

**V4 (TASK-016, REQ-008 AC-V4-008-06):** `generate-section` also takes `mode: 'section'`
(`sectionRegenerationRequestSchema`): one section of the unsaved composition Review holds, by
position, with that composition as context. The function reads the athlete's constraints and the
program's candidates for that section itself, assembles the same system prompt and request (the
composition's own program, focus, time and Intensity, and `PREPARED CONTEXT`) with a section
directive appended last (`sectionDirective` in `_shared/swap.ts`), and holds the reply to one section
of the same type, no movement from elsewhere in the workout and no `primary` prescription, then to
GEN-02c's checks and to §7 on the **whole** session with the replacement spliced in. A refusal costs
the one corrected retry of §6, then the typed failure. Warm-up, Cooldown and the anchor's section are
refused before any model call (`src/state/section-regeneration.ts`). It writes nothing: the answer
is the revised composition (`sectionRegenerationSuccessSchema`), its `computed_duration_mins`
rechecked, and Review's Start persists it as before. The output contract is unchanged (`4.2.0`).

**V4 (pre-release prompt/check agreement, prompt `5.10.0`):** the request states the duration limit
beside the target (`effective_duration_target_mins: 45 (limit 54)`, `durationCeilingMins` in
`_shared/duration.ts`), and when the core group is offered beside an accessory or conditioning group
its heading names those groups (`CANDIDATES — core (also usable in accessory and conditioning)`). The
output contract text offers `modality` `reps|time` and asks for `distance_unit`, `overview` and every
`section_notes` as `null`; the parsed shape — keys, enums and the zod schema — is unchanged, so the
contract stays `4.2.0` and a legacy `distance` prescription still reads (`PROMPT_v4.md`).

**Compact answer (prompt `5.11.0`, 2026-12-18):** the output contract asks for compact JSON, no
longer lists `overview`, `section_notes` or `distance_unit`, and lets the model leave out
`timer_seconds`, `block_notes`, the four target fields, `tempo` and `load_value` when they have no
value. `parseCompletion` writes them back as `null` before the schema (`OMITTABLE_KEYS`,
`_shared/claude.ts`), so §5's shape is what every check, hydration and the saved session read, and the
contract stays `4.2.0`. Counts, rest and the two booleans are still required: leaving one out is
refused, because reading it as empty would change the workout.

---

## 5. What Claude returns

```jsonc
{
  "title": "string",
  "overview": null,                     // requested null since prompt 5.2.0 (§13); parsed as string | null
  "sections": [{
    "section_type": "conditioning",
    "section_title": "string",
    "section_notes": null,              // requested null since prompt 5.2.0 (§13); parsed as string | null

    "blocks": [{
      "structure_type": "amrap",        // standard|superset|circuit|emom|amrap|for_time
      "rounds": null,                   // fixed rounds; null when open-ended
      "timer_type": "countdown",        // none|count_up|countdown|interval|per_minute
      "timer_seconds": 720,             // required for emom|amrap|for_time
      "round_rest_seconds": null,
      "rep_scheme": "fixed",
      "block_notes": "string | null",
      "ladder_timing": null,            // 4.2.0: explicit ladder timing, see §5.1

      "exercises": [{
        "exercise_id": "kb-swing",      // MUST be from this section's candidates
        "equipment": "kettlebell",      // MUST be from that candidate's usable_equipment

        "session_function": "conditioning", // prep|primary|accessory|balance|core|conditioning|recovery
        "anchor_relationship": "complementary", // direct|complementary|neutral

        "modality": "reps",             // reps|time|distance  — NOT rounds; new work reps|time (V4 §6)
        "sets": null,                   // null inside open-ended blocks
        "target_kind": "fixed",         // fixed|range|sequence
        "target_value": 15,             // fixed
        "target_min": null,             // range
        "target_max": null,             // range
        "target_sequence": null,        // sequence: [15,12,9,6,3]
        "per_side": false,
        "distance_unit": null,          // required when modality = distance
        "rest_seconds": null,
        "tempo": null,

        "load_type": "absolute",        // percent_1rm|rir|bodyweight|prior_session|absolute|none
        "load_value": 24,
        "is_interval_exercise": false
      }]
    }]
  }],
  "estimated_duration_mins": 46         // DIAGNOSTIC ONLY — never validated against
}
```

Since prompt `5.11.0` the model may leave out `overview`, `section_notes`, `distance_unit`,
`timer_seconds`, `block_notes`, the four target fields, `tempo` and `load_value` when they are null;
`parseCompletion` restores them as `null` before parsing, so the parsed object is always this shape.

**Removed from v4.0:** `name` · `regression` · `effort_percent` (folded into `load_type`/`load_value`) · free-form `reps` string.

**Two structural changes.**

**Exercises nest under blocks.** Structure properties — type, rounds, timer, round rest — belong to the block, so members of a circuit cannot disagree about the clock. It also means a conditioning section can hold an EMOM *and* an AMRAP, which the old section-keyed model could not record.

**Targets are discriminated.** `"15-12-9-6-3"` arrives as `target_kind: "sequence"` with `target_sequence: [15,12,9,6,3]`. An `8–10` rep range arrives as `target_kind: "range"`. An integer array alone could not tell those apart. `per_side` handles unilateral work; `distance_unit` handles distance. **`rounds` is not a modality** — an exercise inside an AMRAP still prescribes reps or time per round; the block is what repeats.

**`estimated_duration_mins` survives as diagnostic.** Comparing Claude's estimate to the computed one is a free signal about whether the model understands the time cost of what it composed. It is never authoritative.

`session_function` and `anchor_relationship` split what v4.0 crammed into one relationship field: what job an exercise does, and how it relates to the day's focus. An exercise can be an accessory that is thematically neutral — one field could not say that.

### 5.1 Ladder timing (REQ-018 — boundary TASK-038, persistence TASK-039, contract 4.2.0 TASK-032)

The rep pattern (`rep_scheme` plus each member's `target_sequence`) says what each round asks for. An
optional block key, `ladder_timing`, says when each round happens. The two are separate so neither is
inferred from the other. Interval length and round count are fields; no round count or interval is a
constant anywhere in the boundary.

```jsonc
"ladder_timing": null                    // or absent: legacy, no explicit timing
"ladder_timing": { "mode": "scheduled_starts", "rounds": 4, "interval_seconds": 120, "cap_seconds": null }
"ladder_timing": { "mode": "for_time",         "rounds": 6, "interval_seconds": null, "cap_seconds": null }
"ladder_timing": { "mode": "capped_window",    "rounds": 4, "interval_seconds": null, "cap_seconds": 90 }
```

| Mode | Meaning | Fields | Block structures |
|---|---|---|---|
| `scheduled_starts` | Round *k* starts at (*k* − 1) × `interval_seconds`; rest is the rest of the interval | `interval_seconds` > 0, `cap_seconds` null | `emom`, `for_time` |
| `for_time` | Free-paced; rounds run back to back. Progress is observed, never derived from elapsed time | both null | `for_time` |
| `capped_window` | One `cap_seconds` window bounds the whole ladder/block, not each round; rounds are not on a schedule | `cap_seconds` > 0, `interval_seconds` null | `for_time`, `amrap` |

Consistency, enforced by `workoutBlockSchema` (shared by client and edge):

- `rounds` is an integer ≥ 2; the object is strict and only the mode's fields are non-null.
- `rep_scheme` is a ladder scheme (`ladder_up`, `ladder_down`, `pyramid`, `inverse`,
  `ladder_fixed_interval`); at least one member has a `target_sequence`, and every sequence has exactly
  `rounds` rungs. Fixed companion members keep their `fixed` target.
- Block `rounds` is null or equals `ladder_timing.rounds`.
- `scheduled_starts`: block `timer_seconds` (when present) equals `rounds × interval_seconds`, and
  `round_rest_seconds` is null.
- `capped_window`: `cap_seconds` equals block `timer_seconds`: both name the same whole-ladder window,
  not two nested clocks. The declared rung count describes the target sequence, not an AMRAP result
  or a requirement to finish that many rounds before the window ends.
- Check 6 is unchanged: `emom`/`amrap`/`for_time` still need `timer_seconds`. The block's clock and the
  global session clock are not altered by a timing. The ladder/block cap is separate from the global
  session timer; starting, ending or restoring the ladder does not redefine global timing.

**Compatibility matrix.**

| Reader | Payload | Result |
|---|---|---|
| New reader (client or edge schema) | Old payload, key absent | Accepted unchanged; no key is added |
| New reader | Payload with `ladder_timing: null` | Accepted; treated as no explicit timing |
| New reader | New payload, consistent timing | Accepted by the schema |
| New reader | Malformed or inconsistent timing | Rejected with a path-level issue (`generation.malformed_prescription` at the edge) |
| Old reader (strict 4.1.0 schema before TASK-038) | New payload | Rejected as an unknown key — why the contract version moved to `4.2.0` when generation began emitting it |
| Edge generation (contract `4.2.0`) | Generated output with consistent timing or explicit null | Accepted, persisted as stored (`persist_session`, TASK-039), stamped `4.2.0` |
| Edge generation (contract `4.2.0`) | Generated output with the key absent | Accepted as a legacy block; nothing is inferred |
| Snapshot readers (`SNAPSHOT_SCHEMAS`) | Session or favorite stamped `4.1.0` or `4.2.0` | Both read by the one additive schema; restart and favorites keep working |
| Saved/legacy sessions | No timing | Unchanged behaviour |

**Before contract 4.2.0** (TASK-038/039), an edge gate refused the key in generated output, including
an explicit null, because nothing could persist it. TASK-032 explicitly enabled the existing
`LADDER_TIMING_GENERATION_ACTIVE` constant only once the round trip was proven, retaining the
original refusal branch and error invariant, and moved prompt and contract together.

**Integration (TASK-032).** Prompt `5.3.0` asks for `ladder_timing` under its `LADDER TIMING` rules
and lists it in the output contract; neither names a standard round count or interval. Reading it:

- **Duration (§7)** reads the timing's own clock: `scheduled_starts` → `rounds × interval_seconds`,
  `capped_window` → `cap_seconds`, free-paced `for_time` → the block's `timer_seconds` cap. The schema
  makes these equal to `timer_seconds`, so duration and execution count the same numbers.
- **Execution state** (`src/state/ladder.ts`) precomputes every round: its rung target(s), the fixed
  companion work beside it, and — for `scheduled_starts` only — its start offset. The round a
  schedule is in is read from the block's own elapsed time; for free-paced `for_time` and
  `capped_window` there is no such reading, because progress is observed from the user and never
  inferred from elapsed time.
- **Dispatch** (`blockRendererFor`) sends a ladder with explicit timing to the ladder renderer under
  any timed structure; legacy blocks dispatch exactly as before. What that renderer shows per mode is
  TASK-033.
- The global session clock is not an input to any of these and is not changed by them.

---

## 6. Validation

### Hard — reject, retry once, then fail typed

| # | Check |
|---|---|
| 1 | Every `exercise_id` is in **that section's candidate set** — stricter than "in the library" |
| 2 | Every `equipment` is in that candidate's `usable_equipment` |
| 3 | Every `section_type` is enabled for the user |
| 4 | Target shape matches `target_kind` — exactly the right fields populated |
| 5 | `distance_unit` present when `modality = 'distance'` |
| 6 | Blocks of type `emom`/`amrap`/`for_time` carry `timer_seconds`; `circuit` carries `rounds` |
| 7 | `load_value` present unless `load_type` ∈ {bodyweight, prior_session, none} |
| 8 | **Computed duration within tolerance** (§7) |

Enabled sections are available candidate groups, not mandatory headings in every session. The
composer selects useful goal- and time-appropriate work from that pool; omitted optional groups
are not invalid references. Disabled sections, wrong-section IDs and unavailable equipment remain
hard failures. This records the owner's October 2, 2026 clarification and supersedes the later
recovery's complete-section interpretation without altering its historical approved graph.

Checks 4–7 mirror the schema's CHECK constraints, so a workout that validates is a workout that can be persisted. Failing at the boundary beats failing at the INSERT.

Generated execution invariants additionally refuse representations that persist but cannot execute
their prescription: timed protocols must enable their declared clock, and superset shared rest
must be on `round_rest_seconds`, with member `rest_seconds` zero or null. Positive member rest is
malformed because Workout intentionally reads the block's shared rest, even if Review displays the
member value. This is not a new database constraint or rest minimum: zero/null shared rest remains
allowed. Validation rejects rather than silently relocating fields; existing stored rows are unchanged.

**V4 (TASK-010, REQ-009, prompt `5.7.0`).** Generated new work is also refused, through the same
bounded correction, when it prescribes `distance` (new work is `reps` or `time`; there is no calorie
modality), when a conditioning-section block mixes modalities (one modality for every movement; the
block's clock or cap is separate), when a catalog carry is not timed, or when a plain EMOM holds a
ladder that its minute-by-minute alternation cannot reach — every movement belonging in each window
— instead of `ladder_timing` `scheduled_starts`. A single swap's replacement also takes the modality
its block's staying movements hold. The verdict refuses and never rewrites: metres are never
relabelled as seconds. Rules: `src/state/conditioning-modality.ts`. Storage, the output contract's
vocabulary and every reader still accept and display a legacy `distance` prescription.

**V4 (TASK-015, REQ-015).** A reply that carries a `load_range` is refused through the same bounded
correction, then the typed failure (check 7, `LOAD_RANGE_CHECK`): a conditioning range is the
reviewed range source's alone, never the composition's, and ranges ship switched off until the owner
sets `LOAD-RANGE-RULE` (`src/state/v4-load-range.ts`). Malformed bounds (non-finite, non-positive,
unordered, an unknown unit, an unstated per-hand meaning, a range beside a scalar load) are refused
earlier by `generationOutputSchema`, on the same path. Nothing is rewritten. Prompt and output
contract unchanged.

**V4 (prompt `5.10.0`).** Check 1's set for an accessory or conditioning section also holds the core
group's candidates when the request offers both groups — purposeful core is integrated into accessory
or conditioning work (REQ-008), and most core movements are offered only in the core group. Check 2
then reads that core candidate's usable equipment, and the conditioning rules still apply to the
block. A section regeneration or swap is offered its one group and gains nothing. Every refusal of
a parsed answer — GEN-02c's checks and the swap and section scope checks alike (`withOverrun`) —
also reports a check-8 overrun on a final line beside the other failures. A section regeneration
reports the whole session's when its reply holds one section, and a swap reports its reply's when
the reply holds one section and one block. The failure code, the one corrected retry and the typed
failure are unchanged. `src/data/v4-prompt-rule-coverage.test.ts` holds every rule that can refuse
an answer to the prompt text that states it.

### Soft — record, never reject

Relationship ratios against goal · warmup component coverage · variety (component overlap within a section) · pattern repetition against recent history.

The October 2 owner disposition retires fixed section-share bands. Section and relationship
mix remain recorded numerically, without judging useful short sessions against a fixed
exercise-count ratio. The existing no-band `within` status means no band was tested; it
does not establish coaching quality, adequate dose or live generation success.

These are stored on the session as a quality record. They are the observability layer that tells you whether the prompt is working, and they are **explicitly not gates** — a soft rule that rejects is a hard rule with a soft name.

---

## 7. Duration plausibility

Purpose: reject workouts that clearly cannot fit. Not predict completion time.

```
per block:
  standard   → Σ members: sets × WORK_PER_SET + (sets − 1) × rest_seconds
  superset   → rounds × Σ(member work) + (rounds − 1) × round_rest_seconds
  circuit    → rounds × Σ(member work) + (rounds − 1) × round_rest_seconds
  emom       → timer_seconds
  amrap      → timer_seconds
  for_time   → timer_seconds            (the full cap — the user may need all of it)

  ladder_timing on a timed block (§5.1):
    scheduled_starts → rounds × interval_seconds
    capped_window    → cap_seconds
    for_time         → timer_seconds    (free-paced; the block cap)

per section:
  Σ blocks + (exercise_count × TRANSITION)

per workout:
  Σ sections + (section_count × TRANSITION)

constants:  WORK_PER_SET ≈ 30–45s      TRANSITION ≈ small fixed allowance
tolerance:  ~15–20%
```

As built (`GEN-06`): 40 s per set, twice for a `per_side` prescription (V4 TASK-009), 30 s per
exercise and per section, and a 20% tolerance rounded to whole minutes. Since prompt `5.10.0` the
model is told these numbers and the request's limit.

Shared rest is counted once per round because it lives on the block. That is the normalization fix doing real work — under the old shape, rest duplicated across three circuit members could be summed three times.

Constants live in the `GEN-06` module. **No metadata table, no per-exercise override, no tempo parsing, no seconds-per-rep classification.**

**On failure:** report which *block* overran and by how much, so the retry prompt is specific rather than a blind re-roll.

**Why crude is enough.** Today `validateWorkout` compares `estimated_duration_mins` — a number Claude was told the answer to — against the request. The check cannot fail. Any independent computation is strictly better; the bar is zero.

---

## 8. Hydration

After validation, before persistence, code fills in every fact from the catalog: display name, `equipment_display_names` resolution, coaching cues, regression reference, muscle groups.

Two reasons, and the second is the one that matters. It saves output tokens — but more importantly, a model reproducing facts it cannot verify is how facts drift. Hydration makes drift structurally impossible rather than something validation has to catch.

---

## 9. Errors

Every failure returns `{ code, message, requestId }` per `CORE-01`. Generation-specific codes:

| Code | Meaning | Retryable |
|---|---|---|
| `generation.no_candidates` | A required section yielded nothing eligible | No — usually over-constrained equipment or exclusions |
| `generation.invalid_reference` | Returned an ID or equipment outside the candidate set | Once |
| `generation.malformed_prescription` | Failed checks 4–7 | Once |
| `generation.duration_implausible` | Outside tolerance | Once, with the overrunning section named |
| `generation.upstream` | Claude API failure | Once |
| `generation.exhausted` | Retry also failed | No |

**No silent fallback.** There is no mock workout in this codebase — that was D2, and `GEN-03` enforces its absence with a grep gate.

---

## 10. Versioning

Every session records `prompt_version` (exists) and `contract_version` (new). Contract version changes when the output shape changes; prompt version changes when composition rules change. Independent, because they change for different reasons.

This contract is `4.1.0`. Prompt version bumps to `5.0.0` — the library section is gone, the anchor section is rewritten, and the enforcement rules have moved out.

Prompt `5.2.0` (REQ-010, U31) removes generated introductions: `overview` and every
`section_notes` are requested as null. That is a composition-rule change, so the prompt version
moves; the contract stays `4.1.0` because the output shape does not — both keys remain required
on every object and are still parsed as `string | null`. See §13.

Contract `4.2.0` with prompt `5.3.0` (REQ-018, E03): generated blocks carry `ladder_timing` (§5.1).
The output shape gained a key, so the contract moves; the prompt gained a composition rule, so it
moves too. The change is additive — a `4.1.0` payload is a valid `4.2.0` payload — so both versions
stay registered in `SNAPSHOT_SCHEMAS` and earlier sessions and favorites stay restorable.

Prompt `5.11.0` (compact answer): the model may leave the null-able keys listed in §5 out, and the
server writes them back as `null` before parsing. The parsed and stored shape does not change, so the
contract stays `4.2.0`.

---

## 11. Requirement mapping

| Requirement | Section |
|---|---|
| `GEN-01` envelope | §9 errors, `requestId` echo |
| `GEN-02` generation | §3–§6, §8, §10 |
| `GEN-06` duration | §7 |
| `CORE-03` boundary schemas | §5 output shape |
| `DATA-05` constraints | §3 hard exclusions, soft list |
| `REV-02` swap | Same contract, single-slot scope |
| `SES-01` persistence | §8 output maps 1:1 to `workout_exercises` |

---

## 12. Open

1. **Candidate floor per section** — 8 is a guess. Tune against the real library once sections are queried.
2. **Soft-constraint ranking** — `avoid` and `prefer_not` reach Claude as a list; deterministic ranking is deferred, and the UI exposes `exclude` only until it exists.
3. ~~`work_targets` for `rounds` modality~~ — **resolved.** Rounds belong to the block; exercises prescribe reps, time, or distance per round.
4. **Retry budget** — one retry retained. Whether a duration failure should trim rather than regenerate is worth testing; trimming is cheaper and often correct.
5. **Quality record storage** — §6 soft checks need somewhere to live. A column on the session is probably enough; a table is probably premature.

---

## 13. Removed introductions and how to restore them (REQ-010, U31)

Generated workout overviews and section introductions are removed outright at prompt/output and
display. Nothing replaces them: no relocated narrative, no feature flag, no parallel path. The
fields, the columns and every historical value stay, so restoring introductions is a matter of
reversing the seams below rather than rebuilding a contract.

**Contract compatibility.** `overview` and `section_notes` remain required keys on every object
and remain `string | null` in `generationOutputSchema`, the session/section row schemas and the
saved-workout snapshot schema (`src/state/schemas.ts`). Since prompt `5.11.0` the model is no longer asked
for either; the server writes both as `null` before parsing (§5). A legacy string still parses; null is what
prompt `5.2.0` asks for. A response that writes an introduction anyway is otherwise valid: it is
**accepted without a model retry** and the prose is suppressed at hydration. No hard check (§6),
retry boundary (§9) or numerical deload/re-entry rule depends on either field.

**Removed prompt/specification clauses** (prompt `5.1.2` → `5.2.0`, `PROMPT_v4.md` §2 and
`supabase/functions/_shared/prompt.ts` together, compared byte for byte):

| Removed | Was |
|---|---|
| DURATION | "Explain omissions or adjustments plainly in overview or section_notes." |
| Deload directive | "…and state the RPE ceiling in section_notes." (system prompt) and `state the RPE 7 ceiling in section_notes` (DIRECTIVE RULES) |
| Re-entry directive | "…and the exercise's RPE ceiling stated in section_notes." (system prompt) and `state that exercise's RPE ceiling in section_notes` (DIRECTIVE RULES) |
| LOAD GUIDANCE | `section_notes` and `the overview` in the list of places a weight must not be narrated |
| OUTPUT CONTRACT | `"overview": "string \| null"` and `"section_notes": "string \| null"` — now `null — always null` |

Added: "Return overview and every section_notes as null; write no workout overview or section
introduction." The numerical directive rules — set multiplier and floor, unchanged rep targets,
conditioning intensity ceiling, one fewer set on re-entry, the anchor note's RPE cap — are
unchanged, as are the deload banner and session tag.

**Suppression and consumers.**

- `supabase/functions/_shared/hydrate.ts` — `SUPPRESSED_PROSE` is what `overview` and each
  section's `section_notes` hydrate to. Everything downstream reads the hydrated workout:
  `persist.ts` (`composedWorkout` → `persist_session`, so new rows store null), the
  `generate-workout` response, and the client's parsed acceptance in `src/data/generation.ts` /
  `src/state/generation.ts`. Restore by returning the model's values here.
- `supabase/functions/_shared/validate.ts` — the soft `narrated_load` observation no longer reads
  `overview`/`section_notes`, and `directive_compliance` no longer looks for a stated RPE cap in
  `section_notes` (its `capStated` metric is gone). Set-count compliance is unchanged. Restore both
  halves alongside the prompt clauses.
- Display surfaces (TASK-018): `ReviewBriefing.overview` and `ReviewSectionView.notes` are gone
  from `src/state/review.ts`, and `src/app/Review.tsx` no longer renders the paragraph at the top
  of `BriefingOverview` or the one at the top of `ReviewSectionCard`. Workout
  (`src/app/Workout.tsx`), History (`src/app/History.tsx`) and the saved-workout detail
  (`src/app/SessionDetail.tsx` via `src/state/session-detail.ts`) never read either field, and
  legacy strings on old sessions are ignored rather than discarded. Saved-workout snapshots copied
  by `src/state/favorites.ts` and sent by `src/data/favorites.ts` keep the historical prose
  verbatim. Restore by adding the two fields back to the briefing (`blankToNull` of
  `workout.overview` / `section.section_notes`) and rendering each as a `<p>` in those two places.
- Database: `workout_sessions.overview` and `workout_sections.section_notes` stay nullable `text`;
  `persist_session` still writes whatever the payload carries.

**Regression tests.** `src/test/generation-prompt.test.ts` (spec/source byte match, null request,
removed clauses), `src/test/generation-training-history.test.ts` (directive rules without
narrative), `src/test/generation-validation.test.ts` and `generation-hydration.test.ts` (prose
accepted, no retry, suppressed), `generation-persistence.test.ts` (null stored), and
`src/state/schemas.test.ts` (null and legacy strings both parse). Display: the
`REQ-010` cases in `src/state/review.test.ts`, `src/app/Review.test.tsx`,
`src/app/Workout.test.tsx`, `src/app/History.test.tsx` and `src/app/SessionDetail.test.tsx` (no
prose for legacy or null workouts; labels, cues, structured work and timers kept), and
`src/data/favorites.test.ts` (a legacy favorite copies and restores its prose and work intact).
Restoring introductions means
inverting the U31 assertions in those files, not deleting them.
