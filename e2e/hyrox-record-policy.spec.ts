import { randomUUID } from 'node:crypto'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import { expect, test } from './fixtures'
import { backend } from './support/backend'

test('@hx-record-policy credit, corrections, isolation, retries and staged voids', async ({ page, visit }) => {
  test.skip(!backend.available, backend.reason)
  test.setTimeout(120_000)
  const admin = backend.client()
  const ids: string[] = []
  async function account() {
    const email = `clear-e2e-${namespaceId()}-hx6-${randomUUID().slice(0, 10)}@example.com`
    const { id } = await admin.ensureConfirmedUser(email)
    ids.push(id)
    return { id, token: (await admin.mintSession(email)).accessToken }
  }
  async function request(token: string, path: string, method = 'GET', body?: unknown) {
    return page.evaluate(async ({ url, anonKey, token, path, method, body }) => {
      const response = await fetch(new URL('/rest/v1/' + path, url), {
        method, body: JSON.stringify(body),
        headers: {
          apikey: anonKey, Prefer: 'return=representation', 'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
      })
      return { status: response.status, data: response.ok ? await response.json() : null }
    }, { ...backend.publicProject(), token, path, method, body })
  }
  try {
    const a = await account()
    const b = await account()
    expect(a.id).not.toBe(b.id)
    await visit('/welcome')
    const mutate = (input: object, token = a.token) =>
      request(token, 'rpc/mutate_hyrox_activity', 'POST', { p_request: input })
    const read = async (path = 'hyrox_activities', token = a.token) => {
      const result = await request(token, path)
      expect(result.status).toBe(200)
      return result.data
    }
    const now = Date.now()
    const day = (offset: number) => new Date(now + offset * 86400000).toISOString().slice(0, 10)
    const run = { id: 'run', kind: 'run', purpose: 'easy', targetMinutes: 30, targetKm: 5 }
    const strength = { id: 'lift', kind: 'workout', sessionKind: 'strength', strengthId: 'bench',
      chosenMinutes: 45, focus: 'upper', variant: 'A', doseOverrides: { mainSetsCap: 2 } }
    const plan = { version: 1, contentRevision: 'synthetic', preparedForStartDate: day(-1),
      lateEntryDates: [day(0)], raceDate: day(2), days: [
        { date: day(-1), components: [{ ...run, id: 'early' }] },
        { date: day(0), components: [run, strength] }, { date: day(1), components: [] },
        { date: day(2), components: [{ id: 'event', kind: 'workout', sessionKind: 'race' }] },
      ] }
    const activation = { activation_date: day(0), time_zone: 'UTC', plan }
    expect(await read()).toEqual([])
    const independent = { userId: a.id, mutationId: randomUUID(), action: 'record', id: randomUUID(),
      actual: { title: 'Class', modality: 'other', date: day(-5), observations: { elapsedSeconds: 900 } } }
    expect((await mutate(independent)).status).toBe(200)
    const [outside] = await read()
    expect(outside).toMatchObject({ user_id: a.id, id: independent.id, actual: independent.actual,
      track_id: null, component_id: null, planned: null, revision: 1 })
    const { data: [track] } = await request(a.token, 'hyrox_tracks', 'POST', activation)
    const { data: [other] } = await request(b.token, 'hyrox_tracks', 'POST', activation)
    expect(await read()).toEqual([outside])
    const link = { trackId: track.id, trackRevision: 1, componentId: 'run', source: 'planned' }
    const actual = { title: 'Morning run', modality: 'run', date: day(0), observations: {} }
    const record = { ...independent, id: randomUUID(), mutationId: randomUUID(), actual, link }
    for (const invalid of [{ trackId: other.id }, { componentId: 'missing' }, { componentId: 'early' },
      { source: 'outside' }, { componentId: 'lift' }, { contentId: 'forged' }]) {
      expect([400, 409]).toContain((await mutate({ ...record, link: { ...link, ...invalid } })).status)
    }
    expect((await mutate({ ...record, userId: b.id }, b.token)).status).toBe(409)
    expect((await mutate(record, b.token)).status).toBe(403)
    expect([401, 403]).toContain((await mutate(record, '')).status)
    const pair = await Promise.all([mutate(record), mutate(record)])
    expect(pair.map(r => r.data.replayed).sort()).toEqual([false, true])
    const current = async () => (await read('hyrox_activities?id=eq.' + record.id))[0]
    const first = await current()
    expect(first).toMatchObject({ id: record.id, user_id: a.id, revision: 1, voided: false,
      component_id: 'run', track_id: track.id, planned: { component: run, date: day(0) } })
    expect(first.actual).toEqual(actual)
    expect((await mutate({ ...record, actual: { ...actual, date: day(-1) } })).status).toBe(409)
    expect((await mutate({ ...record, mutationId: randomUUID(), id: randomUUID() })).status).toBe(409)
    const correct = { action: 'correct', userId: a.id, id: record.id, revision: 1,
      mutationId: randomUUID(), actual: { ...actual, date: day(-1),
        observations: { distance: 3, distanceUnit: 'mi', elapsedSeconds: 1500, hr: 150, purpose: 'easy' } } }
    for (const path of ['hyrox_activities', 'hyrox_activity_mutations']) {
      expect(await read(path, b.token)).toEqual([])
      expect([401, 403]).toContain((await request('', path)).status)
      for (const token of [a.token, b.token, '']) {
        for (const method of ['POST', 'PATCH', 'DELETE']) {
          const body = method === 'DELETE' ? undefined : { user_id: a.id }
          const target = method === 'POST' ? path : path + '?user_id=eq.' + a.id
          expect([401, 403]).toContain((await request(token, target, method, body)).status)
        }
      }
    }
    expect((await mutate({ ...correct, userId: b.id }, b.token)).status).toBe(409)
    for (const observations of [{ hr: 1.5 }, { hr: 0 }, { hr: null }, { distance: 1 },
      { paceSeconds: 1 }, { paceUnit: 'km' }, { paceSeconds: 0, paceUnit: 'km' },
      { paceSeconds: 'Infinity', paceUnit: 'mi' }, { paceSeconds: 310, paceUnit: 'm' },
      { distance: -2, distanceUnit: 'km' }, { distance: 2, distanceUnit: 'miles' },
      { elapsedSeconds: 'Infinity' }, { elapsedSeconds: 0 }, { loads: [{ exercise: 'Press', load: 2 }] },
      { loads: [{ exercise: 'Press', load: 0, unit: 'kg' }] }, { targetMinutes: 5 }]) {
      expect((await mutate({ ...correct, actual: { ...actual, observations } })).status).toBe(400)
    }
    for (const date of ['2027-02-29', 'today', '2027-1-1', 'infinity']) {
      expect((await mutate({ ...correct, actual: { ...actual, date } })).status).toBe(400)
    }
    expect(await current()).toEqual(first)
    const competing = { ...correct, mutationId: randomUUID() }
    expect((await Promise.all([mutate(correct), mutate(competing)])).map(r => r.status).sort()).toEqual([200, 409])
    const saved = { ...first, actual: correct.actual, revision: 2 }
    expect(await current()).toEqual(saved)
    const lift = { ...record, id: randomUUID(), mutationId: randomUUID(),
      link: { ...link, componentId: 'lift', source: 'outside' }, actual: independent.actual }
    const rival = { ...lift, id: randomUUID(), mutationId: randomUUID() }
    expect((await Promise.all([mutate(lift), mutate(rival)])).map(r => r.status).sort()).toEqual([200, 409])
    const [matched] = await read('hyrox_activities?component_id=eq.lift')
    expect(matched).toMatchObject({ actual: lift.actual, planned: { contentId: 'bench',
      contentRevision: 'synthetic', component: strength, doseOverrides: strength.doseOverrides, source: 'outside' } })
    const moved = { ...plan, days: plan.days.map(d => {
      if (d.date === day(0)) return { ...d, components: [strength] }
      if (d.date === day(1)) return { ...d, components: [{ ...run, originalScheduledDate: day(0) }] }
      return d
    }) }
    const patch = (revision: number, change: object) =>
      request(a.token, 'hyrox_tracks?id=eq.' + track.id, 'PATCH', { revision, ...change })
    expect((await patch(2, { plan: moved })).status).toBe(409)
    const edit = { action: 'edit', userId: a.id, mutationId: randomUUID(), trackId: track.id,
      trackRevision: 1, plan: moved, voids: [{ id: record.id, revision: 2 }] }
    expect((await mutate({ ...edit, voids: [...edit.voids, { id: matched.id, revision: 2 }] })).status).toBe(409)
    expect((await mutate({ ...edit, plan: { ...moved, days: [] } })).status).toBe(400)
    expect(await current()).toEqual(saved)
    expect(await read('hyrox_tracks')).toEqual([track])
    expect((await mutate(edit)).status).toBe(200)
    expect((await mutate(edit)).data.replayed).toBe(true)
    expect(await current()).toEqual({ ...saved, revision: 3, voided: true })
    expect(await read('hyrox_tracks')).toEqual([{ ...track, revision: 2, plan: moved }])
    expect((await mutate({ ...record, id: randomUUID(), mutationId: randomUUID() })).status).toBe(409)
    expect((await mutate({ ...record, id: randomUUID(), mutationId: randomUUID(),
      link: { ...link, trackRevision: 2 } })).status).toBe(200)
    expect((await patch(3, { paused: true })).status).toBe(200)
    const undo = { action: 'void', userId: a.id, id: matched.id, revision: 1, mutationId: randomUUID() }
    expect((await mutate({ ...edit, mutationId: randomUUID(), trackRevision: 3, plan,
      voids: [{ id: matched.id, revision: 1 }] })).status).toBe(400)
    expect((await mutate(undo)).status).toBe(200)
    expect((await mutate({ ...lift, id: randomUUID(), mutationId: randomUUID(),
      link: { ...lift.link, trackRevision: 3 } })).status).toBe(400)
    expect((await mutate({ ...undo, action: 'restore', revision: 2, mutationId: randomUUID() })).status).toBe(200)
    expect(await read('hyrox_activities?component_id=eq.lift')).toEqual([{ ...matched, revision: 3 }])
    expect((await mutate({ ...undo, action: 'correct', revision: 3, mutationId: randomUUID(),
      actual: { ...lift.actual, observations: { paceSeconds: 300, paceUnit: 'km' } } })).status).toBe(400)
    const [active] = await read('hyrox_activities?component_id=eq.run&voided=eq.false')
    const paceOnly = { ...actual, observations: { paceSeconds: 345.5, paceUnit: 'mi' } }
    expect((await mutate({ ...correct, id: active.id, actual: paceOnly, mutationId: randomUUID() })).status).toBe(200)
    const corrected = { ...lift.actual, observations: { loads: [{ exercise: 'Press', unit: 'kg', load: 22.5 }] } }
    expect((await mutate({ ...undo, action: 'correct', revision: 3, mutationId: randomUUID(),
      actual: corrected })).status).toBe(200)
    expect((await mutate(record)).data.replayed).toBe(true)
    await visit('/welcome')
    expect(await current()).toEqual({ ...saved, voided: true, revision: 3 })
    expect(await read('hyrox_activities?component_id=eq.run&voided=eq.false')).toEqual([
      { ...active, revision: 2, actual: paceOnly },
    ])
    expect(await read('hyrox_activities?component_id=eq.lift')).toEqual([{ ...matched, revision: 4, actual: corrected }])
    expect(await read('hyrox_activities?id=eq.' + outside.id)).toEqual([outside])
    expect(await read('hyrox_activity_mutations?mutation_id=eq.' + edit.mutationId)).toHaveLength(1)
    expect(await read('hyrox_activities', b.token)).toEqual([])
  } finally {
    await Promise.all(ids.map(id => admin.deleteUser(id)))
  }
})
