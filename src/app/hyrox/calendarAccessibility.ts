import { useLayoutEffect, useRef } from 'react'
import type { FlexState } from '../../ui/hyrox/flexible-plan-model'
import './calendar.css'

/**
 * The shared month already names optional-only dates. A mixed Both date
 * announces the required status, so add which companion is optional. The
 * picker owns its month internally and reuses buttons as the month changes.
 */
export function useMonthDescriptions(state: FlexState) {
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = host.current
    if (!root) return
    const optional = new Map(state.sessions.filter(c => c.optional).map(c => [c.date, c.title]))
    const mixed = new Map(state.sessions.filter(c => !c.optional && optional.has(c.date))
      .map(c => [c.date, optional.get(c.date) + ' optional']))
    function describe() {
      root?.querySelectorAll<HTMLButtonElement>('.hx-calendar-day').forEach(button => {
        const date = button.querySelector('time')?.dateTime
        const label = date && mixed.get(date)
        if (label) button.setAttribute('aria-description', label)
        else button.removeAttribute('aria-description')
      })
    }
    describe()
    if (!mixed.size) return
    const observer = new MutationObserver(describe)
    observer.observe(root, { subtree: true, childList: true, attributeFilter: ['datetime'] })
    return () => observer.disconnect()
  }, [state])
  return host
}
