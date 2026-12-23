import { useRef, useState } from 'react'
import { Button, Checkbox } from '../../design-system/index'
import { ErrorCode } from '../../state/errors'
import { useQueryClient } from '../../state/query'
import { withActivities } from './activity-access'
import { completionRequest, refreshCompletion } from './completion'
import type { SessionSlotProps } from './DaySlots'
import './checkoff.css'

type Change = { status: 'pending' | 'retry' | 'reload' | 'saved', request: ReturnType<typeof completionRequest> }

export function CheckoffSlot(entry: SessionSlotProps) {
  const { owner, credit, readOnly, session, reload, reloadActivities } = entry
  const client = useQueryClient()
  const [change, setChange] = useState<Change>()
  const saving = useRef(false)
  const pending = change?.status === 'pending'
  const stale = change?.status === 'reload'
  const disabled = pending || stale || (readOnly && !credit)

  async function save() {
    if (disabled || saving.current) return
    saving.current = true
    const request = change?.status === 'retry' ? change.request : completionRequest(entry, session.title)
    setChange({ request, status: 'pending' })
    try {
      const result = await withActivities(owner, db => db.save(request))
      if (!result.ok) {
        const conflict = result.error.code === ErrorCode.PERSISTENCE_CONFLICT
        setChange({ request, status: conflict ? 'reload' : 'retry' })
        return
      }
      const heads = await refreshCompletion(client, owner)
      const row = heads?.find(a => a.id === request.id)
      setChange({ request, status: row && row.voided === (request.action === 'void') ? 'saved' : 'reload' })
    } finally {
      saving.current = false
    }
  }

  return (
    <>
      <Checkbox checked={!!credit} disabled={disabled} aria-label={session.title + ' complete'}
        label={pending ? 'Saving…' : 'Complete'} onChange={() => void save()} />
      <span role="status" className="a11y-hidden">
        {pending && 'Saving ' + session.title}
        {change?.status === 'saved' && session.title + (credit ? ' checked off.' : ' completion undone.')}
      </span>
      {(stale || change?.status === 'retry') && (
        <div className="hx-checkoff-error hy-stack-tight">
          <p role="alert">{stale ? 'Reload this day to check the latest plan and completion.'
            : 'Couldn’t confirm this change. Retry to check and save it.'}</p>
          {stale
            ? <Button size="sm" onClick={() => { reloadActivities(); reload() }}>Reload day</Button>
            : <Button size="sm" onClick={() => void save()}>Retry</Button>}
        </div>
      )}
    </>
  )
}
