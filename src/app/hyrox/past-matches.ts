import { trackStatus } from '../../data/hyrox-track'
import type { QueryClient } from '../../state/query'
import type { HyroxActivity, HyroxActivityMutation, HyroxActual } from '../../state/schemas'
import { addDays } from '../../ui/hyrox/flexible-plan-model'
import { loadTrack } from './access'
import { refreshActivityHeads } from './activity-store'
import { calendarState } from './calendar'
import { elapsed, purpose } from './progress-observations'

type Link = Extract<HyroxActivityMutation, { action: 'record' }>['link']
type Candidate = { value: string, label: string, details: string, link?: Link, row?: HyroxActivity }

function logged(row: HyroxActivity, index: number): Candidate {
  const { actual: { date, title, observations: o }, planned } = row
  const details = [
    'Performed ' + date, planned ? 'Scheduled ' + planned.date : 'Independent',
    purpose(row), o.elapsedSeconds && elapsed(o.elapsedSeconds), o.hr && o.hr + ' bpm',
    o.distance && o.distance + ' ' + o.distanceUnit, o.cadenceSpm && o.cadenceSpm + ' spm',
    o.paceSeconds && elapsed(o.paceSeconds) + ' / ' + o.paceUnit,
    o.movements?.[0]?.exercise, o.note,
  ].filter(Boolean).join(' · ')
  return { value: 'edit:' + row.id, label: 'Edit ' + (index + 1) + ' · ' + title, details, row }
}

// Re-read the signed-in owner's heads on discovery and again before applying
// a choice. The RPC also checks the track revision and unique active credit.
export async function readMatches(client: QueryClient, owner: string, actual: HyroxActual, signal: AbortSignal) {
  const key = 'hyrox-track:' + owner
  const before = client.getState(key)
  const [plan, heads] = await Promise.all([loadTrack(owner), refreshActivityHeads(client, owner)])
  if (signal.aborted || !plan.ok || !plan.value || !heads.ok ||
    before.status !== 'ready' || before !== client.getState(key)) throw Error('Couldn’t check matches. Try again.')
  const track = plan.value
  client.setData(key, track)
  const { date, modality } = actual
  const options = heads.value.filter(row => !row.voided && row.user_id === owner &&
    row.actual.modality === modality && (row.actual.date === date || row.planned?.date === date)).map(logged)
  if (date >= track.activation_date && trackStatus(track) === 'active') {
    const state = calendarState(track, heads.value)
    // Nearby sessions allow a performed day to differ from its assignment.
    const start = addDays(date, -3)
    const end = addDays(date, 3)
    for (const session of state.sessions) {
      if (session.date < start || session.date > end ||
        (session.kind === 'run' ? 'run' : session.sessionKind) !== modality ||
        state.activities.some(row => row.componentId === session.id)) continue
      const component = track.plan.days.find(day => day.date === session.date)?.components.find(c => c.id === session.id)
      const planned = modality === 'run' || (component?.kind === 'workout' && component.sessionKind === 'strength'
        && actual.recipe?.id === component.strengthId)
      options.push({
        value: 'link:' + session.id, label: 'Link · ' + session.title + ' · ' + session.date,
        details: ['Scheduled ' + session.date, session.minutes && session.minutes + ' min',
          session.prescription?.purpose, session.optional ? 'Optional' : 'Required'].filter(Boolean).join(' · '),
        link: { trackId: track.id, trackRevision: track.revision, componentId: session.id,
          source: planned ? 'planned' : 'outside' },
      })
    }
  }
  const signature = JSON.stringify(options.map(({ value, row, link }) => [value, row?.revision, link]))
  return { options, signature, choice: '' }
}

export type Review = Awaited<ReturnType<typeof readMatches>>
