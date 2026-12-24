import { hyroxActivities } from '../../data/hyrox-activity'
import { configFromEnv, createSupabaseClient } from '../../data/supabase'
import { createError, err, ErrorCode, type Result } from '../../state/errors'
import { appAuthClients } from '../auth-client'
import { catalog } from './access'

// Like withTracks, reacquire the live session before each operation. An
// account switch must never redirect a pending action to the new account.
export async function withActivities<T>(
  owner: string,
  operation: (activities: ReturnType<typeof hyroxActivities>) => Promise<Result<T>>,
): Promise<Result<T>> {
  const config = configFromEnv(import.meta.env)
  if (!config.ok) return config
  const session = await appAuthClients().auth.getSession()
  if (!session.ok) return session
  if (session.value?.user.id !== owner) return err(createError(ErrorCode.AUTH_UNAUTHORIZED))
  const db = createSupabaseClient({ ...config.value, accessToken: session.value.accessToken })
  const repository = hyroxActivities(db, catalog)
  const denied = () => err(createError(ErrorCode.AUTH_UNAUTHORIZED))
  async function checked<R>(userId: string, run: () => Promise<Result<R>>): Promise<Result<R>> {
    if (userId !== owner) return denied()
    const result = await run()
    const current = await appAuthClients().auth.getSession()
    if (!current.ok) return current
    return current.value?.user.id === owner ? result : denied()
  }
  return operation({
    load: userId => checked(userId, () => repository.load(userId)),
    save: request => checked(request.userId, () => repository.save(request)),
  })
}

export function loadActivities(owner: string) {
  return withActivities(owner, activities => activities.load(owner))
}
