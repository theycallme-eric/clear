import { useMemo, useRef, type ReactNode } from 'react'
import { EditReturn } from './edit-plan-focus'

// The shell keys this boundary by owner and day. It survives both loading
// views, but leaving this route discards any outstanding return request.
export function EditPlanFocus({ children }: { children: ReactNode }) {
  const pending = useRef<string | null>(null)
  const value = useMemo(() => ({
    request(id: string) { pending.current = id },
    consume() {
      const id = pending.current
      pending.current = null
      return id
    },
  }), [])
  return <EditReturn.Provider value={value}>{children}</EditReturn.Provider>
}
