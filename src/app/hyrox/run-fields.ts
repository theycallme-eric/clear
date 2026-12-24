import type { HyroxActual } from '../../state/schemas'
import { derivedPace, draftOf, parseDetails } from './details'
import { editedSeconds, logIssue } from './log-time'

type Measurements = Pick<HyroxActual['observations'],
  'elapsedSeconds' | 'distance' | 'distanceUnit' | 'paceSeconds' | 'paceUnit' | 'cadenceSpm' | 'hr'>

export type RunFields =
  | { status: 'mismatch' }
  | { status: 'review', date?: string, observations: Measurements, calculatedPace?: string }

const activityLabel = /(?:activity|workout|sport|modality)(?: type)? *: */
const runName = /(?:(?:outdoor|indoor|trail|recovery|treadmill|track|road|easy|long|tempo|interval|virtual) )?run(?:ning)?\b/
const titlePrefix = new RegExp('^(?:' + activityLabel.source + ')?' + runName.source)
const runTitle = new RegExp(titlePrefix.source + '$')
const otherActivities = [
  /\b(?:mind (?:&|and) body|cool ?down|snowshoeing|water sports|mixed metabolic cardio training|aerobics|circuit training|boot ?camp)\b/,
  /\b(?:(?:ski|row|bike) ?erg(?:ometer)?|rower|sled (?:push|pull)|burpee(?: broad jump)?s?|farmer(?:['’]?s)? carr(?:y|ies)|sandbag lunges?|wall ?balls?|hyrox race)\b/,
  /\b(?:cross ?fit|spin|stair ?master|multisport|triathlon|water polo|lacrosse|racquetball|cricket|snow sports|skateboarding|track and field|fitness gaming)\b/,
  /\b(?:archery|fencing|handball|hunting|fishing|softball|dis[ck] sports|social dancing|curling|bowling|squats?|paddle sports|kickboarding|diving|snorkeling)\b/,
  /\b(?:walk(?:ing)?|hik(?:e|ing)|(?:bi)?cycl(?:e|ing)|bik(?:e|ing)|ride|spinning|wheelchair|handcycling)\b/,
  /\b(?:swim(?:ming)?|row(?:ing)?|paddling|paddleboarding|kayaking|surfing|sailing|water fitness)\b/,
  /\b(?:strength|weight ?lifting|(?:core|cross|weight|resistance|functional) training|hiit|high intensity interval training|mixed cardio)\b/,
  /\b(?:yoga|elliptical|pilates|stair(?:s| climber| stepper)|step training|dance|barre|flexibility)\b/,
  /\b(?:martial arts|(?:kick)?boxing|wrestling|tai chi|jump rope|rucking|climb(?:ing)?|gymnastics|skating|skiing|snowboarding)\b/,
  /\b(?:tennis|pickleball|badminton|squash|basketball|soccer|football|golf|baseball|volleyball|rugby|hockey)\b/,
]

function isMismatch(line: string, index: number, lines: string[]) {
  const title = line.split(headings, 1)[0].trim()
  if (title.search(activityLabel) === 0 && title.replace(activityLabel, '') && !titlePrefix.test(title)) return true
  // A multi-word workout name can wrap between words.
  const wrapped = title === line ? title + ' ' + (lines[index + 1] ?? '') : title
  return title === 'other' || otherActivities.some(activity => activity.test(wrapped))
}

const endOfSummary = /\b(?:(?:heart rate|hr)\s+(?:zones?|charts?|graphs?|recovery)|splits?|segments?|post\s*(?:workout|run|exercise)|recovery(?!\s+run\b)|zones?|routes?|maps?|laps?|charts?|graphs?)\b/

// Normalize word separators without stripping minus signs or altering ISO dates.
// Join wrapped headings and time suffixes, keeping independent value rows separate.
function normalizedText(text: string) {
  return text.toLowerCase()
    .replace(/\r\n?|\u2028|\u2029/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/(?<=[a-z])\s*[\p{Dash_Punctuation}\u2212\u00ad]\s*(?=[a-z])/gu, ' ')
    .replace(/ *\n+ */g, '\n')
    .trim()
    // Only a heading fragment on its own line can continue onto the next.
    // In particular, the AVG in "149 BPM AVG" is already part of a complete row.
    .replace(/^((?:elapsed )?workout)\n(?=(?:time|duration)\b)/gm, '$1 ')
    .replace(/^elapsed\n(?=(?:workout )?(?:time|duration)\b)/gm, 'elapsed ')
    .replace(/^((?:(?:avg\.?|average|peak|max(?:imum)?) )?heart)\nrate\b/gm, '$1 rate')
    .replace(/^(avg\.?|average)\n(?=(?:heart rate|hr|cadence|pace)\b)/gm, '$1 ')
    .replace(/^(peak|max(?:imum)?)\n(?=(?:(?:avg\.?|average) )?(?:heart rate|hr)\b)/gm, '$1 ')
    .replace(/^(?:elapsed(?: time)?|clock) *:?\n(?=workout (?:time|duration)\b)/gm, 'elapsed ')
    .replace(/^(\/|per)\n/gm, '$1 ')
    .replace(/^total\ndistance\b/gm, 'total distance')
    .replace(wrappedQualifier, '$1 ')
    .replace(/(\d:\d\d)\n(?=(?:[ap]\.?m\.?\b|\/|per\b))/g, '$1 ')
}

// Qualifiers on a line by themselves belong to the following label. Keep
// that row in place as a boundary so another field cannot borrow its value.
const qualifier = /(?:(?:daily|weekly|workout|activity|training|run|session|personal|race|fitness) )?(?:targets?|goals?|plans?|planned|prescribed|projected|predicted|estimated|suggested|expected|recommended|scheduled|remaining|desired|forecast|previous|proposed|ideal) *:?/
const wrappedQualifier = new RegExp('^(' + qualifier.source + ')\\n', 'gm')
const qualifiedAverage = new RegExp('^' + qualifier.source + ' (?:avg\\.?|average) (?:hr|heart rate) *:?$')

const months = 'january february march april may june july august september october november december'.split(' ')

// Match a whole performed-date cell. A complete bare date is an Apple
// summary header only in the presence of a run title or measurements.
const dateLabel = /^(?:(?:performed|workout|activity|run) date|date(?: performed)?|performed(?: on)?)\b *:? */
const weekday = /^(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?),? /
// Don't attach a standalone date to an unknown preceding metadata label.
function followsHeaderOrReading(previous: string) {
  return !previous || runTitle.test(previous) ||
    /^(?:fitness|workouts?|summary|workout (?:summary|details)|activity|(?:mon|tue|wed|thu|fri|sat|sun),)$/.test(previous) ||
    /^\d{1,2}:\d\d(?: ?[ap]m)?$/.test(previous) ||
    /\b\d{4}$/.test(previous) ||
    readingSuffix.test(previous)
}

function performedDate(lines: string[], hasMeasurements: boolean) {
  const candidates = new Set<string>()
  const summary = hasMeasurements || lines.some(line => runTitle.test(line))
  for (const [index, line] of lines.entries()) {
    const previous = lines[index - 1] ?? ''
    const labeled = dateLabel.test(line)
    const wrapped = dateLabel.test(previous) && !previous.replace(dateLabel, '')
    const title = titlePrefix.exec(line)
    if (!labeled && !wrapped && !title && (!summary || !followsHeaderOrReading(previous))) continue
    const content = title ? line.slice(title[0].length).replace(/^ *(?:[•|,] *)?/, '') : line
    const value = content.replace(dateLabel, '').replace(weekday, '')
    if (!value) continue
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      candidates.add(value)
      continue
    }
    const match = /^(?:([a-z]+) (\d{1,2})|(\d{1,2}) ([a-z]+))(?:,? (\d{4}))?$/.exec(value)
    if (!match) {
      if (labeled || wrapped) return
      continue
    }
    const [, usMonth, usDay, day, month, year] = match
    const name = usMonth ?? month
    const number = months.findIndex(m => m === name || m.slice(0, 3) === name)
    if (number < 0) continue
    if (!year) return
    candidates.add([year, String(number + 1).padStart(2, '0'), (usDay ?? day).padStart(2, '0')].join('-'))
  }
  if (candidates.size === 1) return [...candidates][0]
}

const labels = {
  time: /workout (?:time|duration)/,
  distance: /(?:total )?distance/,
  cadence: /(?:avg\.?|average) cadence/,
  pace: /(?:avg\.?|average) pace/,
  hr: /(?:avg\.?|average) (?:heart rate|hr)/,
  elapsed: /elapsed (?:workout )?(?:time|duration)/,
  peak: /(?:max(?:imum)?|peak) (?:heart rate|hr)/,
  calories: /(?:active|total) calories/,
}
type Label = keyof typeof labels
type Field = Exclude<Label, 'elapsed' | 'peak' | 'calories'>
const headings = new RegExp('\\b(?:' + Object.values(labels).map(r => r.source).join('|') + ')\\b *:? *', 'g')

// Require complete cells on both sides of a column break. A suffix like
// "AM" or "/km" cannot stand alone as the second measurement.
const duration = /(?:\d{1,2}:)?\d{1,3}:\d{2}/
const distanceUnit = /(mi|miles?|km|kilomet(?:er|re)s?)/
const unitContinuation = new RegExp('^(?:/ *|per *)?' + distanceUnit.source + '\\b')
const formats = {
  time: duration,
  elapsed: duration,
  peak: /\d+ *bpm/,
  calories: /\d+ *(?:kcal|cal)/,
  distance: new RegExp(/(\d+(?:[.,]\d+)?) */.source + distanceUnit.source),
  pace: new RegExp(/(\d+) *['’′:] *(\d{2}) *["”″]? *(?:\/|per) */.source + distanceUnit.source),
  cadence: /(\d+) *(?:spm|steps *(?:\/|per) *min(?:ute)?)/,
  hr: /(\d+) *bpm/,
}

const readingSuffix = new RegExp('(?:^| )(?:' + Object.values(formats).map(r => r.source).join('|') + ')(?: avg\\.?| average)?$')

function wholeCell(key: Label, value: string) {
  return new RegExp('^' + formats[key].source + '$').exec(value)
}

// Never search past another row for a plausible number. A pair of adjacent headings
// can share the next value row only when the column boundary is identifiable.
function* rows(lines: string[]): Generator<[Field, string]> {
  for (const [index, line] of lines.entries()) {
    const next = lines[index + 1] ?? ''
    const average = /^(\d+ *bpm) (?:avg\.?|average)$/.exec(line)
    const pendingPeak = /\b(?:peak|max(?:imum)?)(?: heart rate| hr)? *:?$/.test(lines[index - 1] ?? '')
    if (average && !pendingPeak && !qualifiedAverage.test(lines[index - 1] ?? '')) yield ['hr', average[1]]
    const matches = [...line.matchAll(headings)]
    if (!matches.length) continue
    const prefix = line.slice(0, matches[0].index).trim()
    if (prefix && !runTitle.test(prefix)) continue
    const cells = matches.map(([heading], i) => ({
      key: (Object.keys(labels) as Label[]).find(key => labels[key].exec(heading)?.index === 0)!,
      value: line.slice(matches[i].index + heading.length, matches[i + 1]?.index).trim(),
    }))
    const stacked = cells.every(cell => !cell.value)
    if (cells.length === 1 && stacked) cells[0].value = next
    if (cells.length === 2 && stacked) {
      const [first, second] = cells
      const pair = new RegExp('^(?<left>' + formats[first.key].source + ') (?<right>' + formats[second.key].source + ')$')
      const values = pair.exec(next)?.groups
      if (values) {
        first.value = values.left
        second.value = values.right
      }
    }
    const continuation = lines[index + (stacked ? 2 : 1)] ?? ''
    for (const cell of cells) {
      const key = cell.key
      const value = key === 'hr' ? cell.value.replace(/ (?:avg\.?|average)$/, '') : cell.value
      // A second unlabeled reading can be a chart axis or a conflicting unit.
      const conflict = wholeCell(key, continuation) ||
        (key === 'time' && /^\d{1,2}:\d\d *(?:[ap]\.?m\.?)?$/.test(continuation)) ||
        ((key === 'distance' || key === 'pace') && unitContinuation.test(continuation))
      // An unknown qualifier between inline cells may modify the next heading.
      const ambiguous = value && !wholeCell(key, value)
      if (key !== 'elapsed' && key !== 'peak' && key !== 'calories') yield [key, ambiguous || conflict ? '' : value]
      if (ambiguous) break
    }
  }
}

function unit(name: string) {
  return name.startsWith('mi') ? 'mi' : 'km'
}

function measurement(base: HyroxActual, key: Field, value: string): Measurements | undefined {
  const draft = draftOf(base)
  let time = ''
  switch (key) {
    case 'time':
      if (!value) return
      time = value
      draft.elapsed = editedSeconds({ time, elapsed: '' })
      break
    case 'distance': {
      const match = wholeCell('distance', value)
      if (!match) return
      draft.distance = match[1].replace(',', '.')
      draft.distanceUnit = unit(match[2])
      break
    }
    case 'pace': {
      const match = wholeCell('pace', value)
      if (!match) return
      draft.pace = match[1] + ':' + match[2]
      draft.paceUnit = unit(match[3])
      break
    }
    case 'cadence': {
      const match = wholeCell('cadence', value)
      if (!match) return
      draft.cadence = match[1]
      break
    }
    case 'hr': {
      const match = wholeCell('hr', value)
      if (!match) return
      draft.hr = match[1]
    }
  }
  if (logIssue({ ...draft, time }, base.date)) return
  // A bad cell must not invalidate independent suggestions.
  try {
    return parseDetails(base, draft).observations
  } catch {
    return
  }
}

/** Synchronous readRunScreenshot callback with the same track-local today as the manual dialog. */
export function extractRunFields(text: string, today: string): RunFields {
  const summary = normalizedText(text).split(endOfSummary, 1)[0]
  const lines = summary.trim().split('\n').filter(Boolean)
  if (lines.some(isMismatch)) return { status: 'mismatch' }

  // The editor needs a valid date to validate individual cells. Never suggest its fallback.
  const base: HyroxActual = { date: today, modality: 'run', title: 'Run', observations: {} }
  const cells = new Map<Field, Measurements | undefined>()
  for (const [key, value] of rows(lines)) {
    const candidate = measurement(base, key, value)
    if (!cells.has(key)) cells.set(key, candidate)
    else if (JSON.stringify(cells.get(key)) !== JSON.stringify(candidate)) cells.set(key, undefined)
  }
  const observations: Measurements = {}
  for (const cell of cells.values()) Object.assign(observations, cell)
  const result: RunFields = { status: 'review', observations }
  const date = performedDate(lines, Object.keys(observations).length > 0)
  if (date && !logIssue({ date, time: '', hr: '' }, today)) result.date = date
  if (!cells.has('pace')) {
    const calculated = derivedPace(draftOf({ ...base, observations }))
    if (calculated) result.calculatedPace = calculated
  }
  return result
}
