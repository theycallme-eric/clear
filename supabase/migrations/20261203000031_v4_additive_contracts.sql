-- TASK-002 (REQ-002; AC-V4-002-01 … 04) — the V4 additive, versioned contracts.
--
-- Spec: docs/specs/V4_ADDITIVE_CONTRACTS.md. Progress record:
-- docs/journal/workout-v4-20261203/TASK-002.md.
--
-- Every V4 schema change lands here first, so later tasks consume it without a
-- migration of their own (TASK-012 may add the one call that writes prepared
-- context). Nothing here is emitted by any producer yet: generation, Review and
-- the save paths keep writing exactly what they wrote before, and every new
-- column stays NULL until a later task writes it.
--
-- Additive only:
--
--   * New nullable jsonb columns with no default — every existing row reads
--     NULL, which each reader treats as the legacy shape. No existing column,
--     enum value or row is changed, backfilled or deleted: old RPE, units,
--     goals, absent effort and distance values stay exactly as stored.
--   * Two new enum types and one new table; no existing type gains a value
--     (an old client parses enums strictly, so a new value would make its rows
--     unreadable on rollback).
--   * `insert_prescription` and `persist_session` are restated in full with one
--     more column each, because `create or replace function` has no smaller
--     unit. A payload without the new keys stores exactly what it stored
--     before. `session_snapshot` and the `session_as_*` reconstructions build
--     rows with `to_jsonb(...)`, so the new columns reach every reader without
--     a reader change, and an old client's non-strict row schemas drop them.
--   * `complete_setup` is a new function beside `complete_onboarding`, which is
--     untouched: an old client keeps its five-answer commit.
--
-- Each jsonb CHECK mirrors its zod schema in src/state/schemas.ts (shape, not
-- cross-row consistency), using CASE rather than AND so no cast is reached
-- before its type test.
--
-- NOT APPLIED to any hosted project by this file. Applying it to the disposable
-- test backend and later to the live project is a separate, explicit step.

-- ===========================================================================
-- 1. Vocabularies
-- ===========================================================================

do $$
begin
  -- What a prepared training-context record describes: one comparable
  -- movement/equipment context, or the user's compact dated multi-session
  -- summary.
  if not exists (select 1 from pg_type where typname = 'training_context_kind') then
    create type public.training_context_kind as enum ('movement', 'session_summary');
  end if;

  -- Where its derivation stands. Only `ready` carries a usable result;
  -- `pending`, `failed` and `invalidated` never authorise a new increase.
  if not exists (select 1 from pg_type where typname = 'training_context_status') then
    create type public.training_context_status as enum (
      'pending', 'ready', 'failed', 'invalidated'
    );
  end if;
end
$$;

comment on type public.training_context_kind is
  'REQ-011/REQ-002: a prepared context record is one comparable movement '
  'context or the compact dated multi-session summary.';

comment on type public.training_context_status is
  'REQ-011/REQ-002: pending, ready, failed or invalidated. Only ready carries '
  'a usable derived result; the others fall back to a still-valid reference '
  'or ordinary defaults.';

-- ===========================================================================
-- 2. workout_sessions.request_meaning — program / input / policy meaning
-- ===========================================================================

alter table public.workout_sessions
  add column if not exists request_meaning jsonb;

comment on column public.workout_sessions.request_meaning is
  'REQ-002: what the request meant (requestMeaningSchema v1) — the resolved '
  'program and its provenance, explicit Recovery, the conditioning-only '
  'Intensity meaning and the composition policy version. NULL is a legacy '
  'session: goal_preset and requested_intensity keep their original meaning.';

do $$
begin
  if not exists (
    select 1
    from pg_constraint c
    join pg_class t     on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'workout_sessions'
      and c.conname = 'workout_sessions_request_meaning_shape'
  ) then
    alter table public.workout_sessions
      add constraint workout_sessions_request_meaning_shape
      check (
        request_meaning is null
        or case
          when jsonb_typeof(request_meaning) <> 'object' then false
          when not (request_meaning ?& array[
            'version', 'program', 'program_source', 'recovery',
            'intensity_meaning', 'policy_version'
          ]) then false
          when request_meaning - array[
            'version', 'program', 'program_source', 'recovery',
            'intensity_meaning', 'policy_version'
          ] <> '{}'::jsonb then false
          when request_meaning -> 'version' <> '1'::jsonb then false
          when request_meaning -> 'program' <> '"balanced"'::jsonb then false
          when request_meaning -> 'program_source' not in ('"default"'::jsonb, '"profile"'::jsonb)
            then false
          when jsonb_typeof(request_meaning -> 'recovery') <> 'boolean' then false
          when request_meaning -> 'intensity_meaning' <> '"conditioning_demand"'::jsonb then false
          when jsonb_typeof(request_meaning -> 'policy_version') <> 'string' then false
          else (request_meaning ->> 'policy_version') ~ '\S'
        end
      );
  end if;
end
$$;

