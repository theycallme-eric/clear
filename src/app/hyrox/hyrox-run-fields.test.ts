import { describe, expect, it } from 'vitest'
import { extractRunFields } from './run-fields'

const read = (text: string) => extractRunFields(text, '2026-12-23')
const empty = { status: 'review', observations: {} }

describe('AC-045 · labeled measurements for review', () => {
  it('keeps only structured values, including explicit pace despite disagreement and a different basis', () => {
    expect(read([
      '9:41', 'Outdoor Run', 'Thu, Dec 10, 2026', 'Private location',
      'Workout Time 0:32:12', 'Elapsed Time 44:04', 'Distance 3.10 MI',
      'Avg. Cadence 168SPM', 'Avg. Pace 6′15″ / KM', 'Avg. Heart Rate 142 BPM',
    ].join('\n'))).toStrictEqual({
      status: 'review', date: '2026-12-10',
      observations: { elapsedSeconds: 1932, distance: 3.1, distanceUnit: 'mi',
        cadenceSpm: 168, hr: 142, paceSeconds: 375, paceUnit: 'km' },
    })
  })

  it('reads adjacent rows and keeps calculated pace out of observations', () => {
    expect(read('Indoor Run\n29 February 2024\nWorkout Duration\n1:02:30\nDistance\n10,0 km\nAverage Cadence\n170 steps/min\n149 BPM AVG'))
      .toStrictEqual({ status: 'review', date: '2024-02-29', calculatedPace: '6:15 / km',
        observations: { elapsedSeconds: 3750, distance: 10, distanceUnit: 'km', cadenceSpm: 170, hr: 149 } })
  })

  it('reads adjacent summary columns and rounds derived pace like manual entry', () => {
    expect(read('Workout Time   Distance\n32:12   3.10 miles\nAvg HR: 142 bpm')).toStrictEqual({
      status: 'review', calculatedPace: '10:23 / mi',
      observations: { elapsedSeconds: 1932, distance: 3.1, distanceUnit: 'mi', hr: 142 },
    })
  })

  it('pairs adjacent headings without mistaking elapsed time for workout time', () => {
    expect(read('Workout Time Elapsed Time\n25:00 28:00\nAvg. Cadence Avg. Pace\n160 SPM 5:00/km'))
      .toStrictEqual({ status: 'review', observations: {
        elapsedSeconds: 1500, cadenceSpm: 160, paceSeconds: 300, paceUnit: 'km',
      } })
  })

  it('reads inline labels while leaving missing values blank', () => {
    expect(read('Outdoor Run Workout Time 22:00 Distance 4 km Avg Pace 5:25/km Avg HR Peak HR 180 BPM'))
      .toStrictEqual({ status: 'review', observations: {
        elapsedSeconds: 1320, distance: 4, distanceUnit: 'km', paceSeconds: 325, paceUnit: 'km',
      } })
  })

  it('accepts an independent pace and a full civil date through today', () => {
    expect(read('Date: 2026-12-23\nAverage Pace 9:42/mi')).toStrictEqual({
      status: 'review', date: '2026-12-23', observations: { paceSeconds: 582, paceUnit: 'mi' },
    })
  })
})

