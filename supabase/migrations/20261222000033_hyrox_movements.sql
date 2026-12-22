-- #808. Apply transactionally. Rollback: docs/backend/rollback/hyrox-movements.sql.
-- HYROX reads exercise_definitions directly. Preserve the generation projection,
-- including its equipment choices, anatomy and original coaching cues.
create or replace view public.exercise_catalog
with (security_invoker = on) as
select
  ed.id, ed.name,
  case when ed.id = 'deadlift' then array_remove(ed.equipment_options, 'dumbbells')
       else ed.equipment_options end as equipment_options,
  ed.default_equipment,
  case when ed.id = 'deadlift' then ed.equipment_display_names - 'dumbbells'
       else ed.equipment_display_names end as equipment_display_names,
  ed.regression, ed.progression,
  case when ed.id = 'deadlift' then array_remove(ed.coaching_cues, 'Dumbbells: place two dumbbells beside your feet, brace and drive through the floor. Reset both to a dead stop before each rep.')
       else ed.coaching_cues end as coaching_cues,
  ed.sections, ed.can_be_primary, ed.component_movements, ed.exercise_role,
  ed.created_at, ed.updated_at,
  array(
    select epr.movement_pattern
    from public.exercise_pattern_ranked epr
    where epr.exercise_id = ed.id
    order by epr.movement_pattern
  ) as movement_patterns,
  array(
    select epr.movement_pattern
    from public.exercise_pattern_ranked epr
    where epr.exercise_id = ed.id and epr.is_primary
    order by epr.movement_pattern
  ) as primary_patterns,
  coalesce(
    (
      select jsonb_agg(
               jsonb_build_object('muscle', emg.muscle_group, 'role', emg.role)
               order by emg.muscle_group, emg.role
             )
      from public.exercise_muscle_groups emg
      where emg.exercise_id = ed.id
    ),
    '[]'::jsonb
  ) as muscles
from public.exercise_definitions ed
where ed.id <> 'supported-calf-raise';

-- The seed emitter also runs this block after the audited preservation set.
do $movements$
declare
  cue constant text := 'Dumbbells: place two dumbbells beside your feet, brace and drive through the floor. Reset both to a dead stop before each rep.';
  display_name constant jsonb := '{"dumbbells":"Dumbbell Deadlift"}';
  support constant text[] := array['Stand with stable hand support', 'Raise both heels and lower with control'];
  lift public.exercise_definitions%rowtype;
  calf public.exercise_definitions%rowtype;
begin
  select * into lift from public.exercise_definitions where id = 'deadlift' for update;
  if not found then
    -- Migrations run before seeds on an empty installation.
    if exists (select from public.exercise_definitions) then
      raise exception 'Incomplete catalog, missing deadlift';
    end if;
    return;
  end if;
  if lift.default_equipment <> 'barbell' or not (lift.equipment_options @> array['barbell'])
     or not (lift.coaching_cues @> array['Neutral spine', 'Bar close to body', 'Hip and knee extension together']) then
    raise exception 'Unexpected conventional deadlift definition';
  end if;
  if not ('dumbbells' = any(lift.equipment_options))
     and not (lift.equipment_display_names ? 'dumbbells') and not (cue = any(lift.coaching_cues)) then
    update public.exercise_definitions
    set equipment_options = array_append(equipment_options, 'dumbbells'),
        equipment_display_names = equipment_display_names || display_name,
        coaching_cues = array_append(coaching_cues, cue)
    where id = 'deadlift';
  elsif not ('dumbbells' = any(lift.equipment_options) and lift.equipment_display_names @> display_name
             and cue = any(lift.coaching_cues)) then
    raise exception 'Conflicting dumbbell deadlift definition';
  end if;

  insert into public.exercise_definitions
    (id, name, equipment_options, default_equipment, coaching_cues, sections,
     can_be_primary, component_movements, exercise_role)
  values
    ('supported-calf-raise', 'Supported Calf Raise', array['bodyweight'], 'bodyweight', support,
     array['accessory']::public.section_type[], false, array['plantar-flexion'], 'accessory')
  on conflict (id) do nothing;
  select * into strict calf from public.exercise_definitions where id = 'supported-calf-raise' for update;
  if calf.name <> 'Supported Calf Raise' or calf.equipment_options <> array['bodyweight']
     or calf.default_equipment <> 'bodyweight' or calf.equipment_display_names <> '{}'::jsonb
     or calf.coaching_cues <> support or calf.sections <> array['accessory']::public.section_type[]
     or calf.can_be_primary or calf.exercise_role <> 'accessory'
     or calf.component_movements <> array['plantar-flexion']
     or calf.regression is not null or calf.progression is not null then
    raise exception 'Unexpected supported calf raise definition';
  end if;

  insert into public.exercise_muscle_groups (exercise_id, muscle_group, role)
  values ('supported-calf-raise', 'calves', 'primary')
  on conflict do nothing;
end;
$movements$;
