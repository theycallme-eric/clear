import { expect, test } from 'vitest'
import { draftOf, parseDetails, derivedPace, convert } from '../app/hyrox/details'
import type { HyroxActual } from '../state/schemas'

const actual: HyroxActual = { date: '2024-02-29', title: 'Easy', modality: 'run', observations: {} }
const draft = draftOf(actual)

test('empty observations stay absent and computed pace is display only', () => {
  expect(parseDetails(actual, draft)).toEqual(actual)
  const data = { ...draft, elapsed: '1500', distance: '5', distanceUnit: 'km' }
  expect(derivedPace(data)).toBe('5:00 / km')
  expect(parseDetails(actual, data).observations).toEqual({ elapsedSeconds: 1500, distance: 5, distanceUnit: 'km' })
  expect(derivedPace({ ...data, distance: '0' })).toBeUndefined()
  expect(derivedPace({ ...data, elapsed: 'Infinity' })).toBeUndefined()
  expect(convert('1', 'mi', 'km')).toBe('1.609344')
  expect(Number(convert('10', 'kg', 'lb'))).toBeCloseTo(22.0462)
})

test('refuse invalid dates, pace, measurements and missing units', () => {
  for (const fields of [
    { date: '2023-02-29' }, { date: '' }, { pace: '1:60', paceUnit: 'mi' },
    { pace: '1:2', paceUnit: 'km' }, { pace: '0:00', paceUnit: 'mi' }, { pace: '4:00' },
    { hr: '142.5' }, { distance: '5' }, { elapsed: '0' }, { elapsed: 'Infinity' },
    { distance: '-2', distanceUnit: 'km' }, { hr: 'NaN' },
    { loads: [{ exercise: 'Press', load: '8', unit: '' }] },
    { loads: [{ exercise: 'Press', load: '-1', unit: 'kg' }] },
  ]) expect(() => parseDetails(actual, { ...draft, ...fields })).toThrow()
})
