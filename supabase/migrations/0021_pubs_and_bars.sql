-- Pubs and bars as a kind of booking of their own, with their own icon. They still count as food in the filters and budget.
-- Until this has been run, saving a booking of type bar fails; every other type is unaffected.
do $$
declare c text;
begin
  select conname into c from pg_constraint
   where conrelid = 'public.bookings'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%''flight''%';
  if c is not null then execute format('alter table public.bookings drop constraint %I', c); end if;
end $$;

alter table public.bookings
  add constraint bookings_type_check
  check (type in ('stay','flight','train','bus','car','boat','food','bar','activity','other'));
