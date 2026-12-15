-- Sneaky Lynk room-access tables, helpers, grants and policies as production
-- held them before 20261003150200 (read from npfjanxturvmjyevoyfo on
-- 2026-12-14). Several of these objects were created by hand on production and
-- never reached a migration, so a fresh database needs them before the real
-- migrations in scripts/test-lynk-room-access-sql.cjs can run.
--
-- Fixture only: applied to PGlite in CI and to a Supabase branch. Never apply
-- it to production. Expects the anon, authenticated and service_role roles and
-- auth.jwt() to exist already.

create table public.video_rooms (
  id serial primary key,
  uuid uuid not null default gen_random_uuid() unique,
  created_by text not null,
  title varchar default 'Untitled Lynk',
  status varchar default 'open',
  is_public boolean default false,
  has_video boolean not null default false,
  app_only boolean not null default false,
  room_kind text not null default 'lynk',
  max_participants integer default 12,
  participant_count integer default 0,
  fishjam_room_id text,
  ends_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz default now()
);

create table public.video_room_members (
  id serial primary key,
  room_id integer not null references public.video_rooms(id) on delete cascade,
  user_id text not null,
  role varchar default 'participant',
  status varchar default 'active' check (status in ('active', 'left', 'kicked', 'banned')),
  joined_at timestamptz default now(),
  left_at timestamptz,
  created_at timestamptz default now(),
  hand_raised boolean not null default false,
  is_anonymous boolean not null default false,
  anon_label text,
  last_seen_at timestamptz,
  unique (room_id, user_id)
);

create table public.room_comments (
  id bigserial primary key,
  room_id text not null,
  author_id text not null,
  body text not null,
  parent_id bigint,
  root_id bigint,
  depth smallint not null default 0,
  mentions jsonb default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table public.video_room_events (
  id serial primary key,
  room_id integer not null references public.video_rooms(id) on delete cascade,
  type varchar not null,
  actor_id text,
  target_id text,
  payload jsonb,
  created_at timestamptz default now()
);

create table public.video_room_tokens (
  id serial primary key,
  room_id integer not null references public.video_rooms(id) on delete cascade,
  user_id text not null,
  token_jti text not null,
  is_revoked boolean default false,
  expires_at timestamptz,
  issued_at timestamptz default now(),
  revoked_at timestamptz,
  created_at timestamptz default now()
);

create table public.video_room_bans (
  id serial primary key,
  room_id integer not null references public.video_rooms(id) on delete cascade,
  user_id text not null,
  banned_by text,
  reason text,
  expires_at timestamptz,
  created_at timestamptz default now(),
  unique (room_id, user_id)
);

create table public.video_room_invites (
  id uuid primary key default gen_random_uuid(),
  room_id integer not null references public.video_rooms(id) on delete cascade,
  user_id text not null,
  invited_by text,
  created_at timestamptz default now()
);

create table public.lynk_cohost_invites (
  id serial primary key,
  room_id integer not null references public.video_rooms(id) on delete cascade,
  inviter_id text not null,
  invitee_id text not null,
  status text not null default 'pending',
  created_at timestamptz default now(),
  responded_at timestamptz
);

create or replace function public.is_user_banned_from_room(p_user_id text, p_room_id integer)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.video_room_bans
    where room_id = p_room_id and user_id = p_user_id and (expires_at is null or expires_at > now()));
$$;

create or replace function public.viewer_in_lynk_room(p_room_id integer)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case when coalesce(auth.jwt() ->> 'role', '') = 'service_role' then true
    when auth.jwt() ->> 'sub' is null then false
    else exists (select 1 from public.video_room_members m
      where m.room_id = p_room_id and m.user_id = auth.jwt() ->> 'sub') end;
$$;

create or replace function public.viewer_hosts_lynk_room(p_room_id integer)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case when coalesce(auth.jwt() ->> 'role', '') = 'service_role' then true
    when auth.jwt() ->> 'sub' is null then false
    else exists (select 1 from public.video_rooms r
      where r.id = p_room_id and r.created_by = auth.jwt() ->> 'sub') end;
