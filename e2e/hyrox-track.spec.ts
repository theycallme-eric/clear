import { randomUUID } from 'node:crypto'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import { expect, test } from './fixtures'
import { backend } from './support/backend'

test('@hx-track-policy owner isolation, activation and atomic schedule changes', async ({ page, visit }) => {
  test.skip(!backend.available, backend.reason)
  const client = backend.client()
  const ids: string[] = []
  async function account() {
    const email = `clear-e2e-${namespaceId()}-hx5-${randomUUID().slice(0, 10)}@example.com`
    const { id } = await client.ensureConfirmedUser(email)
    ids.push(id)
    return { id, token: (await client.mintSession(email)).accessToken }
  }
  try {
    const a = await account()
    const b = await account()
    await visit('/welcome')
    async function request(token: string, method = 'GET', body?: unknown, query = '') {
      return page.evaluate(async ({ url, anonKey, token, method, body, query }) => {
        const response = await fetch(new URL('/rest/v1/hyrox_tracks' + query, url), {
          method, body: JSON.stringify(body),
          headers: {
            apikey: anonKey, Prefer: 'return=representation', 'Content-Type': 'application/json',
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
          },
        })
        return { status: response.status, rows: response.ok ? await response.json() : null }
      }, { ...backend.publicProject(), token, method, body, query })
    }
    const now = Date.now()
    const day = (offset: number) => new Date(now + 86400000 * offset).toISOString().slice(0, 10)
    const run = { id: randomUUID(), kind: 'run', purpose: 'easy', targetMinutes: 15 }
    const plan = {
      version: 1, contentRevision: 'synthetic', preparedForStartDate: day(-1), raceDate: day(3),
      lateEntryDates: [day(0)], goal: 'Test', anchors: [{ componentId: 'group', date: day(2) }],
      days: [
        { date: day(-1), components: [] }, { date: day(0), components: [run] },
        { date: day(1), components: [] },
        { date: day(2), shared: true, components: [{ ...run, id: 'group', group: true }] },
        { date: day(3), components: [{ id: 'event', kind: 'workout', sessionKind: 'race' }] },
      ],
    }
    const insert = { activation_date: day(0), time_zone: 'UTC', plan }
    const read = async () => {
      const result = await request(a.token)
      expect(result.status).toBe(200)
      return result.rows
    }
    for (const invalid of [{ time_zone: 'Bogus/City' }, { activation_date: day(-1) },
      { plan: { ...plan, lateEntryDates: [] } }, { plan: { ...plan, days: plan.days.slice(0, -1) } }]) {
      expect((await request(a.token, 'POST', { ...insert, ...invalid })).status).toBe(400)
    }
    expect(await read()).toEqual([])
    const attempts = await Promise.all([request(a.token, 'POST', insert), request(a.token, 'POST', insert)])
    expect(attempts.map(r => r.status).sort()).toEqual([201, 409])
    const [first] = await read()
    expect(first).toMatchObject({ ...insert, revision: 1, user_id: a.id, paused: false })
    expect((await request(a.token, 'POST', { ...insert, plan: { ...plan, goal: 'Replace' } })).status).toBe(409)
    expect((await request(b.token, 'POST', { ...insert, user_id: a.id })).status).toBe(403)
    const other = await request(b.token, 'POST', { ...insert, plan: { ...plan, days: plan.days.map(
      d => d.date === day(0) ? { ...d, components: [{ ...run, id: 'other' }] } : d) } })
    expect(other.status).toBe(201)
    const target = '?id=eq.' + first.id
    const moved = { ...plan, days: plan.days.map(d => {
      if (d.date === day(0)) return { ...d, components: [] }
      if (d.date === day(1)) return { ...d, components: [{ ...run, originalScheduledDate: day(0) }] }
      return d
    }) }
    for (const token of [b.token, '']) {
      for (const method of ['GET', 'PATCH', 'DELETE']) {
        const result = await request(token, method, method === 'PATCH' ? { plan: moved, revision: 2 } : undefined, target)
        if (result.status === 200) expect(result.rows).toEqual([])
        else expect([401, 403]).toContain(result.status)
      }
    }
    expect([401, 403]).toContain((await request('', 'POST', insert)).status)
    expect((await request(b.token, 'PATCH', { revision: 2, plan: moved })).status).toBe(400)
    expect((await request(b.token)).rows).toEqual(other.rows)
    expect(await read()).toEqual([first])
    const patch = (revision: number, changes: object) => request(a.token, 'PATCH', { revision, ...changes }, target)
    for (const forbidden of [{ user_id: b.id }, { id: other.rows[0].id }, { activation_date: day(1) },
      { time_zone: 'Pacific/Auckland' }, { created_at: new Date().toISOString() }]) {
      expect((await patch(2, forbidden)).status).toBe(403)
    }
    expect((await request(a.token, 'DELETE', undefined, target)).status).toBe(403)
    for (const components of [
      [{ ...run, id: 'other' }], [{ ...run, originalScheduledDate: day(-1) }],
      [{ ...run, trackId: other.rows[0].id }], [run, { ...run, id: 'another' }],
      [run, { id: 'group', kind: 'workout', sessionKind: 'external', lifting: false, title: 'Test' }],
      [run, { id: 'bad', kind: 'workout', sessionKind: 'strength' }],
    ]) {
      const days = plan.days.map(d => d.date === day(0) ? { ...d, components } : d)
      expect((await patch(2, { plan: { ...plan, days } })).status).toBe(400)
    }
    expect((await patch(2, { plan: { ...plan, contentRevision: 'replacement' } })).status).toBe(400)
    expect((await patch(2, { plan: { ...plan, anchors: [] } })).status).toBe(400)
    expect((await patch(2, { plan: { ...moved, days: moved.days.slice(0, -1) } })).status).toBe(400)
    expect(await read()).toEqual([first])
    expect((await patch(2, { plan: moved })).status).toBe(200)
    expect((await patch(2, { plan })).status).toBe(409)
    expect((await patch(3, { paused: true })).status).toBe(200)
    expect((await patch(4, { plan })).status).toBe(400)
    await visit('/welcome')
    expect(await read()).toEqual([{ ...first, revision: 3, paused: true, plan: moved }])
    expect((await patch(4, { paused: false })).status).toBe(200)
    expect(await read()).toEqual([{ ...first, revision: 4, plan: moved }])
  } finally {
    await Promise.all(ids.map(id => client.deleteUser(id)))
  }
})
