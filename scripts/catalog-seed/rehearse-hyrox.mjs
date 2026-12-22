// Offline only. Pass the absolute path to an independently installed
// @electric-sql/pglite/dist/index.js. No connection or product dependency.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT } from './sources.mjs'

const { PGlite } = await import(process.argv[2])
const read = (path) => readFileSync(join(REPO_ROOT, path), 'utf8')
const migration = read('supabase/migrations/20261222000033_hyrox_movements.sql')
const rollback = read('docs/backend/rollback/hyrox-movements.sql')
const seed = ['010_exercise_definitions', '020_exercise_muscle_groups', '030_exercise_pattern_weights']
  .map(name => read('supabase/seed/' + name + '.sql')).join('\n')

const db = new PGlite()
const rows = async sql => (await db.query(sql)).rows
const definitions = () => rows('select * from exercise_definitions order by id')
const data = async table => rows(`select to_jsonb(t) - 'created_at' - 'updated_at' as row from ${table} t order by id`)
try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    ${read('supabase/migrations/20260921000000_catalog_domain.sql')}
    create table workout_exercises (exercise_id text references exercise_definitions(id));
    create table load_anchors (exercise_id text references exercise_definitions(id) on delete cascade);
    create table training_contexts (exercise_id text);
    create table user_constraints (target_exercise_id text);
  `)
  await db.exec(migration)
  await db.exec(seed)
  const fresh = await definitions()
  assert.equal(fresh.length, 141)
  assert.equal(fresh.find(row => row.id === 'supported-calf-raise').can_be_primary, false)
  assert.deepEqual(fresh.find(row => row.id === 'deadlift').equipment_options, ['barbell', 'dumbbells'])
  const installed = await data('exercise_definitions')
  await db.exec(seed)
  await db.exec(migration)
  assert.deepEqual(await definitions(), fresh)
  await db.exec("update exercise_definitions set name = 'Drift', can_be_primary = false where id = 'deadlift'")
  await db.exec(seed)
  assert.deepEqual(await data('exercise_definitions'), installed)

  await db.exec("insert into workout_exercises values ('deadlift'), ('rdl'); insert into load_anchors values ('supported-calf-raise')")
  await assert.rejects(db.exec(rollback), /in use/)
  await db.exec('rollback')
  assert.equal((await rows('select * from load_anchors')).length, 1)
  await db.exec('delete from load_anchors')
  await db.exec(rollback)
  const original = await data('exercise_catalog')
  assert.equal(original.length, 140)
  const before = await data('exercise_definitions')
  await db.exec(migration)
  assert.deepEqual(await data('exercise_definitions'), installed)
  assert.deepEqual(await data('exercise_catalog'), original)
  const upgraded = await definitions()
  await db.exec(migration)
  assert.deepEqual(await definitions(), upgraded)
  await db.exec(rollback)
  assert.deepEqual(await data('exercise_definitions'), before)
  assert.deepEqual(await rows('select * from workout_exercises order by exercise_id'), [{ exercise_id: 'deadlift' }, { exercise_id: 'rdl' }])
  console.log('PASS fresh install, seed replay, rollback guards, upgrade, generation parity, migration replay, rollback and history')
} finally {
  await db.close()
}
