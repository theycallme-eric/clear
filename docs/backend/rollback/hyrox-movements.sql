-- #808 only. Confirm the pre-033 backup and that no subsequent view revision
-- is installed. Run as one transaction. Stop for review on any guard failure.
begin;
do $undo$
declare
  cue constant text := 'Dumbbells: place two dumbbells beside your feet, brace and drive through the floor. Reset both to a dead stop before each rep.';
  display_name constant jsonb := '{"dumbbells":"Dumbbell Deadlift"}';
  support constant text[] := array['Stand with stable hand support', 'Raise both heels and lower with control'];
  lift public.exercise_definitions%rowtype;
  calf public.exercise_definitions%rowtype;
begin
  select * into strict lift from public.exercise_definitions where id = 'deadlift' for update;
  select * into strict calf from public.exercise_definitions where id = 'supported-calf-raise' for update;
  if calf.name <> 'Supported Calf Raise' or calf.equipment_options <> array['bodyweight']
     or calf.default_equipment <> 'bodyweight' or calf.equipment_display_names <> '{}'::jsonb
     or calf.coaching_cues <> support or calf.sections <> array['accessory']::public.section_type[]
     or calf.can_be_primary or calf.exercise_role <> 'accessory'
     or calf.component_movements <> array['plantar-flexion']
     or calf.regression is not null or calf.progression is not null then
    raise exception 'Unexpected supported calf raise definition';
  end if;
  if lift.default_equipment <> 'barbell' or not (lift.equipment_display_names @> display_name)
     or not ('dumbbells' = any(lift.equipment_options)) or not (cue = any(lift.coaching_cues)) then
    raise exception 'Unexpected dumbbell deadlift definition';
  end if;

  -- Refuse even cascading or SET NULL references. No history is rewritten.
  if exists (select from public.workout_exercises where exercise_id = calf.id)
     or exists (select from public.training_contexts where exercise_id = calf.id)
     or exists (select from public.load_anchors where exercise_id = calf.id)
     or exists (select from public.user_constraints where target_exercise_id = calf.id)
     or exists (select from public.exercise_definitions where calf.id in (regression, progression))
     or exists (select from public.exercise_pattern_weights where exercise_id = calf.id)
     or exists (select from public.exercise_muscle_groups where exercise_id = calf.id
                and (muscle_group, role) <> ('calves', 'primary')) then
    raise exception 'Supported calf raise is in use. Restore neither movement automatically';
  end if;

  delete from public.exercise_muscle_groups where exercise_id = calf.id and muscle_group = 'calves' and role = 'primary';
  delete from public.exercise_definitions where id = calf.id;
  update public.exercise_definitions
  set equipment_options = array_remove(equipment_options, 'dumbbells'),
      equipment_display_names = equipment_display_names - 'dumbbells',
      coaching_cues = array_remove(coaching_cues, cue)
  where id = lift.id;
end;
$undo$;

create or replace view public.exercise_catalog
with (security_invoker = on) as
select
  ed.*,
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
from public.exercise_definitions ed;
commit;
