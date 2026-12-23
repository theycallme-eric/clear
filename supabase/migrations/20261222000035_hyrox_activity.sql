-- A credit is a link, never the identity or measures of the actual activity.
-- Owner-scoped IDs permit offline retries without exposing other users' IDs.
create table public.hyrox_activities (
  user_id uuid not null references public.profiles (id) on delete cascade,
  id uuid not null,
  revision integer not null default 1 check (revision > 0),
  actual jsonb not null,
  voided boolean not null default false,
  track_id uuid,
  component_id text,
  planned jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, id),
  foreign key (user_id, track_id) references public.hyrox_tracks (user_id, id) on delete cascade,
  check ((track_id is null and component_id is null and planned is null) or
         (track_id is not null and component_id is not null and planned is not null))
);
create unique index hyrox_active_credit on public.hyrox_activities (user_id, track_id, component_id)
  where not voided and component_id is not null;

-- Successful intents are immutable. The initial actual and each subsequent
-- replacement stay available even when the current record is corrected or voided.
create table public.hyrox_activity_mutations (
  user_id uuid not null references public.profiles (id) on delete cascade,
  mutation_id uuid not null,
  request_values jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, mutation_id)
);
alter table public.hyrox_activities enable row level security;
alter table public.hyrox_activity_mutations enable row level security;
create policy hyrox_activity_read on public.hyrox_activities for select to authenticated
  using (user_id = (select auth.uid()));
create policy hyrox_activity_mutation_read on public.hyrox_activity_mutations for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.hyrox_activities, public.hyrox_activity_mutations from public, anon, authenticated, service_role;
grant select on public.hyrox_activities, public.hyrox_activity_mutations to authenticated;
-- Only the independent synthetic fixture fields are needed by the standing matrix.
grant select, insert (user_id, id, actual) on public.hyrox_activities to service_role;
grant select, insert (user_id, mutation_id, request_values) on public.hyrox_activity_mutations to service_role;

-- Applies to every insert/replacement. JSON numbers must survive the browser
-- number round trip as positive finite values. Unknown fields and JSON nulls
-- are invalid. Time is elapsed seconds, heart rate is average beats per minute.
create function public.guard_hyrox_actual() returns trigger language plpgsql
security invoker set search_path = '' as $$
declare
  a jsonb := new.actual;
  o jsonb := a->'observations';
  k text;
  item jsonb;
begin
  if (jsonb_typeof(a) = 'object'
      and a - array['title','modality','date','observations'] = '{}'::jsonb
      and jsonb_typeof(a->'title') = 'string' and length(a->>'title') <= 20000 and a->>'title' ~ '[^[:space:]]'
      and a->>'modality' in ('run','strength','hybrid','external','race','other')
      and a->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and to_char((a->>'date')::date, 'YYYY-MM-DD') = a->>'date'
      and jsonb_typeof(o) = 'object'
      and o - array['elapsedSeconds','distance','distanceUnit','paceSeconds','paceUnit','hr','purpose','note','loads'] = '{}'::jsonb
      and (a->>'modality' = 'run' or not o ?| array['distance','distanceUnit','paceSeconds','paceUnit','hr','purpose'])
      and (o ? 'paceSeconds') = (o ? 'paceUnit')
      and (not o ? 'paceUnit' or o->>'paceUnit' in ('km','mi'))
      and (o ? 'distance') = (o ? 'distanceUnit')
      and (not o ? 'distanceUnit' or o->>'distanceUnit' in ('km','mi'))
      and (not o ? 'hr' or ((o->>'hr')::numeric = trunc((o->>'hr')::numeric)
           and (o->>'hr')::numeric <= 9007199254740991))) is not true then
    raise exception 'Invalid actual activity' using errcode = '22023';
  end if;
  foreach k in array array['note','purpose'] loop
    if o ? k and (jsonb_typeof(o->k) <> 'string' or length(o->>k) > 20000 or o->>k !~ '[^[:space:]]') then
      raise exception 'Invalid observation text' using errcode = '22023';
    end if;
  end loop;
  foreach k in array array['elapsedSeconds','distance','paceSeconds','hr'] loop
    if o ? k and (jsonb_typeof(o->k) = 'number' and (o->>k)::float8 > 0) is not true then
      raise exception 'Invalid measurement' using errcode = '22023';
    end if;
  end loop;
  for item in select jsonb_array_elements(o->'loads') loop
    if (item - array['exercise','unit','load'] = '{}'::jsonb
        and jsonb_typeof(item->'exercise') = 'string' and item->>'exercise' ~ '[^[:space:]]'
        and length(item->>'exercise') <= 20000 and item->>'unit' in ('lb','kg')
        and jsonb_typeof(item->'load') = 'number' and (item->>'load')::float8 > 0) is not true then
      raise exception 'Invalid exercise load' using errcode = '22023';
    end if;
  end loop;
  return new;
