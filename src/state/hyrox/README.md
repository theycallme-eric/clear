# Prepared schedule v1

[synthetic-plan.json](synthetic-plan.json) is parser test data only. Its invented recipes and revision
are defined in [schedule.test.ts](schedule.test.ts). Never offer it as a training plan.

Call `parsePreparedPlan(json, catalog)` with the trusted catalog for the exact content revision.
The strict [file schema](../schemas.ts) rejects unknown fields and throws on invalid input. Catch errors
at the review boundary. Render strings as text nodes. A successful parse permits preview only.
Use `localToday(instant, trackTimeZone)` and `projectSchedule(plan, activationDate)` at review
and recheck at confirmation. Persist the actual activation date separately. Reuse that date when
reopening. A negative `countdown(today, raceDate)` means the event has passed.

## Migrating the gallery shape

- Supply version 1, contentRevision, preparedForStartDate, raceDate and optional nonblank goal.
  Provide every civil date in ascending order. Rest uses an empty components array. End with one
  required workout of sessionKind race. Remove any fallback race duration or strength fields.
  List permitted later start dates individually in lateEntryDates. No dates are inferred.
- Use a unique component id per occurrence. Preserve originalScheduledDate on one-off ordinary
  changes. Expand shared series into dated shared days and list each componentId and date in
  anchors. Any change to a shared date requires explicit reauthoring.
- Give runs a purpose and positive targetMinutes or targetKm. A group run occupies that slot.
  Keep embeddedRunning on the hybrid workout. Supply hybridId and positive roundsOrSegments.
  Use strengthId, matching focus, variant and chosenMinutes for strength. Resolve suggestions
  before import. Keep doseOverrides on strength. No default recipe or revision fallback.
- Mark away dates explicitly. Declare lifting on external classes. Schedule an external workout
  only when it fills the workout slot. Independent class actuals live outside the file and earn
  no scheduled credit. Use availableFor on rest days to offer run or workout alternatives.
  Split options are advisory within the active week. They never rewrite the plan.

The test table gives rejection examples, including an unsupported version, omitted rest date,
invalid original date, mismatched recipe and excessive dose.

## Export for authenticated Setup

Export one UTF-8 JSON object of at most 3 MiB. Use `version: 1` and
`contentRevision: "draft-2026-12-21-bench"`. See the strict
[prepared file schema](../schemas.ts) and the [mobile test](../../../e2e/hyrox-activation.spec.ts)
for a synthetic mixed schedule using that revision. The app sends only the validated
plan and confirmed track fields on activation. Keep time zone, activation date,
owner, previous activities, raw files and file metadata out of the export.

Use ISO civil dates (`YYYY-MM-DD`) from `preparedForStartDate` through `raceDate`
inclusive. Each day needs a date and components. An empty array marks rest. At most
one run and one workout can share a date. Supply `lateEntryDates` for all permitted
later starts. Setup uses today in the confirmed IANA zone and projects only those
days on or after the actual start. A shared day has `shared: true` and a matching
`{ componentId, date }` entry in `anchors` for each component. Earlier authored
days stay in the plan for validation only. Each occurrence ID is unique in its plan.

For `kind: "workout"`, `sessionKind: "hybrid"`, use a unique occurrence `id`,
one [trusted hybridId](practice.ts), a positive integer `roundsOrSegments` and an
explicit boolean `embeddedRunning`. The bounds are import limits. Always author
the actual dose. All three may involve lifting and are excluded from away days.

| hybridId | Allowed roundsOrSegments |
| --- | --- |
| practice | 1–4 rounds |
| practice-extended | 1–8 rounds |
| simulation | 1–8 segments |

Keep optional instructions as an array of text and any modifier as authored text.
Omit duration fields on hybrids. An embedded run stays part of that workout.
A separate `kind: "run"` needs a purpose and positive targetMinutes or targetKm.
A class occupying a workout slot uses `sessionKind: "external"`, a title, a
boolean lifting flag and optionally positive chosenMinutes. Use `sessionKind: "race"`
alone on the final day, with no duration, strength or hybrid fields. For strength
use an exact [current recipe](recipes.ts) and matching focus, variant and minutes.

## Lifecycle and coverage

Setup omits empty `availableFor` arrays on imported rest days. In the persisted
plan, a day with both `components: []` and `availableFor: []` is unplanned.
A later race date needs these consecutive empty dates to satisfy v1 coverage.
Keep them out of the calendar's known dates and split suggestions. Never derive
work, rest or a taper from the extension. Changing an anchor marks or unmarks
the whole dated session day. It does not move a session or create a series.