-- ===========================================================================
-- 3. workout_sections.preparation_guide — the saved Warm-up / Cooldown guide
-- ===========================================================================

alter table public.workout_sections
  add column if not exists preparation_guide jsonb;

comment on column public.workout_sections.preparation_guide is
  'REQ-002/REQ-016: the saved preparation guide (preparationGuideSchema v1) — '
  'the section''s own title, an approximate total duration, ordered catalog '
  'movement references and an optional linked anchor rehearsal. NULL is a '
  'structured section (every section written before V4), read as before.';

do $$
begin
  if not exists (
    select 1
    from pg_constraint c
    join pg_class t     on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'workout_sections'
      and c.conname = 'workout_sections_preparation_guide_shape'
  ) then
    alter table public.workout_sections
      add constraint workout_sections_preparation_guide_shape
      check (
        preparation_guide is null
        or case
          -- A guide belongs to a Warm-up or a Cooldown, and to nothing else.
          when section_type not in ('warmup', 'cooldown') then false
          when jsonb_typeof(preparation_guide) <> 'object' then false
          when not (preparation_guide ?& array[
            'version', 'title', 'approx_duration_mins', 'movements', 'anchor_rehearsal'
          ]) then false
          when preparation_guide - array[
            'version', 'title', 'approx_duration_mins', 'movements', 'anchor_rehearsal'
          ] <> '{}'::jsonb then false
          when preparation_guide -> 'version' <> '1'::jsonb then false
          -- The section's stable label, never a generated title.
          when preparation_guide -> 'title' <> (
            case section_type when 'warmup' then '"Warm-up"'::jsonb else '"Cooldown"'::jsonb end
          ) then false
          when jsonb_typeof(preparation_guide -> 'approx_duration_mins') <> 'number' then false
          when (preparation_guide ->> 'approx_duration_mins')::numeric <= 0
            or (preparation_guide ->> 'approx_duration_mins')::numeric > 9007199254740991
            or (preparation_guide ->> 'approx_duration_mins')::numeric % 1 <> 0 then false
          -- Ordered catalog references: at least one, each exactly
          -- { exercise_id, equipment }, both non-blank strings.
          when jsonb_typeof(preparation_guide -> 'movements') <> 'array' then false
          when jsonb_array_length(preparation_guide -> 'movements') < 1 then false
          when jsonb_path_exists(preparation_guide -> 'movements',
            '$[*] ? (@.type() != "object")') then false
          when jsonb_path_exists(preparation_guide -> 'movements',
            '$[*].keyvalue() ? (@.key != "exercise_id" && @.key != "equipment")') then false
          when jsonb_path_exists(preparation_guide -> 'movements',
            '$[*] ? (!(exists(@.exercise_id)) || !(exists(@.equipment)))') then false
          when jsonb_path_exists(preparation_guide -> 'movements',
            '$[*] ? (@.exercise_id.type() != "string" || @.equipment.type() != "string")') then false
          when jsonb_path_exists(preparation_guide -> 'movements',
            '$[*] ? (!(@.exercise_id like_regex "\\S") || !(@.equipment like_regex "\\S"))') then false
          -- The rehearsal of the actual anchor, linked by its identity, or null.
          when jsonb_typeof(preparation_guide -> 'anchor_rehearsal') = 'null' then true
          when jsonb_typeof(preparation_guide -> 'anchor_rehearsal') <> 'object' then false
          when not (preparation_guide -> 'anchor_rehearsal' ?& array['exercise_id', 'equipment'])
            then false
          when (preparation_guide -> 'anchor_rehearsal') - array['exercise_id', 'equipment']
            <> '{}'::jsonb then false
          when jsonb_typeof(preparation_guide #> '{anchor_rehearsal,exercise_id}') <> 'string'
            or jsonb_typeof(preparation_guide #> '{anchor_rehearsal,equipment}') <> 'string'
            then false
          else (preparation_guide #>> '{anchor_rehearsal,exercise_id}') ~ '\S'
            and (preparation_guide #>> '{anchor_rehearsal,equipment}') ~ '\S'
        end
      );
  end if;
end
$$;

-- ===========================================================================
-- 4. workout_exercises.load_range — the optional conditioning load range
-- ===========================================================================
--
-- Two weights are never hidden in the scalar `load_value`, and `target_min` /
-- `target_max` keep their reps/time meaning. A range is its own object, and a
-- prescription that carries one states no scalar load (`load_type` 'none',
-- `load_value` NULL) — so a client that cannot read ranges shows no number
-- rather than a midpoint, and the actual stays one optional logged weight.

alter table public.workout_exercises
  add column if not exists load_range jsonb;

comment on column public.workout_exercises.load_range is
  'REQ-002/REQ-015: the optional suggested conditioning load range '
  '(loadRangeSchema v1) — finite lower <= upper, unit, per-hand meaning and '
  'source/policy version. Guidance, never a performed weight. NULL is no '
  'range (every prescription written before V4).';

do $$
begin
  if not exists (
    select 1
    from pg_constraint c
    join pg_class t     on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'workout_exercises'
      and c.conname = 'workout_exercises_load_range_shape'
  ) then
    alter table public.workout_exercises
      add constraint workout_exercises_load_range_shape
      check (
        load_range is null
        or case
          when jsonb_typeof(load_range) <> 'object' then false
          when not (load_range ?& array[
            'version', 'lower', 'upper', 'unit', 'per_hand', 'source_version'
          ]) then false
          when load_range - array[
            'version', 'lower', 'upper', 'unit', 'per_hand', 'source_version'
          ] <> '{}'::jsonb then false
          when load_range -> 'version' <> '1'::jsonb then false
          when jsonb_typeof(load_range -> 'lower') <> 'number'
            or jsonb_typeof(load_range -> 'upper') <> 'number' then false
          when (load_range ->> 'lower')::numeric <= 0 then false
          when (load_range ->> 'lower')::numeric > (load_range ->> 'upper')::numeric then false
          when load_range -> 'unit' not in ('"lb"'::jsonb, '"kg"'::jsonb) then false
          when jsonb_typeof(load_range -> 'per_hand') <> 'boolean' then false
          when jsonb_typeof(load_range -> 'source_version') <> 'string' then false
          else (load_range ->> 'source_version') ~ '\S'
        end
      );
  end if;

  if not exists (
    select 1
    from pg_constraint c
    join pg_class t     on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'workout_exercises'
      and c.conname = 'workout_exercises_load_range_states_no_scalar'
  ) then
    alter table public.workout_exercises
      add constraint workout_exercises_load_range_states_no_scalar
      check (load_range is null or (load_type = 'none' and load_value is null));
  end if;
end
$$;

-- ===========================================================================
-- 5. workout_exercises.load_recommendation — accepted-recommendation provenance
-- ===========================================================================
--
-- The accepted target itself stays the prescription's own scalar
-- (`load_type` 'absolute', `load_value`): one number, read by every existing
-- reader. This object records where it came from — the advisory decision
-- (rule version, kind, suggested load, evidence identity/revision or digest)
-- and whether the athlete accepted the suggestion or overrode it.

alter table public.workout_exercises
  add column if not exists load_recommendation jsonb;

comment on column public.workout_exercises.load_recommendation is
  'REQ-002/REQ-014: accepted-recommendation provenance '
  '(loadRecommendationSchema v1) — rule version, evidence identity and '
  'revision or digest, decision, and the accepted or overridden target. NULL '
  'is no recorded recommendation (every prescription written before V4).';

do $$
begin
  if not exists (
    select 1
    from pg_constraint c
    join pg_class t     on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'workout_exercises'
      and c.conname = 'workout_exercises_load_recommendation_shape'
  ) then
    alter table public.workout_exercises
      add constraint workout_exercises_load_recommendation_shape
      check (
        load_recommendation is null
        or case
          when jsonb_typeof(load_recommendation) <> 'object' then false
          when not (load_recommendation ?& array['version', 'decision', 'accepted']) then false
          when load_recommendation - array['version', 'decision', 'accepted'] <> '{}'::jsonb
            then false
          when load_recommendation -> 'version' <> '1'::jsonb then false
          -- The decision.
          when jsonb_typeof(load_recommendation -> 'decision') <> 'object' then false
          when not (load_recommendation -> 'decision'
            ?& array['rule_version', 'kind', 'suggested', 'evidence']) then false
          when (load_recommendation -> 'decision')
            - array['rule_version', 'kind', 'suggested', 'evidence'] <> '{}'::jsonb then false
          when jsonb_typeof(load_recommendation #> '{decision,rule_version}') <> 'string' then false
          when not ((load_recommendation #>> '{decision,rule_version}') ~ '\S') then false
          when load_recommendation #> '{decision,kind}' not in (
            '"increase"'::jsonb, '"hold"'::jsonb, '"decrease"'::jsonb,
            '"recognized_higher_actual"'::jsonb, '"none"'::jsonb
          ) then false
          -- `none` suggests nothing; every other kind names its load.
          when (load_recommendation #> '{decision,kind}' = '"none"'::jsonb)
            <> (jsonb_typeof(load_recommendation #> '{decision,suggested}') = 'null') then false
          -- The evidence identity: its context and a revision, a digest or both.
          when jsonb_typeof(load_recommendation #> '{decision,evidence}') <> 'object' then false
          when not (load_recommendation #> '{decision,evidence}'
            ?& array['context_key', 'source_revision', 'digest']) then false
          when (load_recommendation #> '{decision,evidence}')
            - array['context_key', 'source_revision', 'digest'] <> '{}'::jsonb then false
          when jsonb_typeof(load_recommendation #> '{decision,evidence,context_key}') <> 'string'
            then false
          when not ((load_recommendation #>> '{decision,evidence,context_key}') ~ '\S') then false
          when jsonb_typeof(load_recommendation #> '{decision,evidence,source_revision}')
            not in ('null', 'number') then false
          when jsonb_typeof(load_recommendation #> '{decision,evidence,digest}')
            not in ('null', 'string') then false
          when jsonb_typeof(load_recommendation #> '{decision,evidence,source_revision}') = 'null'
            and jsonb_typeof(load_recommendation #> '{decision,evidence,digest}') = 'null'
            then false
          when jsonb_typeof(load_recommendation #> '{decision,evidence,source_revision}') = 'number'
            and (
              (load_recommendation #>> '{decision,evidence,source_revision}')::numeric < 0
              or (load_recommendation #>> '{decision,evidence,source_revision}')::numeric
                > 9007199254740991
              or (load_recommendation #>> '{decision,evidence,source_revision}')::numeric % 1 <> 0
            ) then false
          when jsonb_typeof(load_recommendation #> '{decision,evidence,digest}') = 'string'
            and not ((load_recommendation #>> '{decision,evidence,digest}') ~ '^[0-9a-f]{64}$')
            then false
          -- What was accepted: nothing, or the suggestion or an override, as
          -- one load.
          when jsonb_typeof(load_recommendation -> 'accepted') = 'null' then true
          when jsonb_typeof(load_recommendation -> 'accepted') <> 'object' then false
          when not (load_recommendation -> 'accepted' ?& array['source', 'load']) then false
          when (load_recommendation -> 'accepted') - array['source', 'load'] <> '{}'::jsonb
            then false
          when load_recommendation #> '{accepted,source}'
            not in ('"suggestion"'::jsonb, '"override"'::jsonb) then false
          -- Accepting the suggestion accepts exactly the suggested load.
          when load_recommendation #> '{accepted,source}' = '"suggestion"'::jsonb
            and load_recommendation #> '{accepted,load}'
              is distinct from load_recommendation #> '{decision,suggested}' then false
          else true
        end
      );
  end if;

  -- The two load objects inside it — `decision.suggested` and
  -- `accepted.load` — have one shape: { value > 0, unit, per_hand }.
  if not exists (
    select 1
    from pg_constraint c
    join pg_class t     on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'workout_exercises'
      and c.conname = 'workout_exercises_load_recommendation_loads'
  ) then
    alter table public.workout_exercises
      add constraint workout_exercises_load_recommendation_loads
      check (
        load_recommendation is null
        or case
          -- Not an object: the shape constraint refuses it.
          when jsonb_typeof(load_recommendation) <> 'object' then true
          else (case
            when jsonb_typeof(load_recommendation #> '{decision,suggested}') is null then true
            when jsonb_typeof(load_recommendation #> '{decision,suggested}') = 'null' then true
            when jsonb_typeof(load_recommendation #> '{decision,suggested}') <> 'object' then false
            when not (load_recommendation #> '{decision,suggested}' ?& array['value', 'unit', 'per_hand']) then false
            when (load_recommendation #> '{decision,suggested}') - array['value', 'unit', 'per_hand'] <> '{}'::jsonb then false
            when jsonb_typeof(load_recommendation #> '{decision,suggested}' -> 'value') <> 'number' then false
            when (load_recommendation #> '{decision,suggested}' ->> 'value')::numeric <= 0 then false
            when load_recommendation #> '{decision,suggested}' -> 'unit' not in ('"lb"'::jsonb, '"kg"'::jsonb) then false
            else jsonb_typeof(load_recommendation #> '{decision,suggested}' -> 'per_hand') in ('boolean', 'null')
          end)
          and (case
            when jsonb_typeof(load_recommendation #> '{accepted,load}') is null then true
            when jsonb_typeof(load_recommendation #> '{accepted,load}') = 'null' then true
            when jsonb_typeof(load_recommendation #> '{accepted,load}') <> 'object' then false
            when not (load_recommendation #> '{accepted,load}' ?& array['value', 'unit', 'per_hand']) then false
            when (load_recommendation #> '{accepted,load}') - array['value', 'unit', 'per_hand'] <> '{}'::jsonb then false
            when jsonb_typeof(load_recommendation #> '{accepted,load}' -> 'value') <> 'number' then false
            when (load_recommendation #> '{accepted,load}' ->> 'value')::numeric <= 0 then false
            when load_recommendation #> '{accepted,load}' -> 'unit' not in ('"lb"'::jsonb, '"kg"'::jsonb) then false
            else jsonb_typeof(load_recommendation #> '{accepted,load}' -> 'per_hand') in ('boolean', 'null')
          end)
        end
      );
  end if;

  -- An accepted target is the prescription's own scalar: the row states it as
  -- an absolute load of exactly that value.
  if not exists (
    select 1
    from pg_constraint c
    join pg_class t     on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'workout_exercises'
      and c.conname = 'workout_exercises_load_recommendation_matches_target'
  ) then
    alter table public.workout_exercises
      add constraint workout_exercises_load_recommendation_matches_target
      check (
        load_recommendation is null
        or case
          when jsonb_typeof(load_recommendation) <> 'object' then true
          when jsonb_typeof(load_recommendation #> '{accepted,load,value}') is distinct from 'number'
            then true
          else load_type = 'absolute'
            and load_value = (load_recommendation #>> '{accepted,load,value}')::numeric
        end
      );
  end if;
end
$$;

-- ===========================================================================
-- 6. profiles.program_defaults_version — setup defaults provenance
-- ===========================================================================

alter table public.profiles
  add column if not exists program_defaults_version text;

comment on column public.profiles.program_defaults_version is
  'REQ-002/REQ-003: the setup defaults version that supplied goal_preset and '
  'enabled_sections when the equipment-centred setup committed them. NULL is '
  'a profile whose values were answered in the legacy interview (or never '
  'set). Experience is never defaulted: complete_setup leaves it untouched.';

do $$
begin
  if not exists (
    select 1
    from pg_constraint c
    join pg_class t     on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'profiles'
      and c.conname = 'profiles_program_defaults_version_not_blank'
  ) then
    alter table public.profiles
      add constraint profiles_program_defaults_version_not_blank
      check (program_defaults_version is null or program_defaults_version ~ '\S');
  end if;
end
$$;

-- ===========================================================================
-- 7. training_contexts — user-scoped prepared training context
-- ===========================================================================
--
-- A reproducible derivative of confirmed observations and accepted
-- prescriptions, never a second history. Raw observations stay authoritative
-- and keep migrations 27/28's semantics: the evidence identity names the
-- observation revisions (`exercise_set_logs.mutation_revision`) it was derived
-- from through `source_revision` and `evidence_digest`. No raw-observation
-- writer is added. `payload` is versioned in src/state/schemas.ts and read per
-- `kind`; a record that is not `ready` carries no usable decision.

create table if not exists public.training_contexts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,

  kind public.training_context_kind not null,
  -- Stable identity of the comparable context within this user's records.
  context_key text not null,
  -- The movement context's identity, for a bounded lookup; NULL on the summary.
  exercise_id text references public.exercise_definitions (id) on delete cascade,
  equipment_used text,

  -- The advisory/derivation policy version the record was (or will be)
  -- computed under.
  policy_version text not null,
  status public.training_context_status not null default 'pending',
  -- Monotonic per record: an idempotent write carries the revision of the
  -- evidence it was computed from and never moves it backwards.
  source_revision bigint not null default 0,
  -- SHA-256 hex over the contributing observation identities and revisions.
  evidence_digest text,
  payload jsonb,
  error_code text,

  requested_at timestamptz not null default now(),
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint training_contexts_key_unique_per_user unique (user_id, context_key),
  constraint training_contexts_context_key_not_blank check (context_key ~ '\S'),
  constraint training_contexts_policy_version_not_blank check (policy_version ~ '\S'),
  constraint training_contexts_source_revision_safe check (
    source_revision >= 0 and source_revision <= 9007199254740991),
  constraint training_contexts_kind_identity check (
    (kind = 'movement' and exercise_id is not null
      and equipment_used is not null and equipment_used ~ '\S')
    or (kind = 'session_summary' and exercise_id is null and equipment_used is null)),
  constraint training_contexts_digest_shape check (
    evidence_digest is null or evidence_digest ~ '^[0-9a-f]{64}$'),
  constraint training_contexts_payload_object check (
    payload is null or jsonb_typeof(payload) = 'object'),
  constraint training_contexts_ready_has_result check (
    status <> 'ready' or (payload is not null and processed_at is not null)),
  constraint training_contexts_failed_has_code check (
    status <> 'failed' or (error_code is not null and error_code ~ '\S'))
);

comment on table public.training_contexts is
  'REQ-011/REQ-002: user-scoped prepared training context — one record per '
  'comparable movement context plus one compact dated multi-session summary. '
  'A reproducible derivative of confirmed observations; never edited history.';

create index if not exists training_contexts_user_movement_idx
  on public.training_contexts (user_id, exercise_id, equipment_used);

drop trigger if exists training_contexts_set_updated_at on public.training_contexts;
create trigger training_contexts_set_updated_at
  before update on public.training_contexts
  for each row execute function public.set_updated_at();

alter table public.training_contexts enable row level security;

drop policy if exists training_contexts_select_own on public.training_contexts;
create policy training_contexts_select_own on public.training_contexts
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists training_contexts_insert_own on public.training_contexts;
create policy training_contexts_insert_own on public.training_contexts
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists training_contexts_update_own on public.training_contexts;
create policy training_contexts_update_own on public.training_contexts
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- A refresh that finds no supporting evidence left removes its record, as
-- load_anchors' recomputation does.
drop policy if exists training_contexts_delete_own on public.training_contexts;
create policy training_contexts_delete_own on public.training_contexts
  for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.training_contexts from public, anon, authenticated;
grant select, insert, update, delete on public.training_contexts to authenticated;
grant all on public.training_contexts to service_role;

-- ===========================================================================
-- 8. insert_prescription() writes the range and the provenance
-- ===========================================================================
--
-- Unchanged from 20260921000006 except the two new columns. Absent and JSON
-- null are both SQL NULL; an object is stored as sent, never derived.

create or replace function public.insert_prescription(
  p_block_id uuid,
  p_order_index integer,
  p_slot_id uuid,
  p_replaces_id uuid,
  p_origin public.prescription_origin,
  p_prescription jsonb
) returns uuid
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_sequence integer[] := null;
  v_id       uuid;
begin
  if jsonb_typeof(p_prescription -> 'target_sequence') = 'array' then
    select array_agg(entry::integer order by ordinality)
      into v_sequence
      from jsonb_array_elements_text(p_prescription -> 'target_sequence')
           with ordinality as elements (entry, ordinality);
  end if;

  insert into public.workout_exercises (
    block_id, exercise_id, order_index,
    modality, sets, target_kind,
    target_value, target_min, target_max, target_sequence,
    per_side, distance_unit, rest_seconds, tempo,
    load_type, load_value,
    equipment_used, is_interval_exercise,
    slot_id, replaces_id, origin,
    load_range, load_recommendation
  ) values (
    p_block_id,
    p_prescription ->> 'exercise_id',
    p_order_index,
    (p_prescription ->> 'modality')::public.prescription_modality,
    (p_prescription ->> 'sets')::integer,
    (p_prescription ->> 'target_kind')::public.target_kind,
    (p_prescription ->> 'target_value')::integer,
    (p_prescription ->> 'target_min')::integer,
    (p_prescription ->> 'target_max')::integer,
    v_sequence,
    coalesce((p_prescription ->> 'per_side')::boolean, false),
    (p_prescription ->> 'distance_unit')::public.distance_unit,
    (p_prescription ->> 'rest_seconds')::integer,
    p_prescription ->> 'tempo',
    (p_prescription ->> 'load_type')::public.load_guidance,
    (p_prescription ->> 'load_value')::numeric,
    p_prescription ->> 'equipment',
    coalesce((p_prescription ->> 'is_interval_exercise')::boolean, false),
    p_slot_id,
    p_replaces_id,
    p_origin,
    nullif(p_prescription -> 'load_range', 'null'::jsonb),
    nullif(p_prescription -> 'load_recommendation', 'null'::jsonb)
  )
  returning id into v_id;

  return v_id;
end
$$;

comment on function public.insert_prescription(
  uuid, integer, uuid, uuid, public.prescription_origin, jsonb) is
  'The one place a prescription becomes a workout_exercises row (SES-01a), '
  'including its optional V4 load range and accepted-recommendation '
  'provenance (REQ-002), each stored as sent or NULL.';

revoke all on function public.insert_prescription(
  uuid, integer, uuid, uuid, public.prescription_origin, jsonb) from public, anon;
grant execute on function public.insert_prescription(
  uuid, integer, uuid, uuid, public.prescription_origin, jsonb)
  to authenticated, service_role;

-- ===========================================================================
-- 9. persist_session() writes the request meaning and the saved guide
-- ===========================================================================
--
-- Unchanged from 20261021000025 except the session's `request_meaning` and
-- each section's `preparation_guide`. A guide section carries no blocks, so its
-- block loop has nothing to write. Restated in full because
-- `create or replace function` has no smaller unit.

create or replace function public.persist_session(
  p_user_id uuid,
  p_session jsonb
) returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_workout    jsonb := p_session -> 'workout';
  v_session_id uuid;
  v_section_id uuid;
  v_block_id   uuid;
  v_section    jsonb;
  v_block      jsonb;
  v_exercise   jsonb;
  v_section_index  integer := 0;
  v_block_index    integer;
  v_exercise_index integer;
begin
  if jsonb_typeof(v_workout -> 'sections') <> 'array' then
    raise exception 'persist_session: the payload carries no workout sections'
      using errcode = 'PT422';
  end if;

  insert into public.workout_sessions (
    user_id, location_id, date,
    title, overview, session_focus, goal_preset,
    requested_duration_mins, effective_duration_target_mins,
    computed_duration_mins,
    requested_intensity, effective_intensity, adjustment_reason,
    generation_notes, prompt_version, contract_version,
    is_deload,
    request_meaning
  ) values (
    p_user_id,
    (p_session ->> 'location_id')::uuid,
    (p_session ->> 'date')::date,
    v_workout ->> 'title',
    v_workout ->> 'overview',
    (p_session ->> 'session_focus')::public.session_focus,
    (p_session ->> 'goal_preset')::public.goal_preset,
    (p_session ->> 'requested_duration_mins')::integer,
    (p_session ->> 'effective_duration_target_mins')::integer,
    (p_session ->> 'computed_duration_mins')::integer,
    (p_session ->> 'requested_intensity')::integer,
    (p_session ->> 'effective_intensity')::integer,
    p_session ->> 'adjustment_reason',
    p_session ->> 'generation_notes',
    p_session ->> 'prompt_version',
    p_session ->> 'contract_version',
    coalesce((p_session ->> 'is_deload')::boolean, false),
    -- Absent and JSON null are both a legacy session: SQL NULL.
    nullif(p_session -> 'request_meaning', 'null'::jsonb)
  )
  returning id into v_session_id;

  for v_section in select value from jsonb_array_elements(v_workout -> 'sections')
  loop
    insert into public.workout_sections (
      session_id, section_type, order_index, section_title, section_notes,
      preparation_guide
    ) values (
      v_session_id,
      (v_section ->> 'section_type')::public.section_type,
      v_section_index,
      v_section ->> 'section_title',
      v_section ->> 'section_notes',
      -- Absent and JSON null are both a structured section: SQL NULL.
      nullif(v_section -> 'preparation_guide', 'null'::jsonb)
    )
    returning id into v_section_id;

    v_block_index := 0;

    for v_block in select value from jsonb_array_elements(v_section -> 'blocks')
    loop
      insert into public.workout_blocks (
        section_id, order_index,
        structure_type, rounds, timer_type, timer_seconds,
        round_rest_seconds, rep_scheme, block_notes,
        ladder_timing
      ) values (
        v_section_id,
        v_block_index,
        (v_block ->> 'structure_type')::public.structure_type,
        (v_block ->> 'rounds')::integer,
        coalesce((v_block ->> 'timer_type')::public.timer_contract, 'none'),
        (v_block ->> 'timer_seconds')::integer,
        (v_block ->> 'round_rest_seconds')::integer,
        coalesce((v_block ->> 'rep_scheme')::public.rep_scheme, 'fixed'),
        v_block ->> 'block_notes',
        -- Absent and JSON null are both "no explicit timing": SQL NULL. A
        -- timing object is stored as sent, never defaulted or derived.
        nullif(v_block -> 'ladder_timing', 'null'::jsonb)
      )
      returning id into v_block_id;

      v_exercise_index := 0;

      for v_exercise in select value from jsonb_array_elements(v_block -> 'exercises')
      loop
        -- A fresh slot per prescription. The slot is what a later revision
        -- carries forward, so it is minted once, here, at acceptance.
        perform public.insert_prescription(
          v_block_id, v_exercise_index, gen_random_uuid(), null,
          'generated', v_exercise);

        v_exercise_index := v_exercise_index + 1;
      end loop;

      v_block_index := v_block_index + 1;
    end loop;

    v_section_index := v_section_index + 1;
  end loop;

  return public.session_snapshot(v_session_id);
end
$$;

comment on function public.persist_session(uuid, jsonb) is
  'Accepts a generated workout in one transaction (SES-01a §5), tagging the '
  'session as a deload when the payload says the user applied one (OVR-04 §4), '
  'storing each block''s explicit ladder timing (REQ-018) and, when present, '
  'the request meaning and each section''s saved preparation guide (REQ-002). '
  'Returns session_snapshot(id) — the structure as it was stored.';

revoke all on function public.persist_session(uuid, jsonb) from public, anon;
grant execute on function public.persist_session(uuid, jsonb)
  to authenticated, service_role;

-- ===========================================================================
-- 10. complete_setup() — the equipment-centred onboarding commit
-- ===========================================================================
--
-- The V4 setup asks for equipment only (REQ-003). Its commit is
-- `complete_onboarding`'s, with three differences, in one transaction:
--
--   * **No Experience.** There is no Experience argument, and the column is
--     never written: a new user's stays NULL ("not answered") and nothing is
--     fabricated.
--   * **Default provenance.** Goal and sections are the setup defaults the
--     client names by `p_defaults_version`, stamped in
--     `profiles.program_defaults_version` so no reader mistakes them for
--     answers. For a profile already onboarded they are kept as stored, and
--     so is the stamp — a lost-response retry or a stray call never rewrites a
--     completed user's preferences.
--   * **No limitations step.** Existing constraints are read for the
--     viability check and otherwise left exactly as they are.
--
-- The viability refusal (SQLSTATE CLR11, DETAIL the failures as JSON) and the
-- location/equipment writes are `complete_onboarding`'s, unchanged.

create or replace function public.complete_setup(
  p_location_name text,
  p_location_tier public.equipment_tier,
  p_equipment text[],
  p_goal_preset public.goal_preset,
  p_sections public.section_type[],
  p_defaults_version text
) returns json
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id      uuid := (select auth.uid());
  v_name         text := btrim(p_location_name);
  v_onboarded_at timestamptz;
  v_goal         public.goal_preset;
  v_sections     public.section_type[];
  v_profile      public.profiles;
  v_location     public.locations;
  v_failures     jsonb;
begin
  if v_user_id is null then
    raise exception 'complete_setup requires an authenticated caller'
      using errcode = 'insufficient_privilege';
  end if;

  if v_name = '' or v_name is null then
    raise exception 'a location needs a name'
      using errcode = 'check_violation';
  end if;

  if coalesce(cardinality(p_sections), 0) = 0 then
    raise exception 'at least one section must be enabled'
      using errcode = 'check_violation';
  end if;

  if p_goal_preset is null then
    raise exception 'the setup defaults need a goal'
      using errcode = 'check_violation';
  end if;

  if p_defaults_version is null or not (p_defaults_version ~ '\S') then
    raise exception 'the setup defaults need a version'
      using errcode = 'check_violation';
  end if;

  select p.onboarded_at, p.goal_preset, p.enabled_sections
    into v_onboarded_at, v_goal, v_sections
    from public.profiles p
   where p.id = v_user_id;

  if not found then
    raise exception 'no profile row for the authenticated caller'
      using errcode = 'no_data_found';
  end if;

  -- A first setup applies the defaults; a completed profile keeps its own.
  if v_onboarded_at is null then
    v_goal     := p_goal_preset;
    v_sections := p_sections;
  end if;

  -- The program that will be stored, put to generation_viability with the
  -- equipment about to be written and every exclusion already in force.
  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'section',              v.section,
               'failure_class',        v.failure_class,
               'incompatible_choice',  v.incompatible_choice,
               'goals',                to_jsonb(v.goals),
               'focuses',              to_jsonb(v.focuses),
               'blocks_proposed_goal', v.blocks_proposed_goal
             )
             order by v.section nulls first, v.failure_class
           ),
           '[]'::jsonb
         )
    into v_failures
    from public.generation_viability(
           p_goal                => v_goal,
           p_enabled_sections    => v_sections,
           p_available_equipment => array(
             select btrim(item)
               from unnest(coalesce(p_equipment, '{}'::text[])) as item
              where btrim(item) <> ''
           ),
           p_excluded_exercises  => array(
             select uc.target_exercise_id
               from public.user_constraints uc
              where uc.user_id = v_user_id
                and uc.scope = 'exercise'
                and uc.action = 'exclude'
                and uc.persistence = 'persistent'
           ),
           p_excluded_patterns   => array(
             select uc.target_pattern
               from public.user_constraints uc
              where uc.user_id = v_user_id
                and uc.scope = 'movement_pattern'
                and uc.action = 'exclude'
                and uc.persistence = 'persistent'
           ),
           p_excluded_equipment  => array(
             select uc.target_equipment
               from public.user_constraints uc
              where uc.user_id = v_user_id
                and uc.scope = 'equipment'
                and uc.action = 'exclude'
                and uc.persistence = 'persistent'
           )
         ) as v;

  if jsonb_array_length(v_failures) > 0 then
    raise exception 'this onboarding configuration cannot generate a workout'
      using errcode = 'CLR11',
            detail  = v_failures::text;
  end if;

  update public.locations
     set is_default = false
   where user_id = v_user_id
     and is_default;

  insert into public.locations (user_id, name, tier, is_default)
  values (v_user_id, v_name, p_location_tier, true)
  on conflict (user_id, name) do update
    set tier       = excluded.tier,
        is_default = true
  returning * into v_location;

  delete from public.location_equipment
   where location_id = v_location.id;

  insert into public.location_equipment (location_id, equipment_id)
  select v_location.id, btrim(item)
    from unnest(coalesce(p_equipment, '{}'::text[])) as item
   where btrim(item) <> ''
  on conflict do nothing;

  -- Experience is not in this statement: it is neither answered nor invented.
  update public.profiles
     set goal_preset              = v_goal,
         enabled_sections         = v_sections,
         program_defaults_version = case
           when onboarded_at is null then p_defaults_version
           else program_defaults_version
         end,
         onboarded_at             = coalesce(onboarded_at, now())
   where id = v_user_id
  returning * into v_profile;

  if v_profile.id is null then
    raise exception 'no profile row for the authenticated caller'
      using errcode = 'no_data_found';
  end if;

  return json_build_object(
    'profile',  to_json(v_profile),
    'location', to_json(v_location)
  );
end;
$$;

comment on function public.complete_setup(
  text,
  public.equipment_tier,
  text[],
  public.goal_preset,
  public.section_type[],
  text
) is
  'REQ-002/REQ-003: the equipment-centred onboarding commit. Writes the place '
  'and its equipment, applies the named setup defaults to a first setup with '
  'their provenance, never writes Experience, and refuses a configuration '
  'generation_viability fails (SQLSTATE CLR11) before writing anything. '
  'SECURITY INVOKER, owner from auth.uid().';

revoke all on function public.complete_setup(
  text,
  public.equipment_tier,
  text[],
  public.goal_preset,
  public.section_type[],
  text
) from public, anon;

grant execute on function public.complete_setup(
  text,
  public.equipment_tier,
  text[],
  public.goal_preset,
  public.section_type[],
  text
) to authenticated, service_role;
