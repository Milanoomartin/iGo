-- ════════════════════════════════════════════════════════════════
--  iGo – Supabase schema
--  Run this whole file once in: Supabase dashboard → SQL Editor → New query → Run
--  Safe to re-run (uses IF NOT EXISTS / OR REPLACE / DROP POLICY IF EXISTS).
-- ════════════════════════════════════════════════════════════════

create extension if not exists pgcrypto with schema extensions;

-- ── Link keys ──────────────────────────────────────────────────
-- The Tampermonkey companion has no Google/email login of its own. Instead the web app creates a
-- random "link key"; only its SHA-256 hash is stored here. The companion sends the key in an
-- `x-igo-key` header and the RLS policies below map it back to the owner.
create table if not exists public.link_keys (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key_hash     text not null unique,
  label        text not null default 'Companion',
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);

-- Returns the user that owns the x-igo-key header of the current request (or null).
create or replace function public.igo_key_user()
returns uuid
language sql
stable
security definer
set search_path = public, extensions
as $$
  select lk.user_id
  from public.link_keys lk
  where lk.revoked_at is null
    and lk.key_hash = encode(
          extensions.digest(coalesce(current_setting('request.headers', true)::json ->> 'x-igo-key', ''), 'sha256'),
          'hex')
  limit 1
$$;

-- The caller: a signed-in web user, or a linked companion.
create or replace function public.igo_uid()
returns uuid
language sql
stable
as $$
  select coalesce(auth.uid(), public.igo_key_user())
$$;

-- Companion "am I linked?" check. Also stamps last_used_at so the web app can show it.
create or replace function public.igo_link_status()
returns json
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  uid uuid := public.igo_key_user();
  mail text;
begin
  if uid is null then
    return json_build_object('ok', false);
  end if;
  update public.link_keys
     set last_used_at = now()
   where revoked_at is null
     and key_hash = encode(extensions.digest(coalesce(current_setting('request.headers', true)::json ->> 'x-igo-key', ''), 'sha256'), 'hex');
  select email into mail from auth.users where id = uid;
  return json_build_object('ok', true, 'user_id', uid, 'email', mail);
end
$$;

-- ── Apps (name + bundle ID combos) ─────────────────────────────
create table if not exists public.apps (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default public.igo_uid() references auth.users (id) on delete cascade,
  name              text not null check (char_length(name) between 1 and 40 and name !~ '[<>&"''\r\n\t]'),
  bundle_prefix     text not null default 'com.scopely.',
  bundle_suffix     text not null check (bundle_suffix ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,63}$'),
  icon              text not null default 'preset:tycoon-cheer', -- "preset:<key>" or a public image URL
  last_installed_at timestamptz,
  installs          integer not null default 0,
  created_at        timestamptz not null default now()
);
create index if not exists apps_user_idx on public.apps (user_id, created_at desc);

