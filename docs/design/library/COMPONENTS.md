# App component index

Generated from `src/dev/gallery-registry.tsx` by `node scripts/gallery-index.mjs`.
Edit that register, then regenerate; do not edit this table. These are registered
examples, not complete screen/state coverage. API details live in the linked source.

| Component | Source | Purpose |
| --- | --- | --- |
| ActionGlow | [src/ui/action-glow.tsx](../../../src/ui/action-glow.tsx) | The Generate button’s glow on another actionable control. It goes out when the control is disabled or loading. |
| ActionGroup | [src/ui/composition.tsx](../../../src/ui/composition.tsx) | In-card actions sharing the card width: equal cells while the labels fit, a full-width row each when they do not (U07). |
| ActionRow | [src/ui/composition.tsx](../../../src/ui/composition.tsx) | The 0.9.7 action pattern: full-width stack on phones and an equal-width row on wider screens, with the primary action ordered consistently. |
| AppDialog | [src/ui/app-dialog.tsx](../../../src/ui/app-dialog.tsx) | The shipped Dialog with the motion it lacks: the frame traces on, the contents materialize, the backdrop hard-cuts, and dismissal decays. |
| AppearancePicker | [src/ui/appearance-picker.tsx](../../../src/ui/appearance-picker.tsx) | Skin selection, derived from the export’s own SKINS list and persisted by its own skin.js. Explicit skins only: there is no System option and the OS contrast setting never picks one. Mono is named enhanced contrast, never accessible. |
| AtmosphereLayer | [src/ui/atmosphere.tsx](../../../src/ui/atmosphere.tsx) | The export’s ground, minus its retired scanlines. One mount serves every screen and there are no modes; when motion is not allowed the blobs hold still. |
| BodyWeight | [src/ui/hyrox/BodyWeight.tsx](../../../src/ui/hyrox/BodyWeight.tsx) | Log or edit one weight per day in lb or kg and compare measurements in pounds across the selected dates. |
| Card | [src/ui/card.tsx](../../../src/ui/card.tsx) | The public 0.14.3 Card: one mandatory fixed-width bar, a corner picked from its height and the 70% card ground. The card imposes no heading level on its content. |
| CardActions | [src/ui/card.tsx](../../../src/ui/card.tsx) | The reusable action edge inside a card, keeping single- and multi-action placement consistent across flows. |
| CheckboxGroup | [src/ui/checkbox-group.tsx](../../../src/ui/checkbox-group.tsx) | A native fieldset and legend for related checkboxes without a second visual frame around controls. |
| CivilDateField | [src/ui/CivilDateField.tsx](../../../src/ui/CivilDateField.tsx) | Pick a date inline. Performed dates stop at plan-local today. Schedule and race dates follow their own bounds. |
| CollapsibleSection | [src/ui/collapsible-section.tsx](../../../src/ui/collapsible-section.tsx) | App-owned disclosure. Collapsed content keeps its place in document order, so find-in-page and a linear read still reach it. |
| ConditioningScoreLine | [src/ui/conditioning-score.tsx](../../../src/ui/conditioning-score.tsx) | Names the normalized score for timed conditioning and shows a comparison only when an identical repeat provides one. |
| ConfirmDialog | [src/ui/blocking-dialog.tsx](../../../src/ui/blocking-dialog.tsx) | A decision that blocks. Cancel comes first in DOM order, so the choice a stray Enter takes is the safe one. |
| CountdownBar | [src/ui/workout-chrome.tsx](../../../src/ui/workout-chrome.tsx) | Shared countdown presentation; real rest/preparation owners keep separate clocks. This example supplies controlled readings and working actions. |
| CountdownDisplay | [src/ui/timer-display.tsx](../../../src/ui/timer-display.tsx) | Round 7 countdown: the shared timer display with the low colour from 10 seconds and the urgent pulse and edge from 5. |
| CountdownUrgency | [src/ui/countdown-urgency.tsx](../../../src/ui/countdown-urgency.tsx) | Recovered October 26 warning: color at 10, soft edge vignette at 5, independent 1.5s smooth opacity pulse, static .5 under reduced motion; elapsed-only clocks remain neutral. |
| CrtField | [src/ui/crt-field/crt-field.tsx](../../../src/ui/crt-field/crt-field.tsx) | The live CRT Glass field: curved drifting scanlines, independently refreshed soft grain, perimeter softness and vignette over the real page. It is the only decorative scanline signal; its values live in src/ui/crt-field/config.ts. |
| DayEditDialog | [src/ui/hyrox/DayEditDialog.tsx](../../../src/ui/hyrox/DayEditDialog.tsx) | Stage day changes with Edit plan. |
| DayPicker | [src/ui/hyrox/DayPicker.tsx](../../../src/ui/hyrox/DayPicker.tsx) | Choose a day from the date button. |
| DeloadBanner | [src/ui/deload-banner.tsx](../../../src/ui/deload-banner.tsx) | States the one trigger that fired and offers both answers. Never a dialog and never urgent: the suggestion is ignorable by design, and severity is carried by the glyph and the sentence rather than by hue. |
| EquipmentSummary | [src/ui/equipment-summary.tsx](../../../src/ui/equipment-summary.tsx) | Read-only equipment group composed from existing tokens and a shared equipment glyph; no new per-equipment icon vocabulary. R3 visual first pass. |
| ErrorDialog | [src/ui/blocking-dialog.tsx](../../../src/ui/blocking-dialog.tsx) | The blocking third of the AppError contract: user-safe message, requestId for correlation, and exactly one retry. |
| ErrorView | [src/ui/view-state.tsx](../../../src/ui/view-state.tsx) | Whole-screen failure. Severity carries a glyph as well as colour, and the frame speaks urgency on both surface and border. |
| ExerciseLoads | [src/ui/hyrox/ExerciseLoads.tsx](../../../src/ui/hyrox/ExerciseLoads.tsx) | Inspect compatible exercise loads with original units and separate name-only history. |
| FavoriteList | [src/ui/favorite-list.tsx](../../../src/ui/favorite-list.tsx) | The favorites a user keeps, newest first, as a named list. |
| FavoriteListItem | [src/ui/favorite-list.tsx](../../../src/ui/favorite-list.tsx) | One favorite: title with its star, anchor · duration · intensity, and the progression it is kept for. A snapshot this build cannot restore omits Start and says why in words. |
| FavoriteProgressionCard | [src/ui/favorite-progression.tsx](../../../src/ui/favorite-progression.tsx) | The thread between the runs of one favorite: bests, the last run against the one before it, what was lifted last time, and the completions — every figure carrying the day it was measured on. |
| FeelingRow | [src/ui/feeling-row.tsx](../../../src/ui/feeling-row.tsx) | Asks the optional 1–5 feeling as one non-wrapping row of five even numbers; each option’s accessible name carries the scale word. |
| FlexiblePlan | [src/ui/hyrox/FlexiblePlan.tsx](../../../src/ui/hyrox/FlexiblePlan.tsx) | Day with assigned prescriptions and editing. |
| FolderTabCard | [src/ui/folder-tabs.tsx](../../../src/ui/folder-tabs.tsx) | Attached Plan, Workouts and Progress tabs, inset and full bleed, plus long labels. |
| FolderTabs | [src/ui/folder-tabs.tsx](../../../src/ui/folder-tabs.tsx) | Keyboard navigation and disabled destinations. |
| HistoryList | [src/ui/history-list.tsx](../../../src/ui/history-list.tsx) | The newest-first chronology as a named list, including derived rest runs between sessions. |
| Input | [src/styles/fields.css](../../../src/styles/fields.css) | The public Input with a unit end cap. The cap is sized by its unit text and never shrinks, so the control gives up room instead (B05-02.9). |
| LadderCompletion | [src/ui/ladder-rungs.tsx](../../../src/ui/ladder-rungs.tsx) | End-log ordered completion tiles. Round position and rep target are distinct; selected prefix uses frame weight and an explicit completion count. Uses public Chip frames and wraps responsively, preserving the legacy live/radio rail separately. |
| LadderPrescription | [src/ui/ladder-rungs.tsx](../../../src/ui/ladder-rungs.tsx) | Compact prescription and ordered live progress, including each movement target and fixed companions. Same owner is used in the workout comparison. |
| LadderRungs | [src/ui/ladder-rungs.tsx](../../../src/ui/ladder-rungs.tsx) | The block’s rep pattern, stated once. Read-only it is data — quiet, square, nothing to tap; once the cap is hit the same rungs become a radio group, named by their target rather than their index, with the choice ticked and said in words. |
| ListFrame | [src/ui/composition.tsx](../../../src/ui/composition.tsx) | One closed frame for a related list, with rows separated inside rather than nested in individual cards. |
| ListMessage | [src/ui/composition.tsx](../../../src/ui/composition.tsx) | A factual empty collection rendered in the same one-row frame the populated list occupies. |
| ListRow | [src/ui/composition.tsx](../../../src/ui/composition.tsx) | One row inside the system list frame, preserving the caller’s content semantics. |
| LoadingView | [src/ui/view-state.tsx](../../../src/ui/view-state.tsx) | The loading state of the four-state contract. A ScanLoader, never a spinner; past its threshold it says it is slow. |
| LoadSuggestionButton | [src/ui/load-suggestion.tsx](../../../src/ui/load-suggestion.tsx) | The quiet action under a movement whose target row holds a supported suggested load: it says whose number the row holds — Suggested, or Your weight once overridden — and opens the override. No number, count or date of its own. |
| LoadSuggestionDialog | [src/ui/load-suggestion.tsx](../../../src/ui/load-suggestion.tsx) | The athlete’s own weight for this session in place of the suggestion, in its unit and per-hand meaning. Optional: closing changes nothing. |
| LoadSuggestionsStatus | [src/ui/load-suggestion.tsx](../../../src/ui/load-suggestion.tsx) | The prepared-record read’s loading and error states, inline in the briefing so neither blocks nor discards it. |
| LoggedSetTable | [src/ui/session-detail.tsx](../../../src/ui/session-detail.tsx) | Reads weight, reps, and RPE as a named table while preserving the difference between zero and not logged. |
| LoggingOverlay | [src/ui/logging-overlay.tsx](../../../src/ui/logging-overlay.tsx) | Shared proposed focused log surface: public native Dialog focus, backdrop and close behavior, with dialog versus rising-sheet appearance. Existing log forms retain their fields, drafts, rest clocks and writers. |
| MetricFrame | [src/ui/composition.tsx](../../../src/ui/composition.tsx) | One compact labelled value in the system small closed frame. |
| MetricGrid | [src/ui/composition.tsx](../../../src/ui/composition.tsx) | The shared responsive grid for terse workout facts and completed-result readouts. |
| MonthCalendar | [src/ui/hyrox/MonthCalendar.tsx](../../../src/ui/hyrox/MonthCalendar.tsx) | Seven-column month with assigned dates or an empty plan, type and completion marks. |
| MoodReading | [src/ui/mood.tsx](../../../src/ui/mood.tsx) | Reports a stored mood with glyph, word, and numeric scale; an unanswered debrief stays explicitly unanswered. |
| MovementCountdown | [src/ui/movement-countdown.tsx](../../../src/ui/movement-countdown.tsx) | A timed prescription’s own countdown, on its movement’s card: Start, Pause and Reset over the session clock’s timer frame. The final five seconds take the low state and light the screen edge; running out records nothing. |
| MovementGroupHeader | [src/ui/movement-presentation.tsx](../../../src/ui/movement-presentation.tsx) | One static group-header owner used by actual Review and live BlockPanel: title left, compact structure badge right, no Review disclosure. |
| MovementIdentity | [src/ui/movement-presentation.tsx](../../../src/ui/movement-presentation.tsx) | One shared name, prescription, equipment and trailing-action hierarchy. Review, live blocks and saved rows use this implementation; counters/actions retain their own meaning. |
| MovementIdentityComparison | [src/dev/gallery-registry.tsx](../../../src/dev/gallery-registry.tsx) | Back squat before, during and after a workout, using the current Review row, live movement presentation and saved detail. Compare the movement name, prescription and supporting text; live counters and recorded results keep their own meaning. |
| MovementList | [src/ui/movement-presentation.tsx](../../../src/ui/movement-presentation.tsx) | Ordered peer rows with horizontal separators only between movements; no inner rail or final divider. |
| PhoneFooter | [src/ui/composition.tsx](../../../src/ui/composition.tsx) | The pinned primary-action area: transparent atmosphere underneath, one full-width rule above. |
| PhosphorEchoFrame | [src/ui/phosphor-echo.tsx](../../../src/ui/phosphor-echo.tsx) | Phosphor Echo: one shared rear image behind a real heading, framed back action, outer Card or CTA. The blurred silhouette shifts left and down in the target’s own role colour and shows only outside its footprint; Visual effects off removes it. |
| PlanCalendar | [src/ui/hyrox/PlanCalendar.tsx](../../../src/ui/hyrox/PlanCalendar.tsx) | Open Day from the summary, month or week. Switch views with the centered date action. |
| PreparationGuide | [src/ui/preparation-guide.tsx](../../../src/ui/preparation-guide.tsx) | Proposed actual guide component; synthetic movement names and independent optional clock. Data contract remains a design proposal. |
| PreparationSummary | [src/ui/hyrox/PreparationSummary.tsx](../../../src/ui/hyrox/PreparationSummary.tsx) | Race countdown with required session credit and an optional-only schedule. |
| QuantitySelector | [src/ui/quantity-selector.tsx](../../../src/ui/quantity-selector.tsx) | Proposed single framed quantity input. Blank differs from an explicit zero; shared by timed-work results. Roomier proportions and framed actions are selected; compact remains a retained specimen. |
| RangeField | [src/ui/hyrox/TrendControls.tsx](../../../src/ui/hyrox/TrendControls.tsx) | Choose a rolling range or apply inclusive civil dates. |
| ReviewExerciseRow | [src/ui/review-exercise-row.tsx](../../../src/ui/review-exercise-row.tsx) | The actual Review movement row, extracted unchanged from the screen. Safe in-memory swap controller opens the real empty-state dialog; no account or catalog requests. |
| RunPrescription | [src/ui/hyrox/RunPrescription.tsx](../../../src/ui/hyrox/RunPrescription.tsx) | Authored distance and zone. |
| RunTrends | [src/ui/hyrox/RunTrends.tsx](../../../src/ui/hyrox/RunTrends.tsx) | Compare run measurements by purpose across performed dates. |
| SectionHeader | [src/ui/workout-chrome.tsx](../../../src/ui/workout-chrome.tsx) | Accepted compact section jump/navigation, opt-in only; actual route adoption remains pending. |
| SegmentedChoice | [src/ui/SegmentedChoice.tsx](../../../src/ui/SegmentedChoice.tsx) | Two or three short choices in one frame. Selection moves the fill and reveals a check, immediately with reduced motion. |
| Select | [src/ui/select.tsx](../../../src/ui/select.tsx) | The native control styled to CLEAR and wired through FormField for label, helper and error. The opened dropdown stays the platform’s. |
| SessionProvenance | [src/ui/session-detail.tsx](../../../src/ui/session-detail.tsx) | Names which reconstruction is being read and the moment it resolves, including an explicit unresolved state. |
| SessionRow | [src/ui/hyrox/PlanCalendar.tsx](../../../src/ui/hyrox/PlanCalendar.tsx) | Open a day from the weekly schedule. |
| SessionSectionCard | [src/ui/session-detail.tsx](../../../src/ui/session-detail.tsx) | Frames one historical workout section with its blocks, outcomes, prescriptions, lineage, and logged sets. |
| SetEffortChoice | [src/ui/set-effort.tsx](../../../src/ui/set-effort.tsx) | Asks one set’s optional effort as Frown / Meh / Smile — too hard, about right, too easy — with the words in each option’s accessible name only. |
| SetEffortReading | [src/ui/set-effort.tsx](../../../src/ui/set-effort.tsx) | Reads a saved set’s effort back beside its result as the face, named for a screen reader. |
| StrengthTrends | [src/ui/hyrox/StrengthTrends.tsx](../../../src/ui/hyrox/StrengthTrends.tsx) | Compare strength session time and average heart rate alongside whole-workout effort. |
| StructureResultBadge | [src/ui/session-detail.tsx](../../../src/ui/session-detail.tsx) | Pairs the workout structure with its logged outcome and perceived effort without treating absent scores as zero. |
| SummaryFact | [src/ui/composition.tsx](../../../src/ui/composition.tsx) | One reading in SummaryFacts: optional system glyph, a term (visible or for readers only) and its value. |
| SummaryFacts | [src/ui/composition.tsx](../../../src/ui/composition.tsx) | Compact workout facts: each glyph-led reading stays whole and wraps into additional visible rows. No carousel or hidden facts. |
| TabBand | [src/ui/composition.tsx](../../../src/ui/composition.tsx) | The full-width ruled band used to make a tab rail read as one screen-level region. |
| TimedResultLog | [src/ui/timed-result-log.tsx](../../../src/ui/timed-result-log.tsx) | Proposed shared end log: format-specific result plus optional categorical effort, actual weights and notes. This safe specimen saves in memory; runtime adoption/persistence follows reviewed requirements. |
| TimedWorkoutFlow | [src/ui/timed-workout-flow.tsx](../../../src/ui/timed-workout-flow.tsx) | Isolated timed-work proposal consuming shared clock arithmetic and existing format contracts. App BlockSlot uses the same owner when the comparison presentation is enabled; prior renderer behavior remains separately reviewable. |
| ToastHost | [src/ui/toast-host.tsx](../../../src/ui/toast-host.tsx) | The one toast surface, mounted at the app root. These triggers use the real queue, so each toast arrives where a screen’s would, one at a time. |
| TrainingProgress | [src/ui/hyrox/TrainingProgress.tsx](../../../src/ui/hyrox/TrainingProgress.tsx) | Comparable observations by performed date. |
| TrainingProgressReport | [src/ui/training-progress-report.tsx](../../../src/ui/training-progress-report.tsx) | Proposed report using synthetic presentation inputs. No adaptation calculation or account data is claimed. |
| TrendPlot | [src/ui/hyrox/TrendPlot.tsx](../../../src/ui/hyrox/TrendPlot.tsx) | Inspect dated measurements by touch or keyboard. |
| ViewStateSwitch | [src/ui/view-state.tsx](../../../src/ui/view-state.tsx) | The one mapping from a ViewState onto a screen. The union is closed and the switch exhaustive, so no view using it can render nothing. |
| WeeklyPlan | [src/ui/hyrox/WeeklyPlan.tsx](../../../src/ui/hyrox/WeeklyPlan.tsx) | Required sessions by scheduled week, split by run and workout. |
| WeekStrip | [src/ui/week-strip.tsx](../../../src/ui/week-strip.tsx) | Seven data-backed days with written accessible states; today is marked by structure rather than colour alone. |
| WorkoutEntryComparison | [src/dev/gallery-registry.tsx](../../../src/dev/gallery-registry.tsx) | The same workout as two current summaries. History shows the dated result; Favorites offers restart and removal. Compare how the title, metadata and spacing relate while their actions stay specific to each screen. |
| WorkoutLibrary | [src/ui/hyrox/WorkoutLibrary.tsx](../../../src/ui/hyrox/WorkoutLibrary.tsx) | Choose a focus, variation and duration. |
| WorkoutListItem | [src/ui/history-list.tsx](../../../src/ui/history-list.tsx) | One chronological row. Workout status is written and carries a glyph; rest uses a quieter frame and the word Rest, so colour is never the only cue. |
| WorkoutMenu | [src/ui/workout-chrome.tsx](../../../src/ui/workout-chrome.tsx) | The active workout’s framed header menu: an icon-only framed trigger named “Actions” for assistive technology, disclosing one framed panel that holds Abandon. Abandon closes the panel and asks the shared abandon confirm. |
| WrittenWorkout | [src/ui/hyrox/WrittenWorkout.tsx](../../../src/ui/hyrox/WrittenWorkout.tsx) | Strength movements and doses. |
