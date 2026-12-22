import { hyroxTracks } from '../../data/hyrox-track'
import { configFromEnv, createSupabaseClient } from '../../data/supabase'
import { createError, err, ErrorCode, type Result } from '../../state/errors'
import { strengthCatalog, strengthRevision } from '../../state/hyrox/recipes'
import type { ScheduleCatalog } from '../../state/hyrox/schedule'
import type { HyroxTrack } from '../../state/schemas'
import { appAuthClients } from '../auth-client'

export const catalog: ScheduleCatalog = {
  revision: strengthRevision,
  strength: strengthCatalog,
  // TASK-009 supplies the trusted practice/simulation entries at import
  // integration. Until then an unrecognized hybrid reference must fail closed.
  hybrid: [],
}

const denied = () => err(createError(ErrorCode.AUTH_UNAUTHORIZED))

/** Refresh before each operation. The caller never receives or stores a token. */
export async function withTracks<T>(
  owner: string,
  operation: (tracks: ReturnType<typeof hyroxTracks>) => Promise<Result<T>>,
): Promise<Result<T>> {
  const config = configFromEnv(import.meta.env)
  if (!config.ok) return config
  const session = await appAuthClients().auth.getSession()
  if (!session.ok) return session
  if (session.value?.user.id !== owner) return denied()
  const db = createSupabaseClient({ ...config.value, accessToken: session.value.accessToken })
  return operation(hyroxTracks(db, catalog))
}

export async function loadTrack(owner: string): Promise<Result<HyroxTrack | null>> {
  const result = await withTracks(owner, tracks => tracks.load())
  if (result.ok && result.value && result.value.user_id !== owner) return denied()
  return result
}
