import { useCallback } from 'react'
import { useQuery } from '../../state/query'
import { BodyWeight } from '../../ui/hyrox/BodyWeight'
import type { TrendRange } from '../../ui/hyrox/trend-series'
import { useReleaseOnExit } from './useActivities'
import { loadWeights } from './weight-access'

export function WeightChart({ owner, range }: { owner: string, range: TrendRange }) {
  const { from, through } = range
  const key = owner ? ['body-weight', owner, from, through].join('/') : null
  useReleaseOnExit(key)
  const { state, refetch } = useQuery(key, useCallback(() =>
    loadWeights(owner, { from: from || undefined, to: through }), [owner, from, through]))
  return <BodyWeight range={range} read={state.status === 'error'
    ? { status: 'failed', retry: refetch } : state} />
}
