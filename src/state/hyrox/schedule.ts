import { hyroxCivilDateSchema, hyroxPreparedPlanSchema, type HyroxPreparedPlan as PreparedPlan } from '../schemas'

export type { PreparedPlan }
type Day = PreparedPlan['days'][number]
type Component = Day['components'][number]

// Supplied by the trusted catalog reader, never by the uploaded file.
export interface ScheduleCatalog {
  revision: string
  strength: readonly (Pick<Extract<Component, { sessionKind: 'strength' }>, 'focus' | 'variant'> & {
    id: string, minutes: number, maxSets: number
  })[]
  hybrid: readonly { id: string, maxRounds: number, lifting: boolean }[]
}

export function localToday(instant: Date, timeZone: string): string {
  if (!timeZone) throw Error('Missing track timezone')
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(instant)
  return hyroxCivilDateSchema.parse(['year', 'month', 'day'].map(k => parts.find(p => p.type === k)?.value).join('-'))
}

// ISO date-only strings use UTC midnight as a day index, independent of local clock changes.
function ordinal(date: string) {
  return Date.parse(hyroxCivilDateSchema.parse(date)) / 86400000
}

export function countdown(today: string, raceDate: string) {
  return ordinal(raceDate) - ordinal(today)
}

function validatePrescription(c: Component, away: boolean, catalog: ScheduleCatalog) {
  if (c.kind === 'run' || c.sessionKind === 'race') return
  if (c.sessionKind === 'strength') {
    const recipe = catalog.strength.find(r => r.id === c.strengthId)
    // Keep the authored ceiling across duration changes. The selected
    // recipe still limits the actual sets in assigned and performed work.
    const cap = c.doseOverrides?.mainSetsCap
    const validCap = cap === undefined || catalog.strength.some(r =>
      r.focus === c.focus && r.variant === c.variant && [30, 45, 60].includes(r.minutes) && r.maxSets >= cap)
    if (!recipe || recipe.focus !== c.focus || recipe.variant !== c.variant ||
        recipe.minutes !== c.chosenMinutes || !validCap) {
      throw Error('Unknown strength recipe or invalid dose')
    }
    if (away) throw Error('Away day cannot include lifting')
  } else if (c.sessionKind === 'hybrid') {
    const recipe = catalog.hybrid.find(r => r.id === c.hybridId)
    if (!recipe || c.roundsOrSegments > recipe.maxRounds) throw Error('Invalid practice prescription')
    if (away && recipe.lifting) throw Error('Away day cannot include lifting')
  } else if (away && c.lifting) throw Error('Away day cannot include lifting')
}

/** Parse for review only. Imported strings are plain text for text nodes. */
export function parsePreparedPlan(json: string, catalog: ScheduleCatalog): PreparedPlan {
  const plan = hyroxPreparedPlanSchema.parse(JSON.parse(json))
  if (plan.contentRevision !== catalog.revision) throw Error('Unknown content revision')
  const { preparedForStartDate: start, raceDate, days } = plan
  if (days.length !== countdown(start, raceDate) + 1) throw Error('Incomplete schedule')
  for (const date of plan.lateEntryDates ?? []) {
    if (date <= start || date > raceDate) throw Error('Invalid entry date')
  }
  const anchors = new Map<string, string>()
  for (const anchor of plan.anchors ?? []) {
    if (anchors.has(anchor.componentId)) throw Error('Repeated anchor')
    anchors.set(anchor.componentId, anchor.date)
  }
  const ids = new Set<string>()
  for (const [index, day] of days.entries()) {
    if (countdown(start, day.date) !== index) throw Error('Expected consecutive dates')
    if (day.shared && !day.components.length) throw Error('Empty shared occurrence')
    const slots = new Set<string>()
    for (const c of day.components) {
      if (ids.has(c.id) || slots.has(c.kind)) throw Error('Duplicate component or occupied slot')
      ids.add(c.id)
      slots.add(c.kind)
      const original = c.originalScheduledDate ?? day.date
      if (original < start || original > raceDate) throw Error('Original date outside schedule')
      if (day.shared) {
        if (anchors.get(c.id) !== day.date || original !== day.date) throw Error('Invalid shared anchor')
        anchors.delete(c.id)
      }
      const isRace = c.kind === 'workout' && c.sessionKind === 'race'
      if (isRace !== (day.date === raceDate) || (isRace && original !== raceDate)) {
        throw Error('Race must occupy the event day alone')
      }
      validatePrescription(c, !!day.away, catalog)
    }
  }
  if (anchors.size || !days.at(-1)?.components.length) throw Error('Missing anchor or race')
  return plan
}

// Offer only explicitly available rest days within this active week. Never move anything.
function splitOptions(day: Day, week: Day[]) {
  if (day.shared || day.components.length !== 2 ||
      !day.components.some(c => c.kind === 'workout' && c.sessionKind === 'strength')) return []
  const movableRun = day.components.some(c => c.kind === 'run' && !c.group)
  return week.filter(d => !d.components.length && (
    (movableRun && d.availableFor?.includes('run')) ||
    (!d.away && d.availableFor?.includes('workout'))
  )).map(d => d.date)
}

/** Project a validated plan for a proposed or saved civil activation date. */
export function projectSchedule(plan: PreparedPlan, activationDate: string) {
  if (activationDate !== plan.preparedForStartDate && !plan.lateEntryDates?.includes(activationDate)) {
    throw Error('Start date not authored')
  }
  const days = plan.days.slice(countdown(plan.preparedForStartDate, activationDate))
  const offset = (new Date(activationDate).getUTCDay() + 6) % 7
  return days.map((day, index) => {
    const weekIndex = Math.floor((offset + index) / 7)
    const monday = weekIndex * 7 - offset
    const week = days.slice(Math.max(0, monday), monday + 7)
    return { ...day, week: weekIndex + 1, splitOptions: splitOptions(day, week) }
  })
}
