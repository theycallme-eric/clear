import { useCallback, useRef, useState } from 'react'
import { useQuery } from '../../state/query'
import { BodyWeight } from '../../ui/hyrox/BodyWeight'
import { inRange, type TrendRange } from '../../ui/hyrox/trend-series'
import { useReleaseOnExit } from './useActivities'
import { WeightEditor } from './WeightEditor'
import { loadWeights, saveWeight } from './weight-access'

interface Props {
  owner: string
  today: string
  range: TrendRange
  selectedId?: string
  onInspect: (date: string) => void
  onSaved: (date: string) => void
}

export function WeightChart({ owner, today, range, selectedId, onInspect, onSaved }: Props) {
  const log = useRef<HTMLButtonElement>(null)
  const [editing, edit] = useState<string>()
  const load = useCallback((date: string) => loadWeights(owner, { from: date, to: date }), [owner])
  const { from, through } = range
  const key = owner ? ['body-weight', owner, from, through].join('/') : null
  useReleaseOnExit(key)
  const { state, refetch } = useQuery(key, useCallback(() =>
    loadWeights(owner, { from: from || undefined, to: through }), [owner, from, through]))
  return <>
    <BodyWeight logRef={log} range={range} selectedId={selectedId} onInspect={onInspect}
      onEdit={date => edit(date ?? today)} read={state.status === 'error'
        ? { status: 'failed', retry: refetch } : state} />
    {editing && <WeightEditor initial={editing} today={today} load={load}
      save={(date, amount, unit, revision) => {
        const fields = { userId: owner, date, amount, unit }
        return saveWeight(revision ? { ...fields, action: 'correct', revision } : { ...fields, action: 'insert' })
      }}
      finish={(date, refresh) => {
        edit(undefined)
        // The point's Edit button unmounts during the fresh read.
        if (refresh) log.current?.focus()
        if (date) onSaved(date)
        if (refresh && (!date || inRange(range, date))) refetch()
      }} />}
  </>
}
