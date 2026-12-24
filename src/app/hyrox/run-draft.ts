import type { Draft } from './details'
import { elapsed } from './progress-observations'

function displayTime(value: string) {
  if (!value) return ''
  const seconds = Math.round(Number(value))
  return seconds >= 3600
    ? Math.floor(seconds / 3600) + ':' + elapsed(seconds % 3600).padStart(5, '0')
    : elapsed(seconds)
}

export function runDraft(draft: Draft) {
  return { ...draft, modality: 'run' as const, time: displayTime(draft.elapsed) }
}
export type RunDraft = ReturnType<typeof runDraft>

// Keep legacy fractional seconds on an unrelated correction.
export function runDetails(draft: RunDraft): Draft {
  if (draft.time === displayTime(draft.elapsed)) return draft
  const seconds = draft.time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
  return { ...draft, elapsed: draft.time ? String(seconds) : '' }
}
