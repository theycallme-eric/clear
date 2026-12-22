-- Controller only. Confirm the approved test project, migration history and
-- pre-034 backup. Roll back dependent migrations first. No CASCADE or purge.
-- If populated, roll back the client only and retain the compatible schema.
begin;
lock table public.hyrox_tracks in access exclusive mode nowait;
do $$
begin
  if exists (select from public.hyrox_tracks) then
    raise exception 'Retain 034: saved tracks exist';
  end if;
end;
$$;
drop table public.hyrox_tracks restrict;
drop function public.guard_hyrox_track() restrict;
commit;
