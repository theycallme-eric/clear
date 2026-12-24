-- Same activity, grants, revision, void state and RPC transaction as 035.
-- No backfill. Old clients can keep reading and correcting the legacy actual.
alter table public.hyrox_activities add column strength_extension jsonb;

-- Runs before extract_hyrox_summary and guard_hyrox_actual in name order.
-- The RPC checks ownership and revision and receipts the unmodified request.
create function public.extract_hyrox_strength() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  a jsonb := new.actual;
  o jsonb := a->'observations';
  recipe jsonb := a->'recipe';
  ext jsonb := coalesce(new.strength_extension, '{}'::jsonb);
  item jsonb;
  field text;
  n numeric;
begin
  if not (a ?| array['strengthVersion','recipe'] or o ?| array['effort','movements']) then
    return new;
  end if;
  if a->>'modality' is distinct from 'strength' or jsonb_typeof(o) is distinct from 'object' then
    raise exception 'Strength session required' using errcode = '22023';
  end if;

  -- Unaware editors omit these fields. Only explicit replacement may clear them.
  if a ? 'strengthVersion' then
    if tg_op <> 'UPDATE' or a->'strengthVersion' <> '1'::jsonb then
      raise exception 'Invalid strength version' using errcode = '22023';
    end if;
    ext := '{}'::jsonb;
  end if;
  if recipe is not null then
    if (jsonb_typeof(recipe) = 'object' and recipe - array['id','contentRevision','plannedMinutes'] = '{}'::jsonb
        and recipe->'plannedMinutes' in ('30'::jsonb,'45'::jsonb,'60'::jsonb)) is not true then
      raise exception 'Invalid recipe' using errcode = '22023';
    end if;
    foreach field in array array['id','contentRevision'] loop
      if (jsonb_typeof(recipe->field) = 'string' and length(recipe->>field) between 1 and 20000
          and recipe->>field !~ '^[[:space:]]|[[:space:]]$') is not true then
        raise exception 'Invalid recipe identity' using errcode = '22023';
      end if;
    end loop;
    ext := ext || jsonb_build_object('recipe', recipe);
  end if;

  if o ? 'effort' then
    if (o->>'effort' in ('too_hard','about_right','too_easy')) is not true then
      raise exception 'Invalid workout effort' using errcode = '22023';
    end if;
    ext := ext || jsonb_build_object('effort', o->'effort');
  end if;

  if o ? 'movements' then
    if jsonb_typeof(o->'movements') <> 'array' or o->'movements' = '[]'::jsonb then
      raise exception 'Expected recorded movements' using errcode = '22023';
    end if;
    for item in select jsonb_array_elements(o->'movements') loop
      if (jsonb_typeof(item) = 'object'
          and item - array['exerciseId','exercise','modifier','variant','equipment','sets','load','unit','basis','prescribed'] = '{}'::jsonb
          and item ?& array['exerciseId','exercise','equipment']
          and item ?| array['sets','load']
          and (item ? 'load') = (item ? 'basis') and (item ? 'load') = (item ? 'unit')) is not true then
        raise exception 'Invalid movement' using errcode = '22023';
      end if;
      foreach field in array array['exerciseId','exercise','modifier','variant','equipment'] loop
        if item ? field and (jsonb_typeof(item->field) <> 'string' or length(item->>field) > 20000
            or item->>field !~ '[^[:space:]]' or (field = 'exerciseId' and item->>field ~ '^[[:space:]]|[[:space:]]$')) then
          raise exception 'Invalid movement identity' using errcode = '22023';
        end if;
      end loop;
      if item ? 'sets' then
        if jsonb_typeof(item->'sets') <> 'number' then
          raise exception 'Invalid completed sets' using errcode = '22023';
        end if;
        n := (item->>'sets')::numeric;
        if n <= 0 or n <> trunc(n) or n > 9007199254740991 then
          raise exception 'Invalid completed sets' using errcode = '22023';
        end if;
      end if;
      if item ? 'load' and (jsonb_typeof(item->'load') = 'number' and (item->>'load')::float8 > 0
          and item->>'unit' in ('lb','kg') and item->>'basis' in ('total','per hand')) is not true then
        raise exception 'Invalid movement load' using errcode = '22023';
      end if;
      if item ? 'prescribed' and (jsonb_typeof(item->'prescribed') = 'object'
          and (item->'prescribed') - array['text','assumed'] = '{}'::jsonb
          and item#>'{prescribed,assumed}' = 'true'::jsonb
          and jsonb_typeof(item#>'{prescribed,text}') = 'string'
          and length(item#>>'{prescribed,text}') <= 20000
          and item#>>'{prescribed,text}' ~ '[^[:space:]]') is not true then
        raise exception 'Invalid movement prescription' using errcode = '22023';
      end if;
    end loop;
    ext := ext || jsonb_build_object('movements', o->'movements');
  end if;
  new.strength_extension := nullif(ext, '{}'::jsonb);
  new.actual := jsonb_set(a - array['recipe','strengthVersion'], '{observations}', o - array['effort','movements']);
  return new;
end;
$$;
revoke execute on function public.extract_hyrox_strength() from public, anon, authenticated, service_role;
create trigger extract_hyrox_strength before insert or update of actual on public.hyrox_activities
  for each row execute function public.extract_hyrox_strength();
