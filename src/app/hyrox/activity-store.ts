import { createError, err, ErrorCode, ok, type Result } from '../../state/errors'
import type { QueryClient } from '../../state/query'
import type { HyroxActivity, HyroxActivityMutation } from '../../state/schemas'
import { loadActivities, withActivities } from './activity-access'

type Change = Exclude<HyroxActivityMutation, { action: 'edit' }>
type Correction = Extract<Change, { action: 'correct' }>
type Head = { row: HyroxActivity | undefined, conflict: boolean }

export function activityKey(owner: string) {
  return 'hyrox-activities:' + owner
}

export function correctionRequest(base: HyroxActivity, actual: Correction['actual']): Correction {
  if (base.voided || base.actual.modality !== actual.modality) throw Error('Activity unavailable.')
  return {
    action: 'correct', id: base.id, revision: base.revision, userId: base.user_id,
    mutationId: crypto.randomUUID(), actual,
  }
}

// Keep the exact request until readback succeeds. An acknowledgement may be
// a replay of a superseded write. Only the current owner can publish a head.
export async function saveActivity(client: QueryClient, owner: string, request: Change): Promise<Result<Head>> {
  const key = activityKey(owner)
  const result = await withActivities(owner, db => db.save(request))
  if (!result.ok && result.error.code !== ErrorCode.PERSISTENCE_CONFLICT) return result

  for (;;) {
    const before = client.getState(key)
    if (before.status !== 'ready') return err(createError(ErrorCode.PERSISTENCE_READ_FAILED))
    const heads = await loadActivities(owner)
    if (!heads.ok) return heads
    // Another slot refreshed while reading. Never overwrite it with an older
    // response or repopulate a cache cleared during sign-out.
    if (client.getState(key) !== before) continue
    const row = heads.value.find(item => item.id === request.id)
    if (result.ok && !row) return err(createError(ErrorCode.PERSISTENCE_READ_FAILED))
    if (result.ok && request.action === 'record' && row) {
      const { link } = request
      if (row.track_id !== (link?.trackId ?? null) || row.component_id !== (link?.componentId ?? null) ||
        row.planned?.source !== link?.source) return err(createError(ErrorCode.VALIDATION_INVALID_FORMAT))
    }
    client.setData(key, heads.value)
    if (!result.ok && request.action === 'record') return result
    const revision = request.action === 'record' ? 1 : request.revision + 1
    return ok({ row, conflict: !result.ok || row?.revision !== revision || row.voided !== (request.action === 'void') })
  }
}
