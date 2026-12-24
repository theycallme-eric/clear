import { weightStore } from '../../data/hyrox-weight-store'
import { configFromEnv, createSupabaseClient } from '../../data/supabase'
import { createError, err, ErrorCode, type Result } from '../../state/errors'
import type { WeightMutation, WeightRange } from '../../state/schemas'
import { appAuthClients } from '../auth-client'

const denied = () => err(createError(ErrorCode.AUTH_UNAUTHORIZED))

async function withWeights<T>(
  owner: string, operation: (store: ReturnType<typeof weightStore>) => Promise<Result<T>>,
): Promise<Result<T>> {
  const config = configFromEnv(import.meta.env)
  if (!config.ok) return config
  const session = await appAuthClients().auth.getSession()
  if (!session.ok) return session
  if (session.value?.user.id !== owner) return denied()
  const db = createSupabaseClient({ ...config.value, accessToken: session.value.accessToken })
  const result = await operation(weightStore(db))
  const current = await appAuthClients().auth.getSession()
  if (!current.ok) return current
  return current.value?.user.id === owner ? result : denied()
}

export function loadWeights(owner: string, range?: WeightRange) {
  return withWeights(owner, store => store.load(owner, range))
}

export function saveWeight(request: WeightMutation) {
  return withWeights(request.userId, store => store.save(request))
}
