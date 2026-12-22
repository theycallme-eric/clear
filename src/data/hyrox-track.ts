import { createError, err, ErrorCode, ok, type Result } from '../state/errors'
import { hyroxTrackSchema, type HyroxTrack } from '../state/schemas'
import { localToday, parsePreparedPlan, projectSchedule, type PreparedPlan, type ScheduleCatalog } from '../state/hyrox/schedule'
import type { Tables } from './database.types'
import type { SupabaseClient } from './supabase'

export function previewTrack(json: string, catalog: ScheduleCatalog, timeZone: string, instant = new Date()) {
  const plan = parsePreparedPlan(json, catalog)
  const activationDate = localToday(instant, timeZone)
  return { plan, timeZone, activationDate, days: projectSchedule(plan, activationDate) }
}

export function trackStatus(track: { plan: { raceDate: string }, time_zone: string, paused: boolean }, instant = new Date()) {
  if (localToday(instant, track.time_zone) > track.plan.raceDate) return 'ended'
  return track.paused ? 'paused' : 'active'
}

const invalid = () => err(createError(ErrorCode.VALIDATION_INVALID_FORMAT))
const conflict = () => err(createError(ErrorCode.PERSISTENCE_CONFLICT))

/** Bind to the current session and trusted revision. Never upsert an import. */
export function hyroxTracks(client: SupabaseClient, catalog: ScheduleCatalog) {
  const table = client.from('hyrox_tracks')

  function validate(plan: PreparedPlan, activationDate: string) {
    const parsed = parsePreparedPlan(JSON.stringify(plan), catalog)
    projectSchedule(parsed, activationDate)
    return parsed
  }

  function decode(result: Result<Tables<'hyrox_tracks'>[]>): Result<HyroxTrack> {
    if (!result.ok) return result
    if (result.value.length !== 1) return conflict()
    try {
      const track = hyroxTrackSchema.parse(result.value[0])
      trackStatus(track)
      validate(track.plan, track.activation_date)
      return ok(track)
    } catch {
      return invalid()
    }
  }

  return {
    async load(): Promise<Result<HyroxTrack | null>> {
      const rows = await table.select()
      return rows.ok && !rows.value.length ? ok(null) : decode(rows)
    },

    async activate(preview: ReturnType<typeof previewTrack>, instant = new Date()): Promise<Result<HyroxTrack>> {
      const { timeZone, activationDate } = preview
      let plan: PreparedPlan
      try {
        if (localToday(instant, timeZone) !== activationDate) return conflict()
        plan = validate(preview.plan, activationDate)
      } catch {
        return invalid()
      }
      return decode(await table.insert({ time_zone: timeZone, activation_date: activationDate, plan }))
    },

    async save(track: HyroxTrack, change: { paused: boolean } | { plan: PreparedPlan }): Promise<Result<HyroxTrack>> {
      let patch
      try {
        patch = 'plan' in change ? { plan: validate(change.plan, track.activation_date) } : { paused: change.paused }
      } catch {
        return invalid()
      }
      return decode(await table.update({ ...patch, revision: track.revision + 1 },
        { id: track.id, user_id: track.user_id, revision: track.revision }))
    },
  }
}
