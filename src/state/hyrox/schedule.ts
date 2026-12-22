import { z } from 'zod'

const civil = z.iso.date().refine(date => !date.startsWith('0000'))
const text = z.string().max(20000).refine(value => value.trim().length > 0)
const id = text.refine(value => value.trim() === value)
const duration = z.union([z.literal(30), z.literal(45), z.literal(60)])
const common = {
  id, originalScheduledDate: civil.optional(), title: text.optional(),
  instructions: z.array(text).optional(), optional: z.boolean().optional(),
}
const run = z.strictObject({
  ...common, kind: z.literal('run'), purpose: text, group: z.boolean().optional(),
  targetKm: z.number().positive().optional(), targetMinutes: z.number().positive().optional(),
  effort: text.optional(), shorten: text.optional(), note: text.optional(),
  includesWarmupCooldown: z.boolean().optional(),
  display: z.strictObject({
    zone: text, intervals: text, recovery: text, warmup: text, cooldown: text, pace: text,
  }).partial().optional(),
}).refine(c => c.targetKm !== undefined || c.targetMinutes !== undefined, 'Missing run target')
const workout = { ...common, kind: z.literal('workout') }
const strength = z.strictObject({
  ...workout, sessionKind: z.literal('strength'), strengthId: id,
  focus: z.enum(['upper', 'lower', 'full_body']), variant: z.enum(['A', 'B', 'C']),
  chosenMinutes: duration, suggestedMinutes: duration.optional(),
  doseOverrides: z.strictObject({
    mainSetsCap: z.int().positive().optional(), omitOptionalPractice: z.boolean().optional(),
  }).optional(),
})
const hybrid = z.strictObject({
  ...workout, sessionKind: z.literal('hybrid'), hybridId: id,
  roundsOrSegments: z.int().positive(), modifier: text.optional(), embeddedRunning: z.boolean(),
})
const external = z.strictObject({
  ...workout, sessionKind: z.literal('external'), title: text, lifting: z.boolean(),
  chosenMinutes: z.number().positive().optional(),
})
const race = z.strictObject({
  ...workout, sessionKind: z.literal('race'), optional: z.literal(false).optional(),
})
const file = z.strictObject({
  version: z.literal(1), contentRevision: id, preparedForStartDate: civil, raceDate: civil,
  goal: text.optional(), lateEntryDates: z.array(civil).optional(),
  anchors: z.array(z.strictObject({ componentId: id, date: civil })).optional(),
  days: z.array(z.strictObject({
    date: civil, away: z.boolean().optional(), shared: z.boolean().optional(),
    availableFor: z.array(z.enum(['run', 'workout'])).optional(),
    components: z.array(z.union([run, strength, hybrid, external, race])).max(2),
  })).nonempty(),
})

export type PreparedPlan = z.infer<typeof file>
type Day = PreparedPlan['days'][number]
type Component = Day['components'][number]

// Supplied by the trusted catalog reader, never by the uploaded file.
export interface ScheduleCatalog {
  revision: string
  strength: readonly (Pick<z.infer<typeof strength>, 'focus' | 'variant'> & {
    id: string, minutes: number, maxSets: number
  })[]
  hybrid: readonly { id: string, maxRounds: number, lifting: boolean }[]
}

export function localToday(instant: Date, timeZone: string): string {
  if (!timeZone) throw Error('Missing track timezone')
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(instant)
  return civil.parse(['year', 'month', 'day'].map(k => parts.find(p => p.type === k)?.value).join('-'))
}

// ISO date-only strings use UTC midnight as a day index, independent of local clock changes.
function ordinal(date: string) {
  return Date.parse(civil.parse(date)) / 86400000
}

export function countdown(today: string, raceDate: string) {
  return ordinal(raceDate) - ordinal(today)
}

function validatePrescription(c: Component, away: boolean, catalog: ScheduleCatalog) {
  if (c.kind === 'run' || c.sessionKind === 'race') return
  if (c.sessionKind === 'strength') {
    const recipe = catalog.strength.find(r => r.id === c.strengthId)
    if (!recipe || recipe.focus !== c.focus || recipe.variant !== c.variant ||
        recipe.minutes !== c.chosenMinutes || (c.doseOverrides?.mainSetsCap ?? 0) > recipe.maxSets) {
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
  const plan = file.parse(JSON.parse(json))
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
