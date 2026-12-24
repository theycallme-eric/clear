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
