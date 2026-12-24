import { hyroxCivilDateSchema } from '../../state/schemas'
import { elapsed } from './progress-observations'

export function displayTime(value: string) {
  if (!value) return ''
  const seconds = Math.round(Number(value))
  return seconds >= 3600
    ? Math.floor(seconds / 3600) + ':' + elapsed(seconds % 3600).padStart(5, '0')
    : elapsed(seconds)
}

// Keep legacy fractional seconds on an unrelated correction.
export function editedSeconds({ time, elapsed }: { time: string, elapsed: string }) {
  if (time === displayTime(elapsed)) return elapsed
  const seconds = time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
  return time ? String(seconds) : ''
}

export function logIssue({ date, time, hr }: { date: string, time: string, hr: string }, today: string) {
  if (!hyroxCivilDateSchema.safeParse(date).success || date > today) return 'Choose a date through today.'
  if (time) {
    const match = time.trim().match(/^(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)$/)
    if (!match || (match[1] && +match[2] > 59) || !/[1-9]/.test(time)) return 'Enter mm:ss or h:mm:ss.'
  }
  if (hr && (!/^\d+$/.test(hr.trim()) || +hr < 1 || +hr > 250)) return 'Enter a whole number from 1 to 250 bpm.'
}
