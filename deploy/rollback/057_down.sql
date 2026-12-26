-- Undo 057. Deletes every routine, step, reminder and invoice follow-up.
begin;
drop table if exists public.invoice_chases;
drop table if exists public.routine_reminders;
drop table if exists public.routine_steps;
drop table if exists public.routines;
commit;
notify pgrst, 'reload schema';
