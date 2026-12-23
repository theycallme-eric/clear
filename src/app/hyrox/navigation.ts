import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { hyroxCivilDateSchema, type HyroxTrack } from '../../state/schemas'

export const tabs = ['plan', 'workouts', 'progress'] as const

interface Selection {
  date: string
  view: 'month' | 'week'
  tab: typeof tabs[number]
}

type Changes = Partial<Selection> & Record<string, string>

export interface Workspace extends Selection {
  owner: string
  today: string
  track: HyroxTrack
  reload: () => void
  overview: (changes?: Changes) => void
  openSetup: () => void
  openDay: (date: string) => void
  openWorkout: (id: string, changes?: Changes) => void
}

export type SetupProps = Omit<Workspace, 'track'> & { track: HyroxTrack | null }

function parse(search: string, today: string) {
  const params = new URLSearchParams(search)
  const invalid: string[] = []
  function read<T extends string>(key: string, fallback: T, valid: (value: string) => value is T): T {
    const values = params.getAll(key)
    if (!values.length) return fallback
    if (values.length === 1 && valid(values[0])) return values[0]
    invalid.push(key)
    params.set(key, fallback)
    return fallback
  }
  const selection: Selection = {
    date: read('date', today, (v): v is string => hyroxCivilDateSchema.safeParse(v).success),
    view: read('view', 'month', (v): v is Selection['view'] => v === 'month' || v === 'week'),
    tab: read('tab', 'plan', (v): v is Selection['tab'] => tabs.some(tab => tab === v)),
  }
  return { params, selection, invalid }
}

// Back to Home never accepts a redirect target from the URL. Keep Home's own
// search separate, since both destinations own a parameter named "tab".
export function useHyroxNavigation(today: string, ready: boolean) {
  const { pathname, search, state } = useLocation()
  const navigate = useNavigate()
  const homeSearch = typeof state?.homeSearch === 'string' && state.homeSearch.startsWith('?') ? state.homeSearch : ''
  const { params, selection, invalid } = parse(search, today)
  const repaired = invalid.join(', ')
  const corrected = params.toString()
  useEffect(() => {
    if (ready && repaired) {
      void navigate({ pathname, search: corrected }, { replace: true, state: { homeSearch, repaired } })
    }
  }, [ready, repaired, corrected, homeSearch, navigate, pathname])

  function go(path: string, changes?: Changes) {
    // Leave repairs for the loaded workspace. Its zone can disagree with
    // the device on the day to use for an invalid value.
    const next = new URLSearchParams(ready ? params : search)
    for (const [key, value] of Object.entries(changes ?? {})) next.set(key, value)
    void navigate({ pathname: path, search: next.toString() }, { state: { homeSearch } })
  }
  // A direct Day link with no explicit return selection goes back to
  // its date. Preserve explicit return contexts, including other tabs.
  const linkedDay = pathname.match(/^\/hyrox\/day\/([^/]+)\/?$/)?.[1]
  const dayReturn = selection.tab === 'plan' && !params.has('date') &&
    linkedDay && hyroxCivilDateSchema.safeParse(linkedDay).success ? { date: linkedDay } : undefined
  return {
    ...selection,
    repaired: repaired || (typeof state?.repaired === 'string' ? state.repaired : ''),
    home: () => void navigate({ pathname: '/', search: homeSearch }),
    overview: (changes?: Changes) => go('/hyrox', changes ?? dayReturn),
    openSetup: () => go('/hyrox/setup'),
    openDay: (date: string) => go('/hyrox/day/' + date, selection.tab === 'plan' ? { date } : undefined),
    openWorkout: (id: string, changes?: Changes) => go('/hyrox/workout/' + encodeURIComponent(id), changes),
  }
}
