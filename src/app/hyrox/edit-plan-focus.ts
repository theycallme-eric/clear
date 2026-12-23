import { createContext, useContext, useLayoutEffect, type RefObject } from 'react'

export const EditReturn = createContext<{
  request: (id: string) => void
  consume: () => string | null
} | null>(null)

export function useEditReturn(trackId: string, trigger: RefObject<HTMLButtonElement | null>) {
  const pending = useContext(EditReturn)
  useLayoutEffect(() => {
    const requested = pending?.consume()
    // Do not take focus from a user who moved to a persistent header action.
    if (requested === trackId && document.activeElement === document.body) trigger.current?.focus()
  }, [pending, trackId, trigger])
  return () => pending?.request(trackId)
}
