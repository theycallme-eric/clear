import { useCallback, useEffect } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '../../state/query'
import { loadActivities } from './activity-access'
import { activityKey } from './activity-store'

// Several panels can observe the same account. Release its private data only
// when the last one leaves, including a direct owner change without sign-out.
const readers = new WeakMap<QueryClient, Map<string, number>>()

export function useActivities(owner: string) {
  const client = useQueryClient()
  const key = owner ? activityKey(owner) : null
  useEffect(() => {
    if (!key) return
    const counts = readers.get(client) ?? new Map<string, number>()
    readers.set(client, counts)
    counts.set(key, (counts.get(key) ?? 0) + 1)
    return () => {
      const remaining = (counts.get(key) ?? 1) - 1
      if (remaining) counts.set(key, remaining)
      else {
        counts.delete(key)
        client.invalidate(key)
      }
    }
  }, [client, key])
  return useQuery(key, useCallback(() => loadActivities(owner), [owner]))
}
