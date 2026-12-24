import { createError, err, ErrorCode, ok, type Result } from '../state/errors'
import {
  weightMutationSchema, weightRangeSchema, weightReadingSchema,
  type WeightMutation, type WeightRange, type WeightReading,
} from '../state/schemas'
import type { SupabaseClient } from './supabase'

const invalid = () => err(createError(ErrorCode.VALIDATION_INVALID_FORMAT))

export function weightStore(client: SupabaseClient) {
  return {
    async load(userId: string, range: WeightRange = {}): Promise<Result<WeightReading[]>> {
      const request = weightRangeSchema.safeParse({ ...range, userId })
      if (!request.success) return invalid()
      const { from, to } = request.data
      const readings: WeightReading[] = []
      let after: string | undefined
      for (;;) {
        const result = await client.rpc('read_body_weights', { p_request: { ...request.data, after } })
        if (!result.ok) return result
        if (!Array.isArray(result.value)) return invalid()
        for (const raw of result.value) {
          const row = weightReadingSchema.safeParse(raw)
          if (!row.success || row.data.user_id !== userId) return invalid()
          const date = row.data.measured_on
          if ((after && date <= after) || (from && date < from) || (to && date > to)) return invalid()
          readings.push(row.data)
          after = date
        }
        if (!result.value.length || after === to) return ok(readings)
      }
    },

    async save(input: WeightMutation): Promise<Result<WeightReading>> {
      const request = weightMutationSchema.safeParse(input)
      if (!request.success) return invalid()
      const result = await client.rpc('save_body_weight', { p_request: request.data })
      if (!result.ok) return result
      const row = weightReadingSchema.safeParse(result.value)
      const sent = request.data
      if (!row.success || row.data.user_id !== sent.userId || row.data.measured_on !== sent.date ||
          row.data.amount !== sent.amount || row.data.unit !== sent.unit ||
          (sent.action === 'correct' && row.data.revision !== sent.revision + 1)) return invalid()
      return ok(row.data)
    },
  }
}
