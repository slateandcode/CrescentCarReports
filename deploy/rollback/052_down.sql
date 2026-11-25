-- ROLLBACK for migration 052: free_inspector_for back to its 032 definition (what live runs today).
-- Run before 042_down.sql if undoing both (052 uses 042's is_trainee).
begin;
create or replace function public.free_inspector_for(
  p_date date, p_start integer, p_dur integer, p_exclude text default null, p_prefer uuid default null)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select ip.id
    from public.inspector_profiles ip
   where ip.status = 'active'
     and ip.role = 'inspector'
     and (ip.day_off is null or ip.day_off <> extract(dow from p_date)::int)
     and public.inspector_is_free(ip.id, p_date, p_start, p_dur, p_exclude)
   order by (ip.id = p_prefer) desc nulls last,
            (select count(*) from public.bookings b
              where b.inspection_date = p_date
                and b.assigned_inspector = ip.id
                and b.booking_status in ('paid_new', 'time_confirmed', 'inspection_in_progress', 'report_sent')),
            ip.full_name
   limit 1;
$$;
commit;
notify pgrst, 'reload schema';
