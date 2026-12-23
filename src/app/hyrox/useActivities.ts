import { useCallback } from 'react'
import { useQuery } from '../../state/query'
import { loadActivities } from './activity-access'

/** Current heads include voids and independent activity. Refetch after a save. */
export function useActivities(owner: string) {
  return useQuery(
    owner ? 'hyrox-activities:' + owner : null,
    useCallback(() => loadActivities(owner), [owner]),
  )
}
