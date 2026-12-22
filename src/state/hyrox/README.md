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