describe('AC-046 · ambiguous or unrelated data', () => {
  it.each([
    'Workout Time Distance\n9:41 AM',
    'Workout Time Elapsed Time\n9:41 AM',
    'Workout Time Distance\n5:00 /km',
    'Workout Time Distance\n5:00 per mi',
    'Workout Time Elapsed Time\n9:41 10:41 PM',
    'Workout Time Distance\n9:41 AM 5 km',
    'Workout Time Distance\n5:00 /km 3 mi',
    'Workout Time Elapsed Time\n31:45',
    'Workout Time Distance\n3 mi',
    'Workout Time Distance\n9:41 5:00/km',
  ])('requires two complete values matching the headings in crop %#', input => {
    expect(read(input)).toStrictEqual(empty)
  })

  it('keeps separate workout and pace values in either column order', () => {
    const expected = { status: 'review', observations: { elapsedSeconds: 1500, paceSeconds: 300, paceUnit: 'km' } }
    expect(read('Workout Time Avg Pace\n25:00 5:00 /km')).toStrictEqual(expected)
    expect(read('Avg Pace Workout Time\n5:00 /km 25:00')).toStrictEqual(expected)
  })

  it.each(['Traditional Strength Training', 'Outdoor Walk', 'Indoor Cycle', 'Pool Swim', 'Yoga', 'Rowing', 'Strength', 'Hiking', 'Outdoor Cycling', 'Functional Strength Training'])('rejects %s', mode => {
    expect(read(mode + '\nDec 10, 2026\nWorkout Time 30:00\nAverage HR 140 bpm')).toStrictEqual({ status: 'mismatch' })
  })

  it.each(['', ' \n', 'Dec 10', 'February 29, 2025', '2026-12-24', '02/03/2026', 'Dec 10, 2026 or Dec 11, 2026',
    'Dec 10, 2026\nDec 11, 2026', '9:41 AM\nElapsed Time 35:10\nPeak HR 190 BPM',
    'Workout Time 0:00\nDistance 0 km', 'Workout Time 1:62:01\nAvg Pace 9:60 /km',
    'Workout Time 9:41 AM', 'Avg HR 251 BPM\nAvg Cadence 1.5 spm',
    'Avg HR 0 BPM\nAverage cadence 9007199254740992 SPM',
    'Distance 4\nAvg Pace 7:33\nAvg Cadence 140\nAvg HR 133',
    'Distance 5 mi/km', 'Distance 5 km 3 mi', 'Distance 5 km\nDistance 5 mi',
    'Avg HR 142 bpm\nAverage Heart Rate 149 BPM', 'Workout Time 30:00\nWorkout Time 31:00',
    'Avg Pace 9:44/km\nAvg Pace 9:44/mi',
  ])('omits invalid or ambiguous input %#', input => expect(read(input)).toStrictEqual(empty))

  it.each(['Splits', 'Heart Rate Zones', 'Zone 1', 'Post-Workout Heart Rate', 'Route', 'Segments', 'Heart Rate Chart'])('ignores %s', heading => {
    expect(read('Distance 3 km\n' + heading + '\nDec 10, 2026\nWorkout Time 12:30\nAvg HR 155 BPM\nAvg Pace 4:10/km'))
      .toStrictEqual({ status: 'review', observations: { distance: 3, distanceUnit: 'km' } })
  })

  it('keeps only legible fields from a crop with conflicting pace and a partial date', () => {
    expect(read('Dec 10\nWorkout Time 25:00\nDistance 5 km\nAvg Pace 4:58/km\nAvg Pace 5:04/km\nAvg HR 16'))
      .toStrictEqual({ status: 'review', observations: { elapsedSeconds: 1500, distance: 5, distanceUnit: 'km' } })
  })

  it('never borrows a value from another label or calculates with invalid inputs', () => {
    expect(read('Workout Time\nElapsed Time 33:00\nDistance 4 km\nAvg HR\nPeak 180 bpm\nAvg Cadence 0 spm'))
      .toStrictEqual({ status: 'review', observations: { distance: 4, distanceUnit: 'km' } })
  })
})

