import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { build } from '../../scripts/catalog-seed/seed.mjs'

const read = (name: string) => readFileSync(name, 'utf8')

it('uses the reviewed HYROX upgrade verbatim for the final definitions seed phase', () => {
  const migration = read('supabase/migrations/20261222000033_hyrox_movements.sql')
  const seed = build().artifacts.find(row => row.label.endsWith('010_exercise_definitions.sql'))!.contents
  const patch = migration.slice(migration.indexOf('do $movements$'))
  expect(patch).toContain('Supported Calf Raise')
  expect(patch).toMatch(/two dumbbells.*dead stop/i)
  expect(seed).toContain(patch)
  expect(seed).toContain('expected 141')
  expect(seed).not.toContain('create or replace view')
})

it('retains the security-invoker boundary and restores its original query on rollback', () => {
  const original = read('supabase/migrations/20260921000000_catalog_domain.sql')
  const rollback = read('docs/backend/rollback/hyrox-movements.sql')
  const migration = read('supabase/migrations/20261222000033_hyrox_movements.sql')
  expect(rollback).toContain(original.slice(original.indexOf('create or replace view public.exercise_catalog'), original.indexOf('comment on view public.exercise_catalog')).trim())
  expect(migration).toContain('with (security_invoker = on)')
  for (const sql of [migration, rollback]) {
    expect(sql).not.toMatch(/\b(grant|revoke|truncate|security definer)\b/i)
    expect(sql).not.toMatch(/(?:update|delete from|insert into) public\.(?!exercise_definitions|exercise_muscle_groups)/i)
  }
})
