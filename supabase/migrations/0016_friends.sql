-- Friends: see which country someone is in and how many they've been to, without sharing a trip.
--
-- Where someone is is private, so it takes two: one person asks, by email or username, and nothing
-- shows until the other says yes. Either can end it. Friends never get access to each other's
-- trips; the server works out the country and the count and sends only those (app/api/friends).
--
-- Safe to run before or after the deploy. Until it has run, the app hides the Friends tab.

-- 1. Usernames ------------------------------------------------------------------------------------
-- So you can be added without giving out your email. Written like the rest of your own profile.
alter table public.profiles add column if not exists username text;
alter table public.profiles drop constraint if exists profiles_username_check;
alter table public.profiles add constraint profiles_username_check
  check (username is null or username ~ '^[a-z0-9_]{3,20}$');
create unique index if not exists profiles_username_idx on public.profiles (username);

-- 2. Friendships ----------------------------------------------------------------------------------
-- By email, like membership, so you can ask someone who hasn't signed in yet.
create table if not exists public.friendships (
  id          uuid primary key default gen_random_uuid(),
  requester   text not null check (requester = lower(requester)),
  addressee   text not null check (addressee = lower(addressee)),
  -- Asked by username: until they accept, the requester is shown the username and never the email.
  by_username boolean not null default false,
  accepted_at timestamptz,
  created_at  timestamptz not null default now(),
  check (requester <> addressee)
);
-- One row per pair, whoever asked.
create unique index if not exists friendships_pair_idx on public.friendships (least(requester, addressee), greatest(requester, addressee));
create index if not exists friendships_requester_idx on public.friendships (requester);
create index if not exists friendships_addressee_idx on public.friendships (addressee);

-- No policies on purpose: a row holds an email its reader may not be meant to know, so the browser
-- can't read or write this table at all. Changes go through the functions below, reads through
-- /api/friends.
alter table public.friendships enable row level security;
revoke all on public.friendships from anon, authenticated;
grant select on public.friendships to service_role;

-- 3. Asking, answering and ending -----------------------------------------------------------------
-- Returns 'friends' when that makes you friends (they had already asked you), otherwise 'sent'. It
-- says 'sent' whether or not an email has an account, and when you had already asked.
create or replace function public.add_friend(who text) returns text
language plpgsql security definer set search_path = public as $$
declare
  me     text := lower(coalesce(auth.jwt() ->> 'email', ''));
  typed  text := lower(btrim(coalesce(who, '')));
  other  text;
  named  boolean := false;
  done   boolean;
begin
  if me = '' then
    raise exception 'Sign in first';
  end if;
  if typed ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' and length(typed) <= 254 then
    other := typed;
  else
    named := true;
    select p.email into other from public.profiles p where p.username = ltrim(typed, '@');
    if other is null then
      raise exception 'Nobody has that username';
    end if;
  end if;
  if other = me then
    raise exception 'That''s you';
  end if;

  update public.friendships f set accepted_at = coalesce(f.accepted_at, now())
   where f.requester = other and f.addressee = me;
  if found then
    return 'friends';
  end if;
  select f.accepted_at is not null into done from public.friendships f where f.requester = me and f.addressee = other;
  if found then
    return case when done then 'friends' else 'sent' end;
  end if;

  if (select count(*) from public.friendships f where f.requester = me and f.accepted_at is null) >= 50 then
    raise exception 'You have 50 requests waiting. Cancel some first';
  end if;
  insert into public.friendships (requester, addressee, by_username) values (me, other, named) on conflict do nothing;
  return 'sent';
end $$;

-- Only the person who was asked can say yes.
create or replace function public.accept_friend(friendship uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.friendships f set accepted_at = coalesce(f.accepted_at, now())
   where f.id = friendship and f.addressee = lower(coalesce(auth.jwt() ->> 'email', ''));
  if not found then
    raise exception 'That request is gone';
  end if;
end $$;

-- Decline, cancel or unfriend: the same thing, open to either person.
create or replace function public.remove_friend(friendship uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.friendships f
   where f.id = friendship and lower(coalesce(auth.jwt() ->> 'email', '')) in (f.requester, f.addressee);
$$;

revoke execute on function public.add_friend(text), public.accept_friend(uuid), public.remove_friend(uuid) from public, anon;
grant execute on function public.add_friend(text), public.accept_friend(uuid), public.remove_friend(uuid) to authenticated;