describe('AC-046 · complete labels and section boundaries', () => {
  it('never derives a pace from elapsed workout time', () => {
    expect(read('Outdoor Run\nElapsed Workout Time 35:00\nDistance 5 km'))
      .toStrictEqual({ status: 'review', observations: { distance: 5, distanceUnit: 'km' } })
  })

  it('ignores post-workout HR after a nonbreaking hyphen', () => {
    expect(read('Outdoor Run\nPost‑Workout Heart Rate\nAvg HR 142 BPM')).toStrictEqual(empty)
  })

  it('rejects an outdoor biking summary', () => {
    expect(read('Outdoor Biking\nWorkout Time 40:00\nDistance 10 km')).toStrictEqual({ status: 'mismatch' })
  })

  it.each(['Indoor Bicycling', 'Mountain Biking', 'Core Training', 'High Intensity Interval Training',
    'Kickboxing', 'Cross‑Training', 'Stair Stepper', 'Pickleball', 'Tennis', 'Open Water Swimming',
    'Mindful Cooldown', 'Basketball', 'Soccer', 'Dance', 'Wheelchair Race Pace', 'Snowboarding',
  ])('rejects %s even with valid-looking summary numbers', title => {
    expect(read(title + '\nDistance 2 mi\nAvg HR 145 bpm')).toStrictEqual({ status: 'mismatch' })
  })

  it.each(['Post — Workout', 'Post\u00a0Workout', 'Post-\nWorkout Heart Rate', 'Post\nWorkout',
    'Heart Rate Recovery', 'Recovery HR', 'Post–Run', 'Heart\u202fRate\u202fZones', 'Split\nTimes',
    'Recovery', 'Route Map', 'Heart Rate\nChart',
  ])('stops before %s', section => {
    expect(read('Distance 4 km\n' + section + '\nAvg HR 154 BPM\nWorkout Time 25:00\nOutdoor Bike'))
      .toStrictEqual({ status: 'review', observations: { distance: 4, distanceUnit: 'km' } })
  })

  it.each(['Elapsed‑Workout Duration 45:00', 'Elapsed\nWorkout Time 45:00',
    'Total Elapsed Workout Time 45:00', 'Clock Workout Time 9:41', 'Workout Time 9:41\nAM',
    'Projected Distance 4 km', 'Target Avg Pace 5:00/km', 'Peak Avg Heart Rate 188 BPM',
    'Maximum Average HR 188 BPM', 'Peak HR\n190 BPM AVG', 'Avg HR 145 BP',
    'Time remaining Workout Time 9:41', 'Distance 3.1 m', 'Workout Time 12:',
    'Avg HR 150 BPM\nAvg HR 150 BP', 'Workout Time 9:41\n/km',
    'Avg HR 140 bpm Predicted Workout Time 9:41',
  ])('does not scan inside ambiguous text %#', input => {
    expect(read(input)).toStrictEqual(empty)
  })

  it('keeps workout headings separate from a summary title and ignores an elapsed column first', () => {
    expect(read('Workout\nElapsed Workout Time Workout Time\n44:00 39:00\nDistance 6 km')).toStrictEqual({
      status: 'review', observations: { elapsedSeconds: 2340, distance: 6, distanceUnit: 'km' }, calculatedPace: '6:30 / km',
    })
  })

  it('reads paired and wrapped headings on a titleless crop, retaining measured pace', () => {
    expect(read('Workout‑Time\u00a0Elapsed Workout Time\n24:00 26:00\nDistance 5 km\nAvg.\nPace 5:12/km\nAvg.\u202fHeart‑Rate Peak HR\n145 BPM 175 BPM'))
      .toStrictEqual({ status: 'review', observations: {
        elapsedSeconds: 1440, distance: 5, distanceUnit: 'km', paceSeconds: 312, paceUnit: 'km', hr: 145,
      } })
  })
})

function* orders(rows: string[]): Generator<string[]> {
  if (!rows.length) yield []
  for (const [index, row] of rows.entries()) {
    const remaining = rows.filter((_, i) => i !== index)
    for (const order of orders(remaining)) yield [row, ...order]
  }
}

describe.each(['AVG', 'AVG.', 'AVERAGE'])('AC-045 and AC-046 · complete BPM %s rows', suffix => {
  const hr = '149 BPM ' + suffix
  const time = 'Workout Time 25:00'
  const distance = 'Distance 5 km'
  const measured = { elapsedSeconds: 1500, distance: 5, distanceUnit: 'km', hr: 149 }

  it('keeps the next distance and derives pace only from the valid pair', () => {
    expect(read(['Outdoor Run', time, hr, distance].join('\n'))).toStrictEqual({
      status: 'review', observations: measured, calculatedPace: '5:00 / km',
    })
  })

  it('preserves the full summary in all 720 row orders, including a differing explicit pace', () => {
    const fields = ['Dec 10, 2026', time, distance, hr, 'Avg Pace 8:32 /mi', 'Avg Cadence 170 SPM']
    for (const rows of orders(fields)) {
      const input = rows.join('\n')
      expect(read(input), input).toStrictEqual({
        status: 'review', date: '2026-12-10',
        observations: { ...measured, paceSeconds: 512, paceUnit: 'mi', cadenceSpm: 170 },
      })
    }
  })

  it('keeps conflicting distances and their derived pace blank in every order', () => {
    for (const rows of orders([time, distance, hr, 'Distance 3 mi'])) {
      const input = ['Outdoor Run', ...rows].join('\n')
      expect(read(input), input).toStrictEqual({
        status: 'review', observations: { elapsedSeconds: 1500, hr: 149 },
      })
    }
  })

  it.each(['Heart Rate Zones', 'Post‑Workout Heart Rate', 'Post\nWorkout', 'Zone 1', 'Splits'])('retains HR before %s', boundary => {
    expect(read([hr, boundary, 'Avg HR 177 BPM', 'Distance 1 mi'].join('\n')))
      .toStrictEqual({ status: 'review', observations: { hr: 149 } })
  })

  it.each(['Avg Pace 4:58/km\nAvg Pace 5:00/mi', 'Avg Pace 5:0', 'Avg.\nPace\n5:00'])('leaves ambiguous pace blank %#', pace => {
    expect(read([time, distance, hr, pace].join('\n'))).toStrictEqual({ status: 'review', observations: measured })
  })

  it.each(['Elapsed Workout Time 31:00', 'Workout Time 9:41 AM', 'Dec 10', 'Workout Time Distance\n5:00 /km',
    'Projected Workout Time 30:00', 'Distance 4', 'Peak HR 170 BPM',
  ])('does not turn incomplete or unrelated data into a suggestion %#', extra => {
    expect(read([hr, extra].join('\n'))).toStrictEqual({ status: 'review', observations: { hr: 149 } })
  })

  it('still rejects non-run summaries', () => {
    expect(read([hr, 'Outdoor Biking', time, distance].join('\n'))).toStrictEqual({ status: 'mismatch' })
  })

  it('keeps an independently labeled average after a complete peak row', () => {
    expect(read(['Peak HR 180 BPM', hr].join('\n'))).toStrictEqual({ status: 'review', observations: { hr: 149 } })
  })

  it('does not absorb the next valid row after an incomplete qualifier', () => {
    expect(read([hr, 'Peak', distance, 'Elapsed', 'Workout', 'Time 32:00'].join('\n')))
      .toStrictEqual({ status: 'review', observations: { hr: 149, distance: 5, distanceUnit: 'km' } })
  })

  it('separates a completed average from the next wrapped heading', () => {
    expect(read([hr, suffix, 'Cadence', '168 SPM', 'Workout', 'Time 25:00'].join('\n')))
      .toStrictEqual({ status: 'review', observations: { hr: 149, cadenceSpm: 168, elapsedSeconds: 1500 } })
  })
})

