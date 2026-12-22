-- Choosing what friends see: your country, your city, how many countries you've been to.
--
-- On the profile, so it is covered by the rules from 0010 (only you can change yours). The server
-- applies them before anything is sent (app/api/friends), so an unticked one never leaves it.
--
-- City starts off: people became friends on the word that only a country would show. The other two
-- start on, which is how it has worked until now.
--
-- Safe to run before or after the deploy. Until it has run, the app hides the choices and nobody's
-- city is shown.
alter table public.profiles add column if not exists share_country boolean not null default true;
alter table public.profiles add column if not exists share_city    boolean not null default false;
alter table public.profiles add column if not exists share_count   boolean not null default true;
