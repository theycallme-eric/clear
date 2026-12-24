import type { Draft } from './details'
import { displayTime, editedSeconds } from './log-time'

export function runDraft(draft: Draft) {
  return { ...draft, modality: 'run' as const, time: displayTime(draft.elapsed) }
}
export type RunDraft = ReturnType<typeof runDraft>

export function runDetails(draft: RunDraft): Draft {
  return { ...draft, elapsed: editedSeconds(draft) }
}