describe('AC-045 and AC-046 · identify the performed workout', () => {
  it.each([
    'Outdoor Run\nDate: Dec 10\nShared on December 12, 2026',
    'Outdoor Run\nDec 10\nLast updated Dec 12, 2026\nDistance 5 km',
  ])('does not supply a missing year from metadata %#', input => {
    expect(read(input)).not.toHaveProperty('date')
  })

  it.each(['Shared on', 'Last updated', 'Created', 'Posted', 'Modified on', 'Export date:',
    'Last modified:', 'Event date:', 'Birthday', 'Race date:', 'Goal', 'Screenshot taken', 'Photo date:', 'Next workout:', 'Synced'])(
    'ignores %s dates, including wrapped metadata', label => {
      for (const separator of [' ', '\n']) {
        const metadata = label + separator + 'December 12, 2026'
        for (const order of orders([metadata, 'Distance 5 km', 'Outdoor Run'])) {
          const summary = order.join('\n')
          expect(read(summary), summary).toStrictEqual({ status: 'review', observations: { distance: 5, distanceUnit: 'km' } })
          expect(read(summary + '\nPerformed on: Dec 10, 2026')).toHaveProperty('date', '2026-12-10')
        }
      }
    })

  it.each(['Dec 10, 2026', 'Date: Dec 10', 'Last updated 2026-12-10', 'Plan for December 10, 2026',
    'Outdoor Run\nDec 10, 2026\nDec 11, 2026', 'Outdoor Run\nDec 10, 2026\nDec 11', 'Date: Dec 10\nDecember 12, 2026', 'Workout Date Dec 10\nDate: Dec 12, 2026'])(
    'leaves unrelated or ambiguous dates blank %#', row => expect(read(row)).toStrictEqual(empty))

  it.each(['Outdoor Run\nThu, Dec 10, 2026', 'Thursday, December 10, 2026\nIndoor Run',
    'Performed date: 2026-12-10', 'Date performed\n10 Dec 2026', 'Workout Date: Dec 10, 2026',
    'Outdoor Run • Dec 10, 2026', 'Thu, Dec 10, 2026\nWorkout Time 25:00'])(
    'recognizes complete headers and performed dates %#', row => expect(read(row)).toHaveProperty('date', '2026-12-10'))

  it.each(['SkiErg', 'Ski Erg', 'Ski‑Erg', 'RowErg', 'BikeErg', 'Sled Push', 'Sled Pull',
    'Burpee Broad Jumps', 'Farmer’s Carry', 'Sandbag Lunges', 'Wall Balls', 'HYROX Race',
    'CrossFit', 'Indoor Rower', 'Spin Class', 'StairMaster', 'Multisport', 'Triathlon',
    'Mixed Cardio', 'Jump Rope', 'Water Polo', 'Lacrosse', 'Racquetball', 'Cricket',
    'Downhill Skiing', 'Snow Sports', 'Skateboarding', 'Paddling', 'Track and Field',
    'Fitness Gaming', 'Other', 'Activity type: Nordic Walking', 'Workout Type: Kettlebells'])(
    'rejects a non-run title %s', title => {
      for (const order of orders([title, 'Workout Time 25:00', 'Distance 5 km'])) {
        const summary = order.join('\n')
        expect(read(summary), summary).toStrictEqual({ status: 'mismatch' })
      }
    })
  it.each(['Outdoor Run', 'Workout Type: Trail Run', 'Recovery Run', 'Indoor Running', 'Workout Details', ''])(
    'retains explicit runs and titleless summary crops %#', title => {
      expect(read(title + '\nDistance 5 km\nWorkout Time 25:00')).toStrictEqual({
        status: 'review', observations: { distance: 5, distanceUnit: 'km', elapsedSeconds: 1500 },
        calculatedPace: '5:00 / km',
      })
    })

  it.each(['Workout Time\n9:41\n10:41\n11:41', 'Avg HR\n140 BPM\n155 BPM',
    'Distance 5 km\n3 mi', 'Distance 5 km\n/mi', 'Workout Time 9:41\nPM',
    'Workout Time\n9:41 AM', 'Workout Time 25:00\n/ km', 'Elapsed\nWorkout Duration 30:00',
    'Post Workout HR\nAvg HR 125 BPM', 'Postworkout\n149 BPM AVG', 'Heart Rate Graph\n149 BPM AVG',
    'Post‑Exercise\nAverage Heart Rate: 112 BPM', 'Peak\nHR\n149 BPM AVG',
    'Avg Pace 4:00/km\n5:00/mi', 'Workout Time 9:41\n10:41 AM', 'Heart Rate Zones\nDistance 5 km',
  ])('rejects chart ticks, wrapped conflicts and non-summary data %#', row => expect(read(row)).toStrictEqual(empty))
})

