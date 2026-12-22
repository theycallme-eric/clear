import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { QueryClient } from '../state/query'
import { ok } from '../state/errors'
import { strengthRevision } from '../state/hyrox/recipes'
import * as folderTabs from '../ui/folder-tabs'
import * as access from '../app/hyrox/access'
import { renderApp, signedIn } from './render'
import { createFakeUserDataClient, FIXTURE_USER_ID, notOnboardedProfile } from './user-data-double'

describe('HYROX entry', () => {
  afterEach(() => vi.restoreAllMocks())

  for (const path of ['/hyrox', '/hyrox/setup', '/hyrox/day/2034-02-01', '/hyrox/workout/example', '/hyrox/unknown']) {
    it('checks onboarding before reading ' + path, async () => {
      const load = vi.spyOn(access, 'loadTrack')
      const userData = createFakeUserDataClient({ profile: async () => ok(notOnboardedProfile()) })
      renderApp([path], signedIn({ userData, queryClient: new QueryClient() }))
      await screen.findByRole('heading', { level: 1, name: 'Set up CLEAR' })
      expect(load).not.toHaveBeenCalled()
    })
  }

  it('skips a disabled tab on click and arrow while keeping the active panel linked', async () => {
    const Attached = folderTabs.FolderTabCard
    vi.spyOn(folderTabs, 'FolderTabCard').mockImplementation(({ tabs = [], ...props }) => (
      <Attached {...props} tabs={[tabs[0], { label: 'Workouts', disabled: true }, tabs[2]]} />
    ))
    vi.spyOn(access, 'loadTrack').mockResolvedValue(ok({
      id: 'one', user_id: FIXTURE_USER_ID, time_zone: 'UTC', paused: false,
      revision: 1, activation_date: '2034-02-01',
      plan: {
        version: 1, contentRevision: strengthRevision, preparedForStartDate: '2034-02-01',
        raceDate: '2034-02-01', days: [{ date: '2034-02-01', components: [
          { kind: 'workout', sessionKind: 'race', id: 'race' },
        ] }],
      },
    }))
    const user = userEvent.setup()
    renderApp(['/hyrox'], signedIn())
    const tab = await screen.findByRole('tab', { name: 'Workouts' })
    expect(tab).toBeDisabled()
    expect(tab).toHaveAttribute('aria-disabled', 'true')
    await user.click(tab)
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Plan')
    screen.getByRole('tab', { name: 'Plan' }).focus()
    await user.keyboard('{ArrowRight}')
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Progress' })).toHaveFocus())
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Progress')
  })
})
