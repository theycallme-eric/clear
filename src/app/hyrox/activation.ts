import { previewTrack } from '../../data/hyrox-track'
import { localToday } from '../../state/hyrox/schedule'
import { catalog } from './access'

export type Draft = ReturnType<typeof previewTrack>

const corrections: Record<string, string> = {
  'Unknown content revision': 'Choose a schedule for content revision ' + catalog.revision + '.',
  'Invalid entry date': 'Check that late starts fall after the prepared start and on or before race day.',
  'Start date not authored': 'Check your time zone or choose a schedule that allows today as a start date.',
  'Duplicate component or occupied slot': 'Use unique session IDs and at most one run and one workout per day.',
  'Original date outside schedule': 'Keep original dates within the schedule.',
  'Race must occupy the event day alone': 'Schedule only the race on race day.',
  'Invalid practice prescription': 'Check the practice or simulation ID and the number of rounds or segments.',
  'Unknown strength recipe or invalid dose': 'Check the strength ID, focus, variant, minutes and set cap.',
  'Away day cannot include lifting': 'Move lifting and mixed station workouts off away days.',
}

// Display only fixed labels and array positions. Schema messages and unknown
// keys can include arbitrary text from the selected file.
function schemaCorrection({ code, path }: { code: string, path: PropertyKey[] }): string {
  const [field, index, part, session] = path
  const day = field === 'days' && typeof index === 'number' ? 'Day ' + (index + 1) + ' · ' : ''
  if (code === 'unrecognized_keys') {
    if (day) return day + 'Remove unsupported fields from this day.'
    if (field === 'anchors') return 'Remove unsupported fields from anchors. Keep only componentId and date.'
    return 'Remove unsupported fields from the schedule. Keep only version, contentRevision, preparedForStartDate, raceDate, goal, days, lateEntryDates and anchors.'
  }
  switch (field) {
    case 'version': return 'Use version 1 of the prepared schedule format.'
    case 'contentRevision': return corrections['Unknown content revision']
    case 'goal': return 'Omit the goal or supply nonblank text of up to 20,000 characters.'
    case 'preparedForStartDate': return 'Give the prepared start date as a valid YYYY-MM-DD date.'
    case 'raceDate': return 'Give the race date as a valid YYYY-MM-DD date.'
    case 'lateEntryDates': return 'List late entry dates in an array of valid YYYY-MM-DD dates.'
    case 'anchors': return 'Use an array of anchors, each with a component ID and a YYYY-MM-DD date.'
    case 'days':
      if (!day) return 'Supply days as an array with at least one day, including the race.'
      if (part === 'date') return day + 'Supply a valid date in YYYY-MM-DD format.'
      if (part === 'shared' || part === 'away') return day + 'Use true or false for shared and away.'
      if (part === 'availableFor') return day + 'List availableFor as an array containing run or workout.'
      if (part === 'components') {
        if (typeof session === 'number') {
          return day + 'Session ' + (session + 1) + ' · Use a run or workout with an ID and the required prescription. Check positive doses and remove unsupported fields.'
        }
        return day + 'Supply components as an array with at most one run and one workout. Use an empty array for rest.'
      }
      return day + 'Use an object with a date and a components array.'
    default: return 'Choose a schedule saved as one JSON object with a version, content revision, start date, race date and days.'
  }
}

function correction(error: unknown): string {
  if (error instanceof SyntaxError) return 'Choose a valid JSON schedule.'
  if (error instanceof Error) {
    if ('issues' in error && Array.isArray(error.issues) && error.issues.length) {
      return schemaCorrection(error.issues[0])
    }
    if (Object.hasOwn(corrections, error.message)) return corrections[error.message]
    if (/Incomplete schedule|Expected consecutive dates/.test(error.message)) {
      return 'Include every day in order from the prepared start through the race, including rest days.'
    }
    if (/anchor|shared/.test(error.message)) return 'Match each shared session to one dated anchor and include the race.'
  }
  return 'Couldn’t review this file. Choose another prepared JSON schedule.'
}

export async function reviewFile(file: File, zone: string): Promise<Draft | string> {
  if (file.size > 3 * 1024 * 1024) return 'Choose a JSON file of 3 MB or less.'
  let text: string
  try {
    text = await file.text()
  } catch {
    return 'Couldn’t read that file. Choose it again.'
  }
  try {
    return previewTrack(text, catalog, zone)
  } catch (error) {
    return correction(error)
  }
}

export function isCurrent(draft: Draft) {
  return localToday(new Date(), draft.timeZone) === draft.activationDate
}