describe('AC-045 and AC-046 · wrapped labels and adjacent sections', () => {
  it.each(['Elapsed:', 'Clock', 'Elapsed Time:', 'Target', 'Predicted', 'Remaining'])(
    'does not start a workout measurement inside %s', qualifier => {
      expect(read(qualifier + '\nWorkout Time 9:41\nDistance 5 km'))
        .toStrictEqual({ status: 'review', observations: { distance: 5, distanceUnit: 'km' } })
    })

  it.each(['Heart Rate Zones', 'Heart Rate Chart', 'HR Recovery', 'Post‑Workout HR'])(
    'preserves a complete cell before inline %s', section => {
      expect(read('Distance 5 km ' + section + '\nAvg HR 182 BPM'))
        .toStrictEqual({ status: 'review', observations: { distance: 5, distanceUnit: 'km' } })
    })

  it.each(['Avg HR\n149 BPM AVG', 'Average Heart Rate 149 BPM AVG', '149 BPM AVG\nPeak HR 180 BPM'])(
    'supports repeated average qualifiers %#', text => {
      expect(read(text)).toStrictEqual({ status: 'review', observations: { hr: 149 } })
    })

  it.each(['Weight Training', 'Resistance Training', 'Circuit Training', 'Functional Training', 'Rucking', 'Indoor Climb', 'Stationary Bicycle', 'Mind & Body', 'Cooldown', 'Cardio Dance', 'Hand Cycling', 'Step Training',
    'Snowshoeing', 'Water Sports', 'Surfing', 'Paddle Sports', 'Mixed Metabolic Cardio Training',
    'Ski\nErg', 'Sled\nPush', 'Farmers\nCarry', 'Wall\nBalls', 'Sandbag\nLunges'])(
    'recognizes further non-run titles %s', title => {
      expect(read(title + '\nWorkout Time 30:00')).toStrictEqual({ status: 'mismatch' })
    })
})

