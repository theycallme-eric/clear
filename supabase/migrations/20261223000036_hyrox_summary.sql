-- Keep actual readable by strict legacy clients. The nullable sidecar has
-- the same owner, RLS, revision, void state and transaction as the activity.
-- The original mutation receipt still contains the complete request for replay.
alter table public.hyrox_activities add column summary_extension jsonb;

-- PostgreSQL runs same-event triggers by name. Extract only the new metrics
-- before guard_hyrox_actual checks the entire remaining legacy document.
create function public.extract_hyrox_summary() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  o jsonb := new.actual->'observations';
  metric text := case new.actual->>'modality'
    when 'run' then 'cadenceSpm'
    when 'strength' then 'hr'
  end;
  measurement numeric;
begin
  -- Unversioned corrections may be from a client that cannot see the
  -- extension. Preserve it on omission unless the writer explicitly replaces it.
  if new.actual ? 'summaryVersion' then
    if tg_op <> 'UPDATE' or new.actual->'summaryVersion' <> '2'::jsonb then
      raise exception 'Invalid summary version' using errcode = '22023';
    end if;
    new.actual := new.actual - 'summaryVersion';
    new.summary_extension := null;
  end if;

  if metric is not null and jsonb_typeof(o) = 'object' and o ? metric then
    if jsonb_typeof(o->metric) <> 'number' then
      raise exception 'Invalid summary measurement' using errcode = '22023';
    end if;
    measurement := (o->>metric)::numeric;
    if measurement <= 0 or measurement > 9007199254740991 or measurement <> trunc(measurement) then
      raise exception 'Invalid summary measurement' using errcode = '22023';
    end if;
    new.summary_extension := jsonb_build_object(metric, measurement);
    new.actual := jsonb_set(new.actual, '{observations}', o - metric);
  end if;
  return new;
end;
$$;
revoke execute on function public.extract_hyrox_summary() from public, anon, authenticated, service_role;
create trigger extract_hyrox_summary before insert or update of actual on public.hyrox_activities
  for each row execute function public.extract_hyrox_summary();