$$;

create or replace function public.viewer_invited_to_lynk_room(p_room_id integer)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case when coalesce(auth.jwt() ->> 'role', '') = 'service_role' then true
    when auth.jwt() ->> 'sub' is null then false
    else exists (select 1 from public.lynk_cohost_invites i
      where i.room_id = p_room_id and i.invitee_id = auth.jwt() ->> 'sub' and i.status = 'pending')
    or exists (select 1 from public.video_room_invites v
      where v.room_id = p_room_id and v.user_id = auth.jwt() ->> 'sub') end;
$$;

revoke all on function public.is_user_banned_from_room(text, integer) from public, anon, authenticated;
grant execute on function public.is_user_banned_from_room(text, integer) to service_role;
revoke all on function public.viewer_in_lynk_room(integer), public.viewer_hosts_lynk_room(integer),
  public.viewer_invited_to_lynk_room(integer) from public, anon;
grant execute on function public.viewer_in_lynk_room(integer), public.viewer_hosts_lynk_room(integer),
  public.viewer_invited_to_lynk_room(integer) to authenticated, service_role;

revoke all on public.video_rooms, public.video_room_members, public.room_comments,
  public.video_room_events, public.video_room_tokens, public.video_room_bans,
  public.video_room_invites, public.lynk_cohost_invites from anon, authenticated;
grant all on public.video_rooms, public.video_room_members, public.room_comments,
  public.video_room_events, public.video_room_tokens, public.video_room_bans,
  public.video_room_invites, public.lynk_cohost_invites to service_role;
grant usage, select on all sequences in schema public to service_role;

grant select on public.video_rooms to anon, authenticated;
grant select on public.video_room_members to authenticated;
grant select, insert on public.room_comments to anon, authenticated;
grant usage, select on public.room_comments_id_seq to anon, authenticated;
grant select on public.video_room_events to authenticated;
grant select, insert, update, delete on public.video_room_tokens to anon, authenticated;
grant select on public.video_room_bans to authenticated;

alter table public.video_rooms enable row level security;
alter table public.video_room_members enable row level security;
alter table public.room_comments enable row level security;
alter table public.video_room_events enable row level security;
alter table public.video_room_tokens enable row level security;
alter table public.video_room_bans enable row level security;
alter table public.video_room_invites enable row level security;
alter table public.lynk_cohost_invites enable row level security;

create policy video_rooms_select_public on public.video_rooms
  for select to anon, authenticated using (is_public = true);
create policy video_rooms_select_participant on public.video_rooms
  for select to authenticated using (
    created_by = (select auth.jwt() ->> 'sub')
    or public.viewer_in_lynk_room(id)
    or public.viewer_invited_to_lynk_room(id));
create policy video_room_members_select_participant on public.video_room_members
  for select to authenticated using (
    user_id = (select auth.jwt() ->> 'sub')
    or public.viewer_in_lynk_room(room_id)
    or public.viewer_hosts_lynk_room(room_id));
create policy room_comments_select on public.room_comments for select using (true);
create policy room_comments_insert on public.room_comments for insert with check (true);
create policy video_room_events_select_participant on public.video_room_events
  for select to authenticated using (
    target_id = (select auth.jwt() ->> 'sub')
    or actor_id = (select auth.jwt() ->> 'sub')
    or public.viewer_in_lynk_room(room_id)
    or public.viewer_hosts_lynk_room(room_id));
create policy vrt_select on public.video_room_tokens for select using (true);
create policy vrt_insert on public.video_room_tokens for insert with check (true);
create policy vrt_update on public.video_room_tokens for update using (true);
create policy vrb_select_all on public.video_room_bans for select using (true);
create policy vrb_insert_all on public.video_room_bans for insert with check (true);
create policy vrb_delete_all on public.video_room_bans for delete using (true);

-- Production publishes these tables to realtime; video_room_members is added
-- by 20261214195359.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.video_rooms, public.video_room_events, public.room_comments;
  end if;
end
$$;
