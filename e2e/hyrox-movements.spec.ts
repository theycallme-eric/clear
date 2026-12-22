import { randomUUID } from 'node:crypto'
import { namespaceId } from '../scripts/e2e/namespace.mjs'
import { expect, test } from './fixtures'
import { backend } from './support/backend'

test('@hx-movements authenticated definitions and generation projection', async ({ page, visit }) => {
  test.skip(!backend.available, backend.reason)
  const client = backend.client()
  const email = `clear-e2e-${namespaceId()}-hx2-${randomUUID().slice(0, 10)}@example.com`
  const user = await client.ensureConfirmedUser(email)
  try {
    const { accessToken } = await client.mintSession(email)
    await visit('/welcome')
    const [definitions, generation] = await page.evaluate(async ({ url, anonKey, accessToken }) => {
      async function read(table: string) {
        const endpoint = new URL('/rest/v1/' + table, url)
        endpoint.searchParams.set('id', 'in.(deadlift,rdl,supported-calf-raise)')
        endpoint.searchParams.set('order', 'id.asc')
        endpoint.searchParams.set('select', 'id,name,equipment_options,default_equipment,equipment_display_names,coaching_cues,sections,exercise_role,can_be_primary')
        const result = await fetch(endpoint, {
          headers: { apikey: anonKey, Authorization: 'Bearer ' + accessToken },
        })
        if (!result.ok) throw new Error(table + ' read failed ' + result.status)
        return result.json()
      }
      return Promise.all([read('exercise_definitions'), read('exercise_catalog')])
    }, { ...backend.publicProject(), accessToken })

    expect(definitions).toEqual([
      expect.objectContaining({
        id: 'deadlift', default_equipment: 'barbell', equipment_options: ['barbell', 'dumbbells'],
        equipment_display_names: { dumbbells: 'Dumbbell Deadlift' },
        coaching_cues: expect.arrayContaining([expect.stringMatching(/two dumbbells.*dead stop/i)]),
      }),
      expect.objectContaining({ id: 'rdl', equipment_display_names: expect.objectContaining({ dumbbells: 'Dumbbell RDL' }) }),
      expect.objectContaining({
        id: 'supported-calf-raise', name: 'Supported Calf Raise', sections: ['accessory'],
        default_equipment: 'bodyweight', equipment_options: ['bodyweight'], can_be_primary: false,
        exercise_role: 'accessory', coaching_cues: expect.arrayContaining([expect.stringMatching(/stable hand support/i)]),
      }),
    ])
    expect(generation).toEqual([
      { ...definitions[0], equipment_options: ['barbell'], equipment_display_names: {},
        coaching_cues: ['Neutral spine', 'Bar close to body', 'Hip and knee extension together'] },
      definitions[1],
    ])
  } finally {
    await client.deleteUser(user.id)
  }
})