-- ── Shared groups (iGo 1.4) ────────────────────────────────────
-- A group is a shared space: every member (each with their own login) sees and edits the group's apps.
-- Groups are created / joined / left only through the igo_* functions further down.
create table if not exists public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 40 and name !~ '[<>&"''\r\n\t]'),
  invite_code text not null unique,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now()
);
create table if not exists public.group_members (
  group_id  uuid not null references public.groups (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  role      text not null default 'member' check (role in ('owner', 'member')),
  email     text,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index if not exists group_members_user_idx on public.group_members (user_id);

-- Apps live in your personal space (group_id null) or in a group, and can sit in a folder.
alter table public.apps add column if not exists group_id uuid references public.groups (id) on delete set null;
alter table public.apps add column if not exists folder text;
do $$ begin
  alter table public.apps add constraint apps_folder_check
    check (folder is null or (char_length(folder) between 1 and 30 and folder !~ '[<>&"''\r\n\t]'));
exception when duplicate_object then null; end $$;
-- A bundle ID is unique within a space (your personal apps, or one group's apps).
alter table public.apps drop constraint if exists apps_user_id_bundle_prefix_bundle_suffix_key;
create unique index if not exists apps_space_bundle_key on public.apps (coalesce(group_id, user_id), bundle_prefix, lower(bundle_suffix));
create index if not exists apps_group_idx on public.apps (group_id);

-- Home-screen order (iGo 1.5): drag to rearrange. A folder sits where its lowest-numbered app sits.
alter table public.apps add column if not exists sort_order double precision;
update public.apps set sort_order = extract(epoch from created_at)::double precision where sort_order is null;
alter table public.apps alter column sort_order set default extract(epoch from clock_timestamp())::double precision;

-- ── Game accounts saved on an app (iGo 1.5) ───────────────────
-- One app (e.g. MonopolyGo1) can hold several accounts: name, MGO code, game links, picture, notes.
-- Anyone who can see the app (you, or the members of its group) can see and edit its accounts.
create table if not exists public.app_profiles (
  id         uuid primary key default gen_random_uuid(),
  app_id     uuid not null references public.apps (id) on delete cascade,
  created_by uuid default public.igo_uid() references auth.users (id) on delete set null,
  name       text not null default '' check (char_length(name) <= 60),
  mgo_code   text check (mgo_code is null or char_length(mgo_code) <= 60),
  links      text[] not null default '{}' check (cardinality(links) <= 10),
  avatar     text check (avatar is null or char_length(avatar) <= 600),
  notes      text check (notes is null or char_length(notes) <= 1000),
  sort_order double precision not null default extract(epoch from clock_timestamp())::double precision,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists app_profiles_app_idx on public.app_profiles (app_id, sort_order);

-- Is the caller (web user or linked companion) a member of group g?
create or replace function public.igo_is_member(g uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.group_members m where m.group_id = g and m.user_id = public.igo_uid())
$$;

create or replace function public.igo_invite_code()
returns text
language sql
volatile
set search_path = public, extensions
as $$
  select substr(translate(upper(encode(extensions.gen_random_bytes(12), 'base64')), '+/=0O1IL', ''), 1, 8)
$$;

create or replace function public.igo_create_group(group_name text)
returns json
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  uid uuid := auth.uid();
  g public.groups;
begin
  if uid is null then raise exception 'Sign in to create a group'; end if;
  insert into public.groups (name, invite_code, created_by)
  values (trim(group_name), public.igo_invite_code(), uid)
  returning * into g;
  insert into public.group_members (group_id, user_id, role, email)
  values (g.id, uid, 'owner', (select email from auth.users where id = uid));
  return row_to_json(g);
end
$$;

create or replace function public.igo_join_group(code text)
returns json
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  uid uuid := auth.uid();
  g public.groups;
begin
  if uid is null then raise exception 'Sign in to join a group'; end if;
  select * into g from public.groups
   where invite_code = upper(regexp_replace(coalesce(code, ''), '[^A-Za-z0-9]', '', 'g'));
  if g.id is null then raise exception 'That invite code is not valid (it may have been reset)'; end if;
  insert into public.group_members (group_id, user_id, role, email)
  values (g.id, uid, 'member', (select email from auth.users where id = uid))
  on conflict (group_id, user_id) do nothing;
  return row_to_json(g);
end
$$;

-- Owner-only helpers
create or replace function public.igo_is_owner(gid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.group_members where group_id = gid and user_id = auth.uid() and role = 'owner')
$$;

create or replace function public.igo_rename_group(gid uuid, new_name text)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if not public.igo_is_owner(gid) then raise exception 'Only the group owner can rename it'; end if;
  update public.groups set name = trim(new_name) where id = gid;
end
$$;

create or replace function public.igo_reset_invite(gid uuid)
returns text
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare c text := public.igo_invite_code();
begin
  if not public.igo_is_owner(gid) then raise exception 'Only the group owner can reset the invite code'; end if;
  update public.groups set invite_code = c where id = gid;
  return c;
end
$$;

create or replace function public.igo_remove_member(gid uuid, member uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if not public.igo_is_owner(gid) then raise exception 'Only the group owner can remove people'; end if;
  if member = auth.uid() then raise exception 'Use Leave group to remove yourself'; end if;
  delete from public.group_members where group_id = gid and user_id = member;
end
$$;

-- Deleting a group gives its apps back to whoever created them (as personal apps).
-- Group apps whose bundle ID that person already has personally are dropped as duplicates.
create or replace function public.igo_delete_group(gid uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if not public.igo_is_owner(gid) then raise exception 'Only the group owner can delete the group'; end if;
  delete from public.apps a
   where a.group_id = gid
     and exists (select 1 from public.apps p
                  where p.group_id is null and p.user_id = a.user_id
                    and p.bundle_prefix = a.bundle_prefix and lower(p.bundle_suffix) = lower(a.bundle_suffix));
  delete from public.groups where id = gid;
end
$$;

create or replace function public.igo_leave_group(gid uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  was_owner boolean;
begin
  delete from public.group_members where group_id = gid and user_id = uid returning role = 'owner' into was_owner;
  if not found then return; end if;
  if not exists (select 1 from public.group_members where group_id = gid) then
    -- last one out: same clean-up as deleting
    delete from public.apps a
     where a.group_id = gid
       and exists (select 1 from public.apps p
                    where p.group_id is null and p.user_id = a.user_id
                      and p.bundle_prefix = a.bundle_prefix and lower(p.bundle_suffix) = lower(a.bundle_suffix));
    delete from public.groups where id = gid;
  elsif was_owner and not exists (select 1 from public.group_members where group_id = gid and role = 'owner') then
    update public.group_members set role = 'owner'
     where group_id = gid
       and user_id = (select user_id from public.group_members where group_id = gid order by joined_at limit 1);
  end if;
end
$$;

-- ── Install queue ──────────────────────────────────────────────
create table if not exists public.install_jobs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default public.igo_uid() references auth.users (id) on delete cascade,
  app_id      uuid not null references public.apps (id) on delete cascade,
  status      text not null default 'queued' check (status in ('queued', 'signing', 'signed', 'failed', 'canceled')),
  itms_url    text,
  error       text,
  attempts    integer not null default 0,
  queued_at   timestamptz not null default now(),
  started_at  timestamptz,
  finished_at timestamptz
);
create index if not exists install_jobs_user_idx on public.install_jobs (user_id, status, queued_at);

-- ── Builds (reported by the companion: when the current app build was uploaded) ──
create table if not exists public.builds (
  user_id     uuid not null default public.igo_uid() references auth.users (id) on delete cascade,
  build_id    text not null,
  name        text,
  bundle_id   text,
  uploaded_at timestamptz not null,
  seen_at     timestamptz not null default now(),
  primary key (user_id, build_id)
);
-- 1.6: the build's MOD version (e.g. 1.83.0), and which build each app was last installed from
alter table public.builds add column if not exists version text check (version is null or char_length(version) <= 40);
alter table public.apps add column if not exists installed_version  text check (installed_version is null or char_length(installed_version) <= 40);
alter table public.apps add column if not exists installed_build_at timestamptz;

-- ── Row level security ─────────────────────────────────────────
alter table public.link_keys    enable row level security;
alter table public.apps         enable row level security;
alter table public.install_jobs enable row level security;
alter table public.builds       enable row level security;
alter table public.groups        enable row level security;
alter table public.group_members enable row level security;
alter table public.app_profiles  enable row level security;

-- Accounts follow their app: if you can see the app, you can see and edit its accounts.
drop policy if exists "profiles of visible apps" on public.app_profiles;
create policy "profiles of visible apps" on public.app_profiles
  for all to anon, authenticated
  using (exists (select 1 from public.apps a where a.id = app_id))
  with check (exists (select 1 from public.apps a where a.id = app_id));

drop policy if exists "member groups" on public.groups;
create policy "member groups" on public.groups
  for select to anon, authenticated
  using (public.igo_is_member(id));

drop policy if exists "member list" on public.group_members;
create policy "member list" on public.group_members
  for select to anon, authenticated
  using (public.igo_is_member(group_id));

drop policy if exists "own link keys" on public.link_keys;
create policy "own link keys" on public.link_keys
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Personal apps: only you. Group apps: every member of the group.
drop policy if exists "own apps" on public.apps;
drop policy if exists "space apps" on public.apps;
create policy "space apps" on public.apps
  for all to anon, authenticated
  using (case when group_id is null then user_id = (select public.igo_uid()) else public.igo_is_member(group_id) end)
  with check (case when group_id is null then user_id = (select public.igo_uid()) else public.igo_is_member(group_id) end);

-- Each person has their own install queue, for any app they can see.
drop policy if exists "own jobs" on public.install_jobs;
create policy "own jobs" on public.install_jobs
  for all to anon, authenticated
  using (user_id = (select public.igo_uid()))
  with check (user_id = (select public.igo_uid())
              and exists (select 1 from public.apps a where a.id = app_id));

drop policy if exists "own builds" on public.builds;
create policy "own builds" on public.builds
  for all to anon, authenticated
  using (user_id = (select public.igo_uid()))
  with check (user_id = (select public.igo_uid()));

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.apps, public.install_jobs, public.builds, public.app_profiles to anon, authenticated;
grant select, insert, update, delete on public.link_keys to authenticated;
grant execute on function public.igo_key_user(), public.igo_uid(), public.igo_link_status() to anon, authenticated;
grant select on public.groups, public.group_members to anon, authenticated;
grant execute on function public.igo_is_member(uuid) to anon, authenticated;
grant execute on function public.igo_create_group(text), public.igo_join_group(text), public.igo_leave_group(uuid),
  public.igo_delete_group(uuid), public.igo_rename_group(uuid, text), public.igo_reset_invite(uuid),
  public.igo_remove_member(uuid, uuid) to authenticated;

-- ── Realtime (web app updates live while the companion works the queue) ──
do $$
begin
  begin alter publication supabase_realtime add table public.install_jobs; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.apps;         exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.builds;       exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.groups;       exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.group_members; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.app_profiles;  exception when duplicate_object then null; end;
end $$;

-- ── Storage: custom app icons and account pictures (public read, owner-only write, folder = user id) ──
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('icons', 'icons', true, 2097152, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update set public = true, file_size_limit = 2097152,
  allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

drop policy if exists "icons upload own" on storage.objects;
create policy "icons upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'icons' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "icons update own" on storage.objects;
create policy "icons update own" on storage.objects
  for update to authenticated
  using (bucket_id = 'icons' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "icons delete own" on storage.objects;
create policy "icons delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'icons' and (storage.foldername(name))[1] = (select auth.uid())::text);
