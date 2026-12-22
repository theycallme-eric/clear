import { useEffect, useReducer } from 'react'
import { localToday } from '../../state/hyrox/schedule'
import { nextLocalDay } from './lifecycle-plan'

export function useTrackDate(zone: string) {
  const [, refresh] = useReducer(value => value + 1, 0)
  const today = localToday(new Date(), zone)
  useEffect(() => {
    let timer: number
    function check() {
      window.clearTimeout(timer)
      const now = new Date()
      if (localToday(now, zone) !== today) refresh()
      else timer = window.setTimeout(check, nextLocalDay(now, zone) - now.getTime())
    }
    check()
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [today, zone])
  return today
}