describe('AC-045 and AC-046 · consistent labels across line breaks', () => {
  it.each(['Workout Type: Trail Run', 'Workout: Road Run', 'Activity: Interval Running',
    'Activity Type: Indoor Run', 'Sport: Outdoor Run', 'Modality: Track Run', 'Treadmill Run',
    'Long Run', 'Virtual Running', 'Tempo Run', 'Easy Run', 'Recovery Run', 'Run'])(
    'reads performed date around %s', title => {
      for (const rows of orders([title, 'Thu, Dec 10, 2026', 'Workout Time 25:00'])) {
        const input = rows.join('\n')
        expect(read(input), input).toStrictEqual({ status: 'review', date: '2026-12-10', observations: { elapsedSeconds: 1500 } })
      }
      for (const separator of ['\n', ' • ', ', ']) {
        expect(read(title + separator + 'Thu, Dec 10, 2026')).toHaveProperty('date', '2026-12-10')
      }
      expect(read(title + ' Distance 5 km')).toStrictEqual({ status: 'review', observations: { distance: 5, distanceUnit: 'km' } })
    })

  it.each(['Avg Pace 5:00 per mile', 'Avg Pace 5:00/kilometres', 'Avg Cadence 170 steps per minute',
    'Average Heart Rate 150 BPM AVG.', 'Workout Duration 1:05:23'])('reads a header after %s', heading => {
    expect(read(heading + '\nDec 10, 2026')).toHaveProperty('date', '2026-12-10')
  })

  it.each(['Target', 'Goal:', 'Planned', 'Goals', 'Projected', 'Predicted', 'Estimated', 'Suggested',
    'Expected', 'Recommended', 'Scheduled', 'Workout Goal', 'Daily Target', 'Training Plan', 'Remaining'])(
    'ignores a wrapped %s across all summary fields', qualifier => {
      for (const field of ['Distance 5 km', 'Total Distance\n5 km', 'Total\nDistance 5 km', 'Workout\nTime 25:00', 'Workout Duration 25:00',
        'Avg Pace 5:00/km', 'Average\nCadence\n150 spm', 'Avg. Heart Rate 145 bpm', '149 BPM AVG',
        'Workout Time Distance\n25:00 5 km', 'Date: Dec 10, 2026', 'Date\nDec 10, 2026', 'Avg HR\n149 BPM AVG']) {
        const input = ['Outdoor Run', qualifier, field].join('\n')
        expect(read(input), input).toStrictEqual(empty)
      }
      expect(read('Outdoor Run\nWorkout Time 25:00\n' + qualifier + '\nDistance 5 km'))
        .toStrictEqual({ status: 'review', observations: { elapsedSeconds: 1500 } })
      expect(read('Workout Time 25:00\nDistance 5 km\n' + qualifier + '\nAvg Pace 4:30/km'))
        .toStrictEqual({ status: 'review', observations: { elapsedSeconds: 1500, distance: 5, distanceUnit: 'km' }, calculatedPace: '5:00 / km' })
    })

  it.each(['mile', 'miles', 'mi', 'km', 'kilometer', 'kilometers', 'kilometre', 'kilometres'])(
    'treats a second wrapped %s unit as a conflict', extra => {
      const unit = extra.startsWith('m') ? 'km' : 'mi'
      for (const prefix of ['', '/', '/ ', 'per ', '/\n', 'per\n']) {
        for (const separator of [' ', '\n']) {
          const time = 'Outdoor Run\nWorkout Time 25:00\n'
          const distance = 'Distance' + separator + '5 ' + unit + '\n'
          const pace = 'Avg Pace' + separator + '5:00/' + unit + '\n'
          const suffix = prefix + extra
          expect(read(time + distance + suffix), distance + suffix).toStrictEqual({
            status: 'review', observations: { elapsedSeconds: 1500 },
          })
          expect(read(time + distance + pace + suffix), pace + suffix).toStrictEqual({
            status: 'review', observations: { elapsedSeconds: 1500, distance: 5, distanceUnit: unit },
          })
        }
      }
    })
})

it('extracts five values from paired Fitness rows, excluding calories, effort and splits', () => {
  expect(read([
    'Indoor Run', 'Workout Details', 'Workout Time Distance', '0:23:50 2.50MI',
    'Active Calories Total Calories', '221CAL 269CAL',
    'Avg. Cadence Avg. Pace', '172SPM 9′32″/MI', 'Avg. Heart Rate', '141BPM',
    'Effort', 'Add Effort', 'Splits', 'Avg. Pace', '8:48/MI', 'Avg. Heart Rate 152BPM',
  ].join('\n'))).toEqual({
    status: 'review', observations: {
      elapsedSeconds: 1430, distance: 2.5, distanceUnit: 'mi',
      cadenceSpm: 172, paceSeconds: 572, paceUnit: 'mi', hr: 141,
    },
  })
})
