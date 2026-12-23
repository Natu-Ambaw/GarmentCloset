-- Run this once in your Supabase project: SQL Editor > New query > paste everything > Run.
-- It is safe to run again.

-- One row for each garment, outfit, Instagram outfit and folder.
create sequence if not exists public.items_seq;
create table if not exists public.items (
  user_id uuid    not null default auth.uid() references auth.users (id) on delete cascade,
  key     text    not null check (length(key) < 200),
  data    jsonb,
  deleted boolean not null default false,
  seq     bigint  not null default nextval('public.items_seq'),
  primary key (user_id, key)
);
create index if not exists items_by_change on public.items (user_id, seq);

-- Numbers every change, so a device can ask for "everything since the last time I looked".
create or replace function public.items_mark_change() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.seq := nextval('public.items_seq');
  return new;
end $$;
revoke execute on function public.items_mark_change() from public, anon, authenticated;
drop trigger if exists items_mark_change on public.items;
create trigger items_mark_change before insert or update on public.items for each row execute function public.items_mark_change();

-- People can read and change only their own rows. Visitors who aren't signed in can reach nothing.
alter table public.items enable row level security;
revoke all on public.items from anon, authenticated;
revoke all on sequence public.items_seq from anon, authenticated;
grant select, insert, update, delete on public.items to authenticated;
grant usage on sequence public.items_seq to authenticated;
drop policy if exists "own items" on public.items;
create policy "own items" on public.items for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- A private place for photos. Each person has a folder named after their account id.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "own closet photos" on storage.objects;
create policy "own closet photos" on storage.objects for all to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
