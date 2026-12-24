-- "Walk-in" as a booking status of its own, so somewhere that takes no reservations doesn't sit among
-- the things still to book, and doesn't need "(walk-in)" typed into its name.
-- Until this has been run, saving a booking as Walk-in fails; every other status is unaffected.
do $$
declare c text;
begin
  select conname into c from pg_constraint
   where conrelid = 'public.bookings'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%''review''%';
  if c is not null then execute format('alter table public.bookings drop constraint %I', c); end if;
end $$;

alter table public.bookings
  add constraint bookings_status_check
  check (status in ('todo','booked','walkin','review'));

-- Bookings that already say it in the name: take it out of there and set the status instead.
update public.bookings
   set status = 'walkin',
       title  = trim(regexp_replace(title, '\s*\(\s*walk[- ]?ins?\s*\)', '', 'gi'))
 where title ~* '\(\s*walk[- ]?ins?\s*\)'
   and trim(regexp_replace(title, '\s*\(\s*walk[- ]?ins?\s*\)', '', 'gi')) <> '';
