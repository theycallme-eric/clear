-- TASK-012 (REQ-011; AC-V4-011-01 … 05) — the prepared training context is
-- written in the same database call that saves the workout or confirms the
-- observation.
--
-- Progress record: docs/journal/workout-v4-20261203/TASK-012.md. Storage is
-- TASK-002's `training_contexts` (migration 31), unchanged.
--
-- The policy is not here. The app computes the records with TASK-011's
-- TypeScript engine before it saves (src/data/v4-prepared-context.ts) and sends
-- them inside the saving call; these functions only store them, in the same
-- transaction as the save, by owner-only RLS. There is no queue, scheduler,
-- trigger, notification, cron job or HTTP call: a save that commits carries its
-- refresh, and closing the tab right after it loses nothing.
--
-- Additive only — three new functions:
--
--   * `complete_session_with_context(uuid, integer, jsonb)` — exactly
--     `complete_session(uuid, integer)`, then the refresh, in one call.
--   * `mutate_set_observation_with_context(… eight …, jsonb)` — exactly
--     `mutate_set_observation(…)`, then the refresh when the observation's
--     session is already completed (a supported late actual), in one call.
--   * `apply_training_context_refresh(uuid, jsonb)` — the shared body. It runs
--     only inside one of the two saving calls (they set a transaction-local
--     marker naming the session); called on its own it refuses.
--
-- `complete_session(uuid, integer)` and `mutate_set_observation(…)` are not
-- touched: their definitions, grants and every existing caller stay exactly as
-- they were, and an older client keeps saving without a refresh. No table,
-- column, type, enum value, policy or grant on an existing object changes; no
-- existing row is updated or deleted outside the new functions' own writes to
-- `training_contexts`.
--
-- What a refresh does (the document is `trainingContextRefreshSchema` in
-- src/state/v4-prepared-context.ts):
--
--   * **Only a completed session** is evidence, so only a completed saving
--     session is refreshed; anything else is skipped.
--   * **Identity before trust.** `observations` names the saving session's
--     confirmed set logs (id and migration 28 `mutation_revision`) the records
--     were computed from. They are compared with the rows this transaction
--     holds after its own write. If they differ — a correction, clear or late
--     set landed under the computation — nothing computed is stored: the
--     affected records become `invalidated` (new ones `pending`), so no
--     consumer reads a number the evidence no longer supports.
--   * **Idempotent.** A record identical to the stored ready one (same policy
--     version, evidence digest and payload) changes nothing — a retried or
--     replayed save moves no revision and repeats no increment. Otherwise the
--     record becomes `ready` with `source_revision` one higher, stamped into
--     its decision's evidence identity; it never moves backwards: each record
--     names the stored revision it was computed against (`base_revision`),
--     and if another save stored it in the meantime it is invalidated rather
--     than overwritten by the older reading.
--   * **Never at the save's expense.** Every refresh write runs in its own
--     subtransaction. If it fails, or the app could not compute a refresh
--     (`status: 'failed'`), the save still commits and the affected records
--     (the session's movements and the summary) are marked `failed`.

-- ===========================================================================
-- 1. apply_training_context_refresh() — the body both saving calls share
-- ===========================================================================

create or replace function public.apply_training_context_refresh(
  p_session_id uuid,
  p_refresh jsonb
) returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_user       uuid := auth.uid();
  v_session    public.workout_sessions;
  v_status     text;
  v_code       text;
  v_current    jsonb;
  v_basis      jsonb;
  v_stale      boolean := false;
  v_record     jsonb;
  v_row        public.training_contexts;
  v_found      boolean;
  v_key        text;
  v_kind       public.training_context_kind;
  v_payload    jsonb;
  v_revision   bigint;
  v_keys       text[] := array[]::text[];
  v_written    integer := 0;
  v_unchanged  integer := 0;
  v_marked     integer := 0;
begin
  -- Only the saving calls set this marker, for this session, inside their own
  -- transaction. A refresh on its own would be an open-browser promise.
  if coalesce(current_setting('clear.training_context_saving_call', true), '') <> p_session_id::text then
    raise exception 'apply_training_context_refresh runs only inside the call that saves the workout or confirms the observation'
      using errcode = '42501';
  end if;

  if v_user is null then
    return jsonb_build_object('status', 'skipped', 'reason', 'anonymous');
  end if;

  -- RLS and the explicit owner both: another user's session reads as absent.
  select * into v_session
    from public.workout_sessions
    where id = p_session_id and user_id = v_user;
  if not found then
    return jsonb_build_object('status', 'skipped', 'reason', 'not_found');
  end if;
  if public.session_state(v_session.started_at, v_session.completed_at, v_session.abandoned_at) <> 'completed' then
    return jsonb_build_object('status', 'skipped', 'reason', 'not_completed');
  end if;
  if p_refresh is null or jsonb_typeof(p_refresh) <> 'object' then
    return jsonb_build_object('status', 'skipped', 'reason', 'no_refresh');
  end if;

  begin
    if (p_refresh ->> 'version') is distinct from '1'
      or (p_refresh ->> 'session_id') is distinct from p_session_id::text then
      raise exception 'training context refresh: unreadable document' using errcode = '22023';
    end if;
    v_status := p_refresh ->> 'status';

    if v_status = 'failed' then
      v_code := left(coalesce(nullif(btrim(p_refresh ->> 'error_code'), ''), 'refresh_failed'), 64);
      -- The app could not compute this refresh: the session's movements and
      -- the summary may now be out of date, so none of them stays ready.
      update public.training_contexts t
        set status = 'failed', error_code = v_code, requested_at = now()
        where t.user_id = v_user
          and (t.kind = 'session_summary'
            or exists (
              select 1
                from public.workout_exercises e
                join public.workout_blocks b on b.id = e.block_id
                join public.workout_sections s on s.id = b.section_id
                where s.session_id = p_session_id
                  and e.exercise_id = t.exercise_id
                  and e.equipment_used = t.equipment_used));
      get diagnostics v_marked = row_count;
      return jsonb_build_object('status', 'failed', 'error_code', v_code, 'marked', v_marked);
    end if;

    if v_status is distinct from 'computed'
      or jsonb_typeof(p_refresh -> 'records') is distinct from 'array'
      or jsonb_typeof(p_refresh -> 'observations') is distinct from 'array'
      or jsonb_array_length(p_refresh -> 'records') > 1000 then
      raise exception 'training context refresh: unreadable document' using errcode = '22023';
    end if;

    -- The saving session's confirmed observations as this transaction holds
    -- them, after its own write, beside the ones the records were computed from.
    select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'revision', l.mutation_revision) order by l.id), '[]'::jsonb)
      into v_current
      from public.exercise_set_logs l
      join public.workout_exercises e on e.id = l.workout_exercise_id
      join public.workout_blocks b on b.id = e.block_id
      join public.workout_sections s on s.id = b.section_id
      where s.session_id = p_session_id;
    select coalesce(jsonb_agg(jsonb_build_object('id', (o ->> 'id')::uuid, 'revision', (o ->> 'revision')::bigint)
        order by (o ->> 'id')::uuid), '[]'::jsonb)
      into v_basis
      from jsonb_array_elements(p_refresh -> 'observations') as o;
    v_stale := v_basis is distinct from v_current;

    for v_record in select value from jsonb_array_elements(p_refresh -> 'records')
    loop
      v_key := v_record ->> 'context_key';
      v_kind := (v_record ->> 'kind')::public.training_context_kind;
      v_payload := v_record -> 'payload';
      v_keys := v_keys || v_key;

      select * into v_row
        from public.training_contexts
        where user_id = v_user and context_key = v_key
        for update;
      v_found := found;

      if v_stale then
        -- Computed from observations that are no longer the confirmed ones:
        -- store nothing computed, and make sure nothing stale reads as ready.
        if v_found then
          update public.training_contexts
            set status = 'invalidated', error_code = null, requested_at = now()
            where id = v_row.id;
        else
          insert into public.training_contexts (
            user_id, kind, context_key, exercise_id, equipment_used, policy_version, status
          ) values (
            v_user, v_kind, v_key, v_record ->> 'exercise_id', v_record ->> 'equipment_used',
            v_record ->> 'policy_version', 'pending'
          );
        end if;
        v_marked := v_marked + 1;
        continue;
      end if;

      if v_found
        and v_row.status = 'ready'
        and v_row.policy_version = (v_record ->> 'policy_version')
        and v_row.evidence_digest is not distinct from (v_record ->> 'evidence_digest')
        and (v_row.payload #- '{decision,evidence,source_revision}')
          = (v_payload #- '{decision,evidence,source_revision}') then
        -- The same evidence under the same policy: a retry or a replay.
        v_unchanged := v_unchanged + 1;
        continue;
      end if;

      if v_found and v_row.source_revision <> coalesce((v_record ->> 'base_revision')::bigint, 0) then
        -- Another save stored this record after this refresh read it. Neither
        -- computation saw the other's evidence, so nothing older overwrites
        -- it: the record waits, invalidated, for the next save.
        update public.training_contexts
          set status = 'invalidated', error_code = null, requested_at = now()
          where id = v_row.id;
        v_marked := v_marked + 1;
        continue;
      end if;

      v_revision := case when v_found then v_row.source_revision + 1 else 1 end;
      if jsonb_typeof(v_payload -> 'decision') = 'object'
        and jsonb_typeof(v_payload -> 'decision' -> 'evidence') = 'object' then
        v_payload := jsonb_set(v_payload, '{decision,evidence,source_revision}', to_jsonb(v_revision));
      end if;

      if v_found then
        update public.training_contexts
          set kind = v_kind,
              exercise_id = v_record ->> 'exercise_id',
              equipment_used = v_record ->> 'equipment_used',
              policy_version = v_record ->> 'policy_version',
              status = 'ready',
              source_revision = v_revision,
              evidence_digest = v_record ->> 'evidence_digest',
              payload = v_payload,
              error_code = null,
              requested_at = now(),
              processed_at = now()
          where id = v_row.id;
      else
        insert into public.training_contexts (
          user_id, kind, context_key, exercise_id, equipment_used, policy_version,
          status, source_revision, evidence_digest, payload, error_code,
          requested_at, processed_at
        ) values (
          v_user, v_kind, v_key, v_record ->> 'exercise_id', v_record ->> 'equipment_used',
          v_record ->> 'policy_version',
          'ready', v_revision, v_record ->> 'evidence_digest', v_payload, null,
          now(), now()
        );
      end if;
      v_written := v_written + 1;
    end loop;

    if v_stale then
      -- Records of this session's movements the document did not name are
      -- just as unsupported now.
      update public.training_contexts t
        set status = 'invalidated', error_code = null, requested_at = now()
        where t.user_id = v_user
          and t.status = 'ready'
          and not (t.context_key = any(v_keys))
          and (t.kind = 'session_summary'
            or exists (
              select 1
                from public.workout_exercises e
                join public.workout_blocks b on b.id = e.block_id
                join public.workout_sections s on s.id = b.section_id
                where s.session_id = p_session_id
                  and e.exercise_id = t.exercise_id
                  and e.equipment_used = t.equipment_used));
      get diagnostics v_written = row_count;
      return jsonb_build_object('status', 'stale', 'marked', v_marked + v_written);
    end if;

    return jsonb_build_object('status', 'refreshed', 'written', v_written, 'unchanged', v_unchanged, 'marked', v_marked);
  exception when others then
    -- Everything this refresh wrote is rolled back to the block's start; the
    -- save before it stands. Record the failure where a consumer will see it.
    v_code := left('refresh_' || lower(sqlstate), 64);
    begin
      update public.training_contexts t
        set status = 'failed', error_code = v_code, requested_at = now()
        where t.user_id = v_user
          and (t.kind = 'session_summary'
            or exists (
              select 1
                from public.workout_exercises e
                join public.workout_blocks b on b.id = e.block_id
                join public.workout_sections s on s.id = b.section_id
                where s.session_id = p_session_id
                  and e.exercise_id = t.exercise_id
                  and e.equipment_used = t.equipment_used));
      get diagnostics v_marked = row_count;
    exception when others then
      v_marked := 0;
    end;
    return jsonb_build_object('status', 'failed', 'error_code', v_code, 'marked', v_marked);
  end;
end
$$;

comment on function public.apply_training_context_refresh(uuid, jsonb) is
  'TASK-012 (REQ-011): stores a prepared training context refresh computed by '
  'the app, inside the call that saves the workout or confirms the observation '
  '(it refuses to run otherwise). Owner-only by RLS; identity-checked against '
  'the saving session''s confirmed observations; idempotent; never fails the save.';

revoke all on function public.apply_training_context_refresh(uuid, jsonb) from public, anon;
grant execute on function public.apply_training_context_refresh(uuid, jsonb)
  to authenticated, service_role;

-- ===========================================================================
-- 2. complete_session_with_context() — the completion carries its refresh
-- ===========================================================================

create or replace function public.complete_session_with_context(
  p_session_id uuid,
  p_actual_duration_mins integer default null,
  p_training_context jsonb default null
) returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_result  jsonb;
  v_context jsonb;
begin
  -- The completion, exactly as `complete_session` answers it.
  v_result := public.complete_session(p_session_id, p_actual_duration_mins);

  -- A retried completion (its first answer lost) finds the session completed
  -- and stores the same refresh idempotently.
  if v_result ->> 'outcome' = 'completed'
    or (v_result ->> 'outcome' = 'invalid_transition' and v_result ->> 'state' = 'completed') then
    begin
      perform pg_catalog.set_config('clear.training_context_saving_call', p_session_id::text, true);
      v_context := public.apply_training_context_refresh(p_session_id, p_training_context);
      perform pg_catalog.set_config('clear.training_context_saving_call', '', true);
    exception when others then
      v_context := jsonb_build_object('status', 'failed', 'error_code', left('refresh_' || lower(sqlstate), 64));
    end;
  else
    v_context := jsonb_build_object('status', 'skipped', 'reason', 'not_completed');
  end if;

  return v_result || jsonb_build_object('training_context', v_context);
end
$$;

comment on function public.complete_session_with_context(uuid, integer, jsonb) is
  'TASK-012 (REQ-011): complete_session, then the prepared training context '
  'refresh the app computed for it, in one transaction. The completion never '
  'depends on the refresh; complete_session itself is unchanged.';

revoke all on function public.complete_session_with_context(uuid, integer, jsonb) from public, anon;
grant execute on function public.complete_session_with_context(uuid, integer, jsonb)
  to authenticated, service_role;

-- ===========================================================================
-- 3. mutate_set_observation_with_context() — a late actual carries its refresh
-- ===========================================================================

create or replace function public.mutate_set_observation_with_context(
  p_observation_id uuid,
  p_mutation_id uuid,
  p_revision bigint,
  p_expected_revision bigint,
  p_operation text,
  p_exercise_id uuid,
  p_set_number integer,
  p_values jsonb,
  p_training_context jsonb
) returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_result     jsonb;
  v_session_id uuid;
  v_context    jsonb;
begin
  -- The confirmed observation, exactly as `mutate_set_observation` answers it
  -- (its owner, order, receipt and active-state rules included).
  v_result := public.mutate_set_observation(
    p_observation_id, p_mutation_id, p_revision, p_expected_revision,
    p_operation, p_exercise_id, p_set_number, p_values);

  if v_result ->> 'outcome' in ('applied', 'replayed') then
    select s.session_id into v_session_id
      from public.workout_exercises e
      join public.workout_blocks b on b.id = e.block_id
      join public.workout_sections s on s.id = b.section_id
      where e.id = p_exercise_id;
  end if;

  if v_session_id is null then
    v_context := jsonb_build_object('status', 'skipped', 'reason', 'not_confirmed');
  else
    begin
      perform pg_catalog.set_config('clear.training_context_saving_call', v_session_id::text, true);
      v_context := public.apply_training_context_refresh(v_session_id, p_training_context);
      perform pg_catalog.set_config('clear.training_context_saving_call', '', true);
    exception when others then
      v_context := jsonb_build_object('status', 'failed', 'error_code', left('refresh_' || lower(sqlstate), 64));
    end;
  end if;

  return v_result || jsonb_build_object('training_context', v_context);
end
$$;

comment on function public.mutate_set_observation_with_context(uuid, uuid, bigint, bigint, text, uuid, integer, jsonb, jsonb) is
  'TASK-012 (REQ-011): mutate_set_observation, then — when the observation''s '
  'session is already completed (a supported late actual) — the prepared '
  'training context refresh the app computed for it, in one transaction. '
  'mutate_set_observation itself is unchanged.';

revoke all on function public.mutate_set_observation_with_context(uuid, uuid, bigint, bigint, text, uuid, integer, jsonb, jsonb)
  from public, anon;
grant execute on function public.mutate_set_observation_with_context(uuid, uuid, bigint, bigint, text, uuid, integer, jsonb, jsonb)
  to authenticated;
