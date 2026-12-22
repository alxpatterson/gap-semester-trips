-- A profile photo.
--
-- The picture itself, as a small square JPEG (the app shrinks it to 192px before sending, about
-- 10KB) rather than a link to a storage bucket: it is then covered by the profile rules from 0010
-- (people you share a plan with can see it, only you can change it), and it is in the offline copy.
-- The check keeps it small, and keeps it a picture: never a link to somewhere else.
--
-- Safe to run before or after the deploy. Until it has run, the app hides the photo buttons.
alter table public.profiles add column if not exists photo text;
alter table public.profiles drop constraint if exists profiles_photo_check;
alter table public.profiles add constraint profiles_photo_check
  check (photo is null or (length(photo) <= 60000 and photo ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$'));
