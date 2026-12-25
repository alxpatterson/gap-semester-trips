-- Tickets on bookings: a boarding pass, a train's QR code, a hotel PDF.
--
-- The file is kept in the database, like the profile photos of 0015, rather than in a storage
-- bucket. It is then covered by the booking's own rules, moves with it when a trip is shared, and
-- goes when it is deleted; a bucket would need its own copy of each of those. Files are at most 5 MB.
--
-- Two tables, so that listing tickets and live updates never carry the files themselves.
--
-- Safe to run before or after the deploy, and safe to run twice. Until it has run, the app shows
-- nothing about tickets.
create table if not exists public.tickets (
  plan_id    uuid not null,
  id         uuid not null default gen_random_uuid(),
  booking_id text not null,
  name       text not null check (length(btrim(name)) between 1 and 120),
  -- The app turns every picture into a JPEG. Never HTML or SVG, which could run as part of the app when opened.
  type       text not null check (type in ('application/pdf', 'image/jpeg')),
  size       integer not null check (size between 1 and 5242880),
  created_by text not null default lower(coalesce(auth.jwt() ->> 'email', '')),
  created_at timestamptz not null default now(),
  primary key (plan_id, id),
  -- Moves with the booking when its trip is shared (share_trip), and goes with it when it's deleted.
  foreign key (plan_id, booking_id) references public.bookings (plan_id, id) on delete cascade on update cascade
);
create index if not exists tickets_booking_idx on public.tickets (plan_id, booking_id);

create table if not exists public.ticket_files (
  plan_id   uuid not null,
  ticket_id uuid not null,
  data      text not null check (length(data) <= 6990508), -- 5 MB as base64
  primary key (plan_id, ticket_id),
  foreign key (plan_id, ticket_id) references public.tickets (plan_id, id) on delete cascade on update cascade
);

alter table public.tickets      enable row level security;
alter table public.ticket_files enable row level security;

-- The subqueries run under the reader's own rules, so a booking hidden from someone (0022) takes its
-- tickets with it, and a ticket they can't see takes its file.
drop policy if exists "members read tickets" on public.tickets;
create policy "members read tickets" on public.tickets for select
  using (public.is_plan_member(plan_id)
    and exists (select 1 from public.bookings b where b.plan_id = tickets.plan_id and b.id = tickets.booking_id));
drop policy if exists "editors add tickets" on public.tickets;
create policy "editors add tickets" on public.tickets for insert
  with check (public.can_edit_plan(plan_id)
    and exists (select 1 from public.bookings b where b.plan_id = tickets.plan_id and b.id = tickets.booking_id));
drop policy if exists "editors remove tickets" on public.tickets;
create policy "editors remove tickets" on public.tickets for delete using (public.can_edit_plan(plan_id));

drop policy if exists "members read ticket files" on public.ticket_files;
create policy "members read ticket files" on public.ticket_files for select
  using (exists (select 1 from public.tickets t where t.plan_id = ticket_files.plan_id and t.id = ticket_files.ticket_id));
drop policy if exists "editors add ticket files" on public.ticket_files;
create policy "editors add ticket files" on public.ticket_files for insert
  with check (public.can_edit_plan(plan_id)
    and exists (select 1 from public.tickets t where t.plan_id = ticket_files.plan_id and t.id = ticket_files.ticket_id));

-- No updates: a ticket is added or removed, never changed. A file goes with its ticket.
revoke all on public.tickets, public.ticket_files from anon, authenticated;
grant select, insert, delete on public.tickets to authenticated;
grant select, insert on public.ticket_files to authenticated;

-- The ticket and its file in one go, so there is never one without the other. Runs as the caller, so
-- the rules above decide whether they may.
create or replace function public.add_ticket(p uuid, booking text, ticket_name text, ticket_type text, ticket_size integer, ticket_data text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare new_id uuid := gen_random_uuid();
begin
  insert into public.tickets (plan_id, id, booking_id, name, type, size)
  values (p, new_id, booking, btrim(ticket_name), ticket_type, ticket_size);
  insert into public.ticket_files (plan_id, ticket_id, data) values (p, new_id, ticket_data);
  return new_id;
end $$;
revoke execute on function public.add_ticket(uuid, text, text, text, integer, text) from public, anon;
grant execute on function public.add_ticket(uuid, text, text, text, integer, text) to authenticated;

-- So a ticket added on one phone reaches the other. Not the files: each phone fetches those once.
do $$ begin
  alter publication supabase_realtime add table public.tickets;
exception when duplicate_object then null;
end $$;
