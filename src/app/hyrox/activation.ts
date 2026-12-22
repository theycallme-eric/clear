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

function correction(error: unknown): string {
  if (error instanceof SyntaxError) return 'Choose a valid JSON schedule.'
  if (error instanceof Error) {
    if (Object.hasOwn(corrections, error.message)) return corrections[error.message]
    if (/Incomplete schedule|Expected consecutive dates/.test(error.message)) {
      return 'Include every day in order from the prepared start through the race, including rest days.'
    }
    if (/anchor|shared/.test(error.message)) return 'Match each shared session to one dated anchor and include the race.'
  }
  // Never echo a JSON parser error or schema details containing imported strings.
  return 'Use a version 1 schedule. Check YYYY-MM-DD dates, required fields, positive doses and session types.'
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
