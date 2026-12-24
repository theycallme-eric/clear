-- Independent measurements have no activity, credit or plan relationship.
-- On client rollback retain the table and its readings.
create table public.body_weights (
  user_id uuid not null references public.profiles (id) on delete cascade,
  measured_on date not null check (measured_on between date '0001-01-01' and date '9999-12-31'),
  amount numeric not null check (amount > 0 and amount < 'Infinity'::numeric),
  unit text not null check (unit in ('lb', 'kg')),
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, measured_on)
);

alter table public.body_weights enable row level security;
create policy body_weights_read on public.body_weights for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.body_weights from public, anon, authenticated, service_role;
grant select on public.body_weights to authenticated;
grant select, insert (user_id, measured_on, amount, unit) on public.body_weights to service_role;

-- A keyset cursor keeps preceding inserts from shifting the next page.
create function public.read_body_weights(p_request jsonb) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  u uuid := auth.uid();
  k text;
begin
  if u is null or p_request->>'userId' is distinct from u::text then
    raise exception 'Measurement owner required' using errcode = '42501';
  end if;
  foreach k in array array['from', 'to', 'after'] loop
    if p_request ? k and ((p_request->>k) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true then
      raise exception 'Invalid date' using errcode = '22023';
    end if;
  end loop;
  if (p_request->>'from')::date > (p_request->>'to')::date then
    raise exception 'Invalid range' using errcode = '22023';
  end if;
  return (
    select coalesce(jsonb_agg(page order by page.measured_on), '[]'::jsonb)
    from (
      select * from public.body_weights
      where user_id = u
        and measured_on >= coalesce((p_request->>'from')::date, '-infinity'::date)
        and measured_on <= coalesce((p_request->>'to')::date, 'infinity'::date)
        and measured_on > coalesce((p_request->>'after')::date, '-infinity'::date)
      order by measured_on limit 250
    ) page
  );
end;
$$;

-- No direct writes. Only a correction that still matches the current
-- revision can replace the original amount and unit.
create function public.save_body_weight(p_request jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  r jsonb := p_request;
  d date;
  saved public.body_weights%rowtype;
begin
  if u is null or r->>'userId' is distinct from u::text then
    raise exception 'Measurement owner required' using errcode = '42501';
  end if;
  if (r->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and jsonb_typeof(r->'amount') = 'number' and (r->>'amount')::numeric > 0
      and r->>'unit' in ('lb', 'kg')
      and r - array['userId','action','date','amount','unit','revision'] = '{}'::jsonb
      and ((r->>'action' = 'insert' and not (r ? 'revision'))
        or (r->>'action' = 'correct' and jsonb_typeof(r->'revision') = 'number'
            and r->>'revision' ~ '^[1-9][0-9]*$'))) is not true then
    raise exception 'Invalid measurement' using errcode = '22023';
  end if;
  d := (r->>'date')::date;
  if r->>'action' = 'insert' then
    insert into public.body_weights (user_id, measured_on, amount, unit)
      values (u, d, (r->>'amount')::numeric, r->>'unit')
      on conflict (user_id, measured_on) do nothing returning * into saved;
    if not found then
      -- A retry after a lost reply is a read, never an upsert.
      select * into saved from public.body_weights
        where user_id = u and measured_on = d and amount = (r->>'amount')::numeric and unit = r->>'unit';
    end if;
  else
    update public.body_weights set amount = (r->>'amount')::numeric, unit = r->>'unit',
      revision = revision + 1, updated_at = clock_timestamp()
      where user_id = u and measured_on = d and revision = (r->>'revision')::integer
      returning * into saved;
  end if;
  if not found then
    raise exception 'Reload the measurement' using errcode = 'PT409';
  end if;
  return to_jsonb(saved);
end;
$$;

revoke execute on function public.read_body_weights(jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.save_body_weight(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.read_body_weights(jsonb) to authenticated;
grant execute on function public.save_body_weight(jsonb) to authenticated;