end;
$$;
revoke execute on function public.guard_hyrox_actual() from public, anon, authenticated, service_role;
create trigger guard_hyrox_actual before insert or update of actual on public.hyrox_activities
  for each row execute function public.guard_hyrox_actual();

-- Covers direct track PATCH as well as an atomic staged edit. Runs after
-- guard_hyrox_track, under the same track lock used to resolve new credits.
create function public.protect_hyrox_credits() returns trigger language plpgsql
security invoker set search_path = '' as $$
begin
  if exists (
    select from public.hyrox_activities a
    where a.user_id = old.user_id and a.track_id = old.id and not a.voided
      and not exists (
        select from jsonb_array_elements(new.plan->'days') d,
                    jsonb_array_elements(d->'components') c
        where d->'date' = a.planned->'date' and c = a.planned->'component'
      )
  ) then
    raise exception 'Undo recorded components before changing them' using errcode = 'PT409';
  end if;
  return new;
end;
$$;
revoke execute on function public.protect_hyrox_credits() from public, anon, authenticated, service_role;
create trigger protect_hyrox_credits before update of plan on public.hyrox_tracks
  for each row when (old.plan is distinct from new.plan) execute function public.protect_hyrox_credits();

-- No direct activity writes. The session identifies the owner even for a
-- retried request. Lock in owner, track, activity order. The profile lock
-- serializes independent activities and receipt checks even without a track.
create function public.mutate_hyrox_activity(p_request jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  r jsonb := p_request;
  op text := r->>'action';
  mid uuid := (r->>'mutationId')::uuid;
  aid uuid := (r->>'id')::uuid;
  link jsonb := r->'link';
  prev jsonb;
  t public.hyrox_tracks%rowtype;
  a public.hyrox_activities%rowtype;
  component jsonb;
  scheduled text;
  snapshot jsonb;
  target jsonb;
begin
  if u is null or r->>'userId' is distinct from u::text then
    raise exception 'Activity owner required' using errcode = '42501';
  end if;
  if (mid is not null and op in ('record','correct','void','restore','edit')
      and (op = 'edit' or aid is not null)
      and r - array['action','mutationId','userId'] -
        case op when 'record' then array['id','actual','link']
                when 'correct' then array['id','revision','actual']
                when 'edit' then array['trackId','trackRevision','plan','voids']
                else array['id','revision'] end = '{}'::jsonb) is not true then
    raise exception 'Invalid activity mutation' using errcode = '22023';
  end if;
  perform from public.profiles where id = u for no key update;
  if not found then raise exception 'Missing profile' using errcode = '42501'; end if;
  select request_values into prev from public.hyrox_activity_mutations where user_id = u and mutation_id = mid;
  if found then
    if prev <> r then raise exception 'Mutation ID reused' using errcode = 'PT409'; end if;
    return jsonb_build_object('mutationId', mid, 'replayed', true);
  end if;
  select * into t from public.hyrox_tracks where user_id = u for no key update;

  if op = 'record' then
    if link is not null then
      if (link - array['trackId','trackRevision','componentId','source'] = '{}'::jsonb
          and link->>'source' in ('planned','outside') and jsonb_typeof(link->'componentId') = 'string') is not true then
        raise exception 'Invalid credit' using errcode = '22023';
      end if;
      if t.id is null or link->>'trackId' is distinct from t.id::text
         or link->'trackRevision' is distinct from to_jsonb(t.revision) then
        raise exception 'Reload the schedule' using errcode = 'PT409';
      end if;
      select d->>'date', c into scheduled, component
      from jsonb_array_elements(t.plan->'days') d, jsonb_array_elements(d->'components') c
      where c->>'id' = link->>'componentId';
      if not found or scheduled::date < t.activation_date or t.paused
         or (statement_timestamp() at time zone t.time_zone)::date > (t.plan->>'raceDate')::date then
        raise exception 'Inactive component' using errcode = '22023';
      end if;
      if (case link->>'source'
          when 'outside' then component->>'sessionKind' = 'strength' and r->'actual'->>'modality' in ('strength','other','external')
          else r->'actual'->>'modality' = coalesce(component->>'sessionKind','run') end) is not true then
        raise exception 'Invalid match' using errcode = '22023';
      end if;
      snapshot := jsonb_strip_nulls(jsonb_build_object(
        'source', link->'source', 'date', scheduled, 'component', component,
        'contentRevision', t.plan->'contentRevision',
        'contentId', coalesce(component->'strengthId', component->'hybridId'),
        'doseOverrides', component->'doseOverrides'));
    end if;
    insert into public.hyrox_activities (user_id, id, actual, track_id, component_id, planned)
      values (u, aid, r->'actual', (link->>'trackId')::uuid, link->>'componentId', snapshot);

  elsif op = 'edit' then
    if t.id is null or r->>'trackId' is distinct from t.id::text
       or r->'trackRevision' is distinct from to_jsonb(t.revision) then
      raise exception 'Reload the schedule' using errcode = 'PT409';
    end if;
    if jsonb_typeof(r->'voids') is distinct from 'array' or jsonb_typeof(r->'plan') is distinct from 'object'
       or t.paused then
      raise exception 'Invalid schedule edit' using errcode = '22023';
    end if;
    for target in select jsonb_array_elements(r->'voids') loop
      update public.hyrox_activities set voided = true, revision = revision + 1
        where user_id = u and track_id = t.id and not voided and id = (target->>'id')::uuid
          and to_jsonb(revision) = target->'revision' and target - 'id' - 'revision' = '{}'::jsonb;
      if not found then raise exception 'Reload the activity' using errcode = 'PT409'; end if;
    end loop;
    -- 034 validates schedule, identity, dates and lifecycle. Any failure here
    -- rolls back every preceding void as well as the receipt.
    update public.hyrox_tracks set plan = r->'plan', revision = revision + 1
      where id = t.id and user_id = u;

  else
    select * into a from public.hyrox_activities where user_id = u and id = aid for update;
    if not found or r->'revision' is distinct from to_jsonb(a.revision) or a.voided <> (op = 'restore') then
      raise exception 'Reload the activity' using errcode = 'PT409';
    end if;
    if op = 'correct' then
      if r->'actual'->>'modality' is distinct from a.actual->>'modality' then
        raise exception 'Keep the recorded activity type' using errcode = '22023';
      end if;
      update public.hyrox_activities set actual = r->'actual', revision = revision + 1
        where user_id = u and id = aid;
    else
      if op = 'restore' and a.track_id is not null and not exists (
        select from jsonb_array_elements(t.plan->'days') d, jsonb_array_elements(d->'components') c
        where d->'date' = a.planned->'date' and c = a.planned->'component'
      ) then
        raise exception 'Component has changed' using errcode = 'PT409';
      end if;
      update public.hyrox_activities set voided = (op = 'void'), revision = revision + 1
        where user_id = u and id = aid;
    end if;
  end if;
  insert into public.hyrox_activity_mutations (user_id, mutation_id, request_values) values (u, mid, r);
  return jsonb_build_object('mutationId', mid, 'replayed', false);
end;
$$;
revoke execute on function public.mutate_hyrox_activity(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.mutate_hyrox_activity(jsonb) to authenticated;
