-- Controller only, after checking the test project, backup and migration
-- history. Retain 035 if any activities or receipts exist. No track changes.
begin;
lock table public.hyrox_tracks, public.hyrox_activities, public.hyrox_activity_mutations
  in access exclusive mode nowait;
do $$
begin
  if exists (select from public.hyrox_activities) or exists (select from public.hyrox_activity_mutations) then
    raise exception 'Retain 035: saved activities or receipts exist';
  end if;
end;
$$;
drop trigger protect_hyrox_credits on public.hyrox_tracks;
drop function public.protect_hyrox_credits() restrict;
drop function public.mutate_hyrox_activity(jsonb) restrict;
drop table public.hyrox_activity_mutations restrict;
drop table public.hyrox_activities restrict;
drop function public.guard_hyrox_actual() restrict;
commit;
