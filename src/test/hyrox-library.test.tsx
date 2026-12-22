import { screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as access from '../app/hyrox/access'
import { ok } from '../state/errors'
import { strengthRevision } from '../state/hyrox/recipes'
import { renderApp, signedIn } from './render'
import { FIXTURE_USER_ID } from './user-data-double'

describe('HYROX library links', () => {
  afterEach(() => vi.restoreAllMocks())

  function open(query: string) {
    const date = '2034-02-01'
    vi.spyOn(access, 'loadTrack').mockResolvedValue(ok({
      id: 'one', user_id: FIXTURE_USER_ID, time_zone: 'UTC', paused: false,
      revision: 1, activation_date: date,
      plan: {
        version: 1, contentRevision: strengthRevision, preparedForStartDate: date,
        raceDate: date, days: [{ date, components: [{ kind: 'workout', sessionKind: 'race', id: 'race' }] }],
      },
    }))
    renderApp(['/hyrox?tab=workouts&' + query], signedIn())
  }

  it.each([
    ['family=unknown&variation=B&minutes=45', 'focus'],
    ['family=upper&family=lower&variation=B&minutes=45', 'focus'],
    ['variation=B&minutes=45', 'focus'],
    ['family=lower&variation=D&minutes=45', 'variation'],
    ['family=lower&variation=A&variation=B&minutes=45', 'variation'],
    ['family=lower&minutes=45', 'variation'],
    ['family=lower&variation=B&minutes=045', 'duration'],
    ['family=lower&variation=B&minutes=45&minutes=60', 'duration'],
  ])('recovers %s at the first incompatible choice', async (query, step) => {
    open(query)
    const panel = await screen.findByRole('tabpanel', { name: 'Workouts' })
    expect(panel.querySelector('[role=status]')).toHaveTextContent(new RegExp(step, 'i'))
    expect(panel.querySelector('[data-content-id]')).toBeNull()
    expect(screen.getAllByRole('group').at(-1)).toHaveAccessibleName('Choose ' + step)
    if (step !== 'focus') expect(screen.getByRole('button', { name: 'Lower body', pressed: true })).toBeVisible()
    if (step === 'duration') expect(screen.getByRole('button', { name: 'Variation B', pressed: true })).toBeVisible()
  })

  it.each(['', 'family=lower&variation=&minutes=', 'family=upper&variation=C&minutes='])(
    'accepts an unfinished selection %s without an error', async query => {
      open(query)
      const panel = await screen.findByRole('tabpanel', { name: 'Workouts' })
      expect(panel.querySelector('[role=status]')).toBeNull()
      expect(screen.getByRole('group', { name: 'Choose focus' })).toBeVisible()
    },
  )
})
