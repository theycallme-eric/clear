import { expect, it } from 'vitest'
import { completionRequest } from '../app/hyrox/completion'
import type { HyroxActivity, HyroxTrack } from '../state/schemas'

const day = '2026-12-22'
const component = { kind: 'run', id: 'hill', instructions: ['Walk down'], purpose: 'Speed', targetKm: 3 } as const
const run = { ...component, instructions: [...component.instructions] }
const owner = crypto.randomUUID()
const track: HyroxTrack = {
  id: crypto.randomUUID(), revision: 7, user_id: owner, time_zone: 'UTC', activation_date: day, paused: false,
  plan: { version: 1, contentRevision: 'test', preparedForStartDate: day, raceDate: day, days: [{ date: day, components: [run] }] },
}
const saved: HyroxActivity = {
  id: crypto.randomUUID(), revision: 3, user_id: owner, track_id: track.id, component_id: run.id, voided: true,
  planned: { date: day, component: run, contentRevision: 'test', source: 'planned' },
  actual: { modality: 'run', title: 'Hills', date: day, observations: { hr: 142 } },
}
const entry = { owner, track, day, activities: [saved], component: run }

it('restores matching credit with observations and targets the current head on undo', () => {
  expect(completionRequest(entry, 'Hills')).toMatchObject({ action: 'restore', id: saved.id, revision: 3 })
  const credit = { ...saved, voided: false, revision: 4 }
  expect(completionRequest({ ...entry, credit }, 'Hills')).toMatchObject({ action: 'void', id: saved.id, revision: 4 })
})

it('starts a new empty record after a date, content, dose, instruction or owner change', () => {
  for (const change of [
    { day: '2026-12-23' }, { component: { ...run, instructions: ['Jog down'] } },
    { component: { ...run, targetKm: 4 } }, { activities: [{ ...saved, user_id: crypto.randomUUID() }] },
    { track: { ...track, plan: { ...track.plan, contentRevision: 'changed' } } },
  ]) {
    const request = completionRequest({ ...entry, ...change }, 'Hills')
    expect(request.action).toBe('record')
    if (request.action !== 'record') throw Error('Expected a record')
    expect(request.actual.observations).toEqual({})
    expect(request.link).toEqual({ source: 'planned', trackId: track.id, trackRevision: 7, componentId: run.id })
    expect(request.id).not.toBe(saved.id)
  }
})
