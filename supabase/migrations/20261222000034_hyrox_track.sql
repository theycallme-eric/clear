-- One schedule is one compare-and-swap unit, including rest days and anchors.
-- Occurrence keys are (user_id, id, plan.days[].components[].id). Dates in the
-- enclosing day are scheduled dates. Missing originalScheduledDate means that
-- same date. Future activity writes must lock this row before resolving a key.
create table public.hyrox_tracks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  time_zone text not null,
  activation_date date not null,
  paused boolean not null default false,
  revision integer not null default 1 check (revision > 0),
  plan jsonb not null,
  created_at timestamptz not null default now(),
  unique (user_id),
  unique (user_id, id)
);

alter table public.hyrox_tracks enable row level security;
create policy hyrox_track_read on public.hyrox_tracks for select to authenticated
  using (user_id = (select auth.uid()));
create policy hyrox_track_activate on public.hyrox_tracks for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy hyrox_track_edit on public.hyrox_tracks for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.hyrox_tracks from public, anon, authenticated, service_role;
grant select, insert (time_zone, activation_date, plan),
  update (revision, plan, paused) on public.hyrox_tracks to authenticated;

-- Standing harness writes only its synthetic fixture and checks it by owner.
grant select, insert (id, user_id, time_zone, activation_date, plan)
  on public.hyrox_tracks to service_role;

-- Validate every path, including PATCH without a revision filter. The row lock
-- held by UPDATE serializes the old.revision check with concurrent requests.
-- Content resolution against the exact trusted catalog belongs to the parser.
create function public.guard_hyrox_track() returns trigger language plpgsql
security invoker set search_path = '' as $$
declare
  p jsonb := new.plan;
  today date;
  start_day date;
  race date;
  scheduled date;
  original date;
  day_row jsonb;
  item jsonb;
  key_id text;
  prior jsonb := '{}'::jsonb;
  seen jsonb := '{}'::jsonb;
  anchors jsonb := '{}'::jsonb;
  slots text[];
  race_found boolean := false;
