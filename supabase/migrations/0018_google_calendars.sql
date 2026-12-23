-- Everyone's own Google Calendar: each person can connect their Google account, and the app keeps a
-- calendar it made there up to date with the trips they choose.
--
-- Safe to run before or after the deploy. Until it has run, the app hides the Connect button.
create table if not exists public.google_calendars (
  email         text primary key check (email = lower(email)),
  -- Lets the server write to that calendar. The permission covers only calendars the app made.
  refresh_token text not null,
  calendar_id   text not null,
  -- The trips they asked for. Trips shared with friends are always included, and one they have
  -- since been taken off is ignored (lib/gcal-push.ts).
  plan_ids      uuid[] not null default '{}',
  -- Why the last update failed, in words for its owner. Empty when it worked.
  last_error    text not null default '',
  created_at    timestamptz not null default now()
);

-- No policies on purpose: the token must never reach a browser. Only the server reads or writes
-- this table, through /api/gcal.
alter table public.google_calendars enable row level security;
revoke all on public.google_calendars from anon, authenticated;
grant select, insert, update, delete on public.google_calendars to service_role;
