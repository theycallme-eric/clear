import { useLayoutEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

import { assignedWorkout, strengthCatalog } from '../../state/hyrox/recipes'
import { WorkoutLibrary } from '../../ui/hyrox/WorkoutLibrary'
import type { Workspace } from './navigation'

// The shared picker clears child choices with empty strings. Repeated keys
// are ambiguous, even if one of their values happens to be a valid choice.
function selection(search: string) {
  const params = new URLSearchParams(search)
  function read(key: string) {
    const values = params.getAll(key)
    return values.length > 1 ? null : values[0] || ''
  }
  const family = read('family')
  const variation = read('variation')
  const minutes = read('minutes')
  const focus = strengthCatalog.filter(row => row.focus === family)
  if (!focus.length) {
    return { message: params.has('family') || variation !== '' || minutes !== ''
      ? 'Unknown or missing focus. Choose a focus.' : undefined }
  }
  const variants = focus.filter(row => row.variant === variation)
  if (!variants.length) {
    return { family, message: variation !== '' || minutes !== ''
      ? 'Unknown or missing variation. Choose a variation.' : undefined }
  }
  if (minutes === '') return { family, variation }
  const entry = variants.find(row => String(row.minutes) === minutes)
  const workout = entry && assignedWorkout({
    strengthId: entry.id, focus: entry.focus, variant: entry.variant, chosenMinutes: entry.minutes,
  })
  if (!workout) return { family, variation, message: 'Duration unavailable. Choose a duration.' }
  return { family, variation, minutes, workout }
}

export function Library({ overview }: Workspace) {
  const { search, key } = useLocation()
  const { family, variation, minutes, workout, message } = selection(search)
  const host = useRef<HTMLDivElement>(null)
  const choosing = useRef(false)

  // CollapsibleSection clips its content visually. Here that content has
  // interactive controls, so keep it out of the tab order while collapsed.
  useLayoutEffect(() => {
    const root = host.current
    const region = root?.querySelector<HTMLElement>('[role=region]')
    if (!region) return
    const sync = () => {
      region.inert = region.dataset.expanded === 'false'
      region.setAttribute('aria-hidden', String(region.inert))
    }
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(region, { attributeFilter: ['data-expanded'] })
    return () => observer.disconnect()
  }, [workout?.id])

  useLayoutEffect(() => {
    if (!choosing.current) return
    choosing.current = false
    const target = minutes ? 'button[aria-expanded]' : variation
      ? '[aria-label="Choose variation"] button[aria-pressed=true]'
      : '[aria-label="Choose focus"] button[aria-pressed=true]'
    host.current?.querySelector<HTMLButtonElement>(target)?.focus()
  }, [key, minutes, variation])

  return (
    <div className="hy-stack" ref={host} style={{ overflowWrap: 'anywhere' }}>
      {message && <p className="hy-note" role="status">{message}</p>}
      <WorkoutLibrary
        key={workout?.id}
        workouts={workout ? [workout] : []}
        family={family ?? undefined}
        variation={variation ?? undefined}
        minutes={minutes ?? undefined}
        onSelect={changes => {
          choosing.current = true
          overview(changes)
        }}
      />
    </div>
  )
}