begin
  if tg_op = 'INSERT' then
    if not exists (select from pg_catalog.pg_timezone_names where name = new.time_zone)
       or new.time_zone like 'posix/%' or new.time_zone like 'right/%' then
      raise exception 'Unknown track time zone' using errcode = '22023';
    end if;
  end if;
  today := (statement_timestamp() at time zone new.time_zone)::date;
  if tg_op = 'UPDATE' then
    if new.revision is distinct from old.revision + 1 then
      raise exception 'Stale track revision' using errcode = 'PT409';
    end if;
    -- Ended is derived, even for a paused row. No background job or device clock.
    if today > (old.plan->>'raceDate')::date then
      raise exception 'Track has ended' using errcode = '22023';
    end if;
    if new.plan = old.plan then return new; end if;
    if old.paused or new.paused or
       (p - 'days' - 'goal' - 'anchors' - 'raceDate') is distinct from
       (old.plan - 'days' - 'goal' - 'anchors' - 'raceDate') then
      raise exception 'Resume first or retain the activated plan' using errcode = '22023';
    end if;
    select coalesce(jsonb_object_agg(c->>'id', jsonb_build_object(
        'original', coalesce(c->>'originalScheduledDate', d->>'date'),
        'kind', c->>'kind', 'session', c->>'sessionKind')), '{}'::jsonb)
      into prior
      from jsonb_array_elements(old.plan->'days') d,
           jsonb_array_elements(d->'components') c;
  elsif new.activation_date is distinct from today then
    raise exception 'Review the actual local start again' using errcode = '22023';
  end if;

  start_day := (p->>'preparedForStartDate')::date;
  race := (p->>'raceDate')::date;
  if (p->'version' = '1'::jsonb and jsonb_typeof(p->'contentRevision') = 'string'
      and btrim(p->>'contentRevision') <> ''
      and (not p ? 'goal' or (jsonb_typeof(p->'goal') = 'string' and btrim(p->>'goal') <> ''))
      and to_char(start_day, 'YYYY-MM-DD') = p->>'preparedForStartDate'
      and to_char(race, 'YYYY-MM-DD') = p->>'raceDate'
      and start_day <= new.activation_date and today <= race
      and (start_day = new.activation_date or (p->'lateEntryDates') ? to_char(new.activation_date, 'YYYY-MM-DD'))
      and jsonb_array_length(p->'days') = race - start_day + 1) is not true
      or p - array['version','contentRevision','preparedForStartDate','raceDate','lateEntryDates','goal','anchors','days'] <> '{}'::jsonb then
    raise exception 'Invalid schedule or unsupported entry date' using errcode = '22023';
  end if;
  for item in select jsonb_array_elements(p->'lateEntryDates') loop
    if (jsonb_typeof(item) = 'string' and (item #>> '{}')::date between start_day + 1 and race
        and to_char((item #>> '{}')::date,'YYYY-MM-DD') = item #>> '{}') is not true then
      raise exception 'Invalid late entry' using errcode = '22023';
    end if;
  end loop;
  for item in select jsonb_array_elements(p->'anchors') loop
    key_id := item->>'componentId';
    if key_id is null or anchors ? key_id or jsonb_typeof(item->'componentId') <> 'string'
       or item - 'date' - 'componentId' <> '{}'::jsonb then
      raise exception 'Invalid anchor' using errcode = '22023';
    end if;
    anchors := anchors || jsonb_build_object(key_id, item->'date');
  end loop;
  scheduled := start_day;
  for day_row in select jsonb_array_elements(p->'days') loop
    if (day_row->>'date' = to_char(scheduled, 'YYYY-MM-DD')
        and jsonb_array_length(day_row->'components') between 0 and 2
        and (day_row->'shared' is null or jsonb_typeof(day_row->'shared') = 'boolean')
        and (day_row->'away' is null or jsonb_typeof(day_row->'away') = 'boolean')
        and (day_row->'shared' is distinct from 'true'::jsonb or jsonb_array_length(day_row->'components') > 0)
        and day_row - array['date','components','shared','away','availableFor'] = '{}'::jsonb) is not true then
      raise exception 'Incomplete schedule' using errcode = '22023';
    end if;
    if tg_op = 'UPDATE' and scheduled < new.activation_date and
       day_row is distinct from (old.plan->'days'->(scheduled - start_day)) then
      raise exception 'Cannot schedule before activation' using errcode = '22023';
    end if;
    slots := '{}';
    for item in select jsonb_array_elements(day_row->'components') loop
      key_id := item->>'id';
      original := coalesce((item->>'originalScheduledDate')::date, scheduled);
      if (jsonb_typeof(item->'id') = 'string' and btrim(key_id) <> '' and btrim(key_id) = key_id
          and not seen ? key_id and not (item->>'kind' = any(slots))
          and original between start_day and race
          and (not item ? 'originalScheduledDate' or item->>'originalScheduledDate' = to_char(original,'YYYY-MM-DD'))
          and (not item ? 'optional' or jsonb_typeof(item->'optional') = 'boolean')
          and item - array['id','kind','originalScheduledDate','title','instructions','optional','sessionKind']
            - case coalesce(item->>'sessionKind','run')
                when 'run' then array['purpose','group','targetKm','targetMinutes','effort','shorten','note','includesWarmupCooldown','display']
                when 'strength' then array['strengthId','focus','variant','chosenMinutes','suggestedMinutes','doseOverrides']
                when 'hybrid' then array['hybridId','roundsOrSegments','modifier','embeddedRunning']
                when 'external' then array['lifting','chosenMinutes']
                else '{}'::text[]
              end = '{}'::jsonb
          and ((item->>'kind' = 'run' and not item ? 'sessionKind' and jsonb_typeof(item->'purpose') = 'string'
                and btrim(item->>'purpose') <> ''
                and (not item ? 'targetMinutes' or (jsonb_typeof(item->'targetMinutes') = 'number' and (item->>'targetMinutes')::numeric > 0))
                and (not item ? 'targetKm' or (jsonb_typeof(item->'targetKm') = 'number' and (item->>'targetKm')::numeric > 0))
                and (coalesce((item->>'targetMinutes')::numeric,0) > 0 or coalesce((item->>'targetKm')::numeric,0) > 0))
            or (item->>'kind' = 'workout' and item->>'sessionKind' in ('external','hybrid','strength','race')))) is not true then
        raise exception 'Invalid component or collision' using errcode = '22023';
      end if;
      if (case item->>'sessionKind'
          when 'strength' then
            day_row->'away' is distinct from 'true'::jsonb
            and jsonb_typeof(item->'strengthId') = 'string' and btrim(item->>'strengthId') <> ''
            and item->>'focus' in ('upper','lower','full_body') and item->>'variant' in ('A','B','C')
            and item->'chosenMinutes' in ('30'::jsonb,'45'::jsonb,'60'::jsonb)
          when 'external' then
            jsonb_typeof(item->'title') = 'string' and btrim(item->>'title') <> ''
            and jsonb_typeof(item->'lifting') = 'boolean'
            and (day_row->'away' is distinct from 'true'::jsonb or item->'lifting' = 'false'::jsonb)
          when 'hybrid' then
            jsonb_typeof(item->'hybridId') = 'string' and btrim(item->>'hybridId') <> ''
            and jsonb_typeof(item->'embeddedRunning') = 'boolean'
            and jsonb_typeof(item->'roundsOrSegments') = 'number' and item->>'roundsOrSegments' ~ '^[1-9][0-9]*$'
          else true end) is not true then
        raise exception 'Invalid workout prescription' using errcode = '22023';
      end if;
      if (item->>'sessionKind' = 'race') is true then
        if scheduled <> race or original <> race or item->'optional' = 'true'::jsonb then
          raise exception 'Invalid race occurrence' using errcode = '22023';
        end if;
        race_found := true;
      elsif scheduled = race then
        raise exception 'Race day must stand alone' using errcode = '22023';
      end if;
      if day_row->'shared' = 'true'::jsonb then
        if anchors->>key_id is distinct from day_row->>'date' or original <> scheduled then
          raise exception 'Shared date mismatch' using errcode = '22023';
        end if;
        anchors := anchors - key_id;
      end if;
      if prior ? key_id then
        if prior->key_id->>'kind' is distinct from item->>'kind'
           or prior->key_id->>'session' is distinct from item->>'sessionKind'
           or (scheduled <> race and (prior->key_id->>'original')::date <> original) then
          raise exception 'Changed occurrence identity' using errcode = '22023';
        end if;
        prior := prior - key_id;
      elsif tg_op = 'UPDATE' and original <> scheduled then
        raise exception 'Unknown moved component' using errcode = '22023';
      end if;
      seen := seen || jsonb_build_object(key_id, true);
      slots := array_append(slots, item->>'kind');
    end loop;
    scheduled := scheduled + 1;
  end loop;
  if not race_found or anchors <> '{}'::jsonb or prior <> '{}'::jsonb then
    raise exception 'Missing race, anchor or saved component' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function public.guard_hyrox_track() from public, anon, authenticated, service_role;
create trigger guard_hyrox_track before insert or update on public.hyrox_tracks
  for each row execute function public.guard_hyrox_track();
