import { createError, err, ErrorCode, ok, type Result } from '../state/errors'
import { parsePreparedPlan, type ScheduleCatalog } from '../state/hyrox/schedule'
import {
  hyroxActivityAckSchema, hyroxActivityMutationSchema, hyroxActivitySchema,
  type HyroxActivity, type HyroxActivityMutation,
} from '../state/schemas'
import type { SupabaseClient } from './supabase'

const invalid = () => err(createError(ErrorCode.VALIDATION_INVALID_FORMAT))

/**
 * Persist a stable mutation ID and the entire request through retries.
 * A replay acknowledges the original write. Reload current heads before
 * continuing, since a later correction may already have superseded it.
 */
export function hyroxActivities(client: SupabaseClient, catalog: ScheduleCatalog) {
  return {
    async save(input: HyroxActivityMutation): Promise<Result<{ mutationId: string, replayed: boolean }>> {
      const request = hyroxActivityMutationSchema.safeParse(input)
      if (!request.success) return invalid()
      if (request.data.action === 'edit') {
        try {
          parsePreparedPlan(JSON.stringify(request.data.plan), catalog)
        } catch {
          return invalid()
        }
      }
      const result = await client.rpc('mutate_hyrox_activity', { p_request: request.data })
      if (!result.ok) return result
      const ack = hyroxActivityAckSchema.safeParse(result.value)
      return ack.success && ack.data.mutationId === input.mutationId ? ok(ack.data) : invalid()
    },

    /** Include voids for corrections. Filter them out before counting credits. */
    async load(userId: string): Promise<Result<HyroxActivity[]>> {
      const activities: HyroxActivity[] = []
      const limit = 250
      for (;;) {
        const rows = await client.from('hyrox_activities').select({
          where: { user_id: userId }, order: [{ column: 'created_at' }, { column: 'id' }],
          limit, offset: activities.length,
        })
        if (!rows.ok) return rows
        for (const row of rows.value) {
          const activity = hyroxActivitySchema.safeParse(row)
          if (!activity.success || activity.data.user_id !== userId) return invalid()
          activities.push(activity.data)
        }
        if (rows.value.length < limit) return ok(activities)
      }
    },
  }
}
