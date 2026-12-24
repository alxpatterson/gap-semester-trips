-- Keep some bookings from one member of a plan, for a surprise or just for now.
--
-- A row hides either every booking on a trip (trip_id), including ones added later, or a single
-- booking (booking_id), from one person. The rows are managed by hand in the SQL editor: delete
-- them to show the bookings again. The trip itself stays visible.
--
-- This covers what the app reads as that person. The calendar and sheet feeds go by a link and
-- read with the service key, so anyone holding the link still sees everything.
create table if not exists public.hidden_bookings (
  id         uuid primary key default gen_random_uuid(),
  plan_id    uuid not null references public.plans(id) on delete cascade,
  email      text not null check (email = lower(email)),
  trip_id    text,
  booking_id text,
  check (num_nonnulls(trip_id, booking_id) = 1)
);
create index if not exists hidden_bookings_who_idx on public.hidden_bookings (plan_id, email);

-- RLS on and no policies, on purpose: the person must not be able to read that something is hidden.
alter table public.hidden_bookings enable row level security;
revoke all on public.hidden_bookings from anon, authenticated;

create or replace function public.booking_hidden(p uuid, b text, t text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.hidden_bookings h
    where h.plan_id = p
      and h.email = lower(coalesce(auth.jwt() ->> 'email', ''))
      and (h.booking_id = b or h.trip_id = t)
  );
$$;

-- Restrictive: it narrows "members read bookings" and never lets anyone see more.
drop policy if exists "hidden bookings stay hidden" on public.bookings;
create policy "hidden bookings stay hidden" on public.bookings as restrictive for select
  using (not public.booking_hidden(plan_id, id, trip_id));

-- Who is on a booking names it by id, which can hold a confirmation code. The subquery runs under
-- the reader's own rules, so a booking they can't see takes these rows with it.
drop policy if exists "hidden bookings hide their people" on public.booking_people;
create policy "hidden bookings hide their people" on public.booking_people as restrictive for select
  using (exists (select 1 from public.bookings b where b.plan_id = booking_people.plan_id and b.id = booking_people.booking_id));
