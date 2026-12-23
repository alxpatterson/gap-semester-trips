-- Gmail sync for anyone, not only the plan named by SYNC_PLAN_ID.
--
-- Each person runs the sync from their own Claude account, which reads their own Gmail and sends
-- what it finds to /api/sync with a key made here. A key belongs to one person on one plan and works
-- only while they can still edit it: the route checks that on every request. The app never sees
-- anyone's mail or holds a Google token for it.
--
-- Safe to run before or after the deploy. Until it has run, the app hides the setup, and the sync
-- that uses SYNC_SECRET carries on as before.
create table if not exists public.sync_keys (
  plan_id    uuid not null references public.plans(id) on delete cascade,
  email      text not null,
  key_hash   text not null unique,          -- sha256 of the key; the key itself is never stored
  created_at timestamptz not null default now(),
  last_used  timestamptz,
  primary key (plan_id, email)
);
alter table public.sync_keys enable row level security;

-- You can see that your own key exists and when it last ran, but not its hash. Only the functions
-- below write here.
revoke all on public.sync_keys from anon, authenticated;
grant select (plan_id, email, created_at, last_used) on public.sync_keys to authenticated;
grant select, update on public.sync_keys to service_role;
drop policy if exists "read own sync key" on public.sync_keys;
create policy "read own sync key" on public.sync_keys for select
  using (email = lower(coalesce(auth.jwt() ->> 'email', '')));

-- Makes your key for a plan, or replaces it. This is the only time the key can be read.
create or replace function public.create_sync_key(p uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  who text := lower(coalesce(auth.jwt() ->> 'email', ''));
  k   text;
begin
  if who = '' or not public.can_edit_plan(p) then
    raise exception 'Only the trip owner or an editor can set up the Gmail sync';
  end if;
  k := 'gst_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.sync_keys (plan_id, email, key_hash)
  values (p, who, encode(sha256(convert_to(k, 'UTF8')), 'hex'))
  on conflict (plan_id, email) do update
    set key_hash = excluded.key_hash, created_at = now(), last_used = null;
  return k;
end $$;

-- Turns your own sync off. What it already added stays.
create or replace function public.remove_sync_key(p uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.sync_keys
  where plan_id = p and email = lower(coalesce(auth.jwt() ->> 'email', ''));
$$;

revoke execute on function public.create_sync_key(uuid), public.remove_sync_key(uuid) from public, anon;
grant execute on function public.create_sync_key(uuid), public.remove_sync_key(uuid) to authenticated;
