-- Undo 056. Deletes the price lists and the unsaved-invoice details; issued
-- invoices keep their amounts but lose each line's own car, location and type.
begin;
drop function if exists public.create_b2b_invoice(text, text, text, date, date, date, jsonb);
alter table public.alpha_invoice_items drop constraint if exists alpha_invoice_items_car_type_check;
alter table public.alpha_invoice_items drop column if exists car_type, drop column if exists location, drop column if exists vehicle;
drop table if exists public.b2b_inspections;
drop table if exists public.b2b_prices;
commit;
notify pgrst, 'reload schema';
