-- Kicked, banned and departed members lose read access to a Sneaky Lynk room.
--
-- Before this migration, on production (read 2026-12-14):
--   viewer_in_lynk_room(room) = any video_room_members row for the caller,
--     whatever its status. Its body was never in a migration.
--   lynk_room_roster, viewer_reads_lynk_chat (room_comments SELECT),
--   video_room_events_select_participant and video_rooms_select_participant
--     all admitted the caller through viewer_in_lynk_room.
--   video_room_tokens: anon and authenticated held INSERT, SELECT, UPDATE,
--     DELETE, with vrt_insert / vrt_select / vrt_update all `true`.
--   video_room_bans: authenticated held SELECT with vrb_select_all `true`.
--
-- So a member the host kicked or banned kept reading the roster (handles,
-- roles, anon labels, rtc_peer_id), the chat and the room's event stream, over
-- REST and realtime. 20261214195359 fixed the video_room_members SELECT policy
-- only. Any client could read every room's token jti values and flip
-- is_revoked back to false, and every signed-in user could list who was banned
-- from which room, by whom and why.
--
-- After this migration:
--   * viewer_admitted_to_lynk_room(room): the caller's row is 'active' and no
--     ban on video_room_bans is in force. It gates the roster RPC, room chat,
--     the video_room_members SELECT policy (through 20261214195359's policy)
--     and room-wide events. A member who left reads none of it until
--     video_join_room admits them again; their own row stays visible.
--   * viewer_in_lynk_room(room): a row that is not kicked or banned, and no
--     ban in force. It still admits 'left', because the private room row
--     (video_rooms_select_participant) is what the rejoin screen loads.
--   * The host (video_rooms.created_by) keeps access through
--     viewer_hosts_lynk_room, unchanged.
--   * A kicked or banned member still sees events that name them
--     (target_id / actor_id), which is how the client learns it was removed.
--   * video_room_tokens and video_room_bans have no client grants or
--     policies. Every reader and writer is a service_role edge function
--     (video_join_room, video_refresh_token, video_kick_user, video_ban_user,
--     video_leave_room, video_end_room, delete-account).
--
-- Proof: scripts/test-lynk-room-access-sql.cjs (PGlite in CI, and the same
-- checks against a Supabase branch with LYNK_ACCESS_PG_URL).

begin;

create or replace function public.viewer_admitted_to_lynk_room(p_room_id integer)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when coalesce(auth.jwt() ->> 'role', '') = 'service_role' then true
    when auth.jwt() ->> 'sub' is null then false
    else exists (
      select 1 from public.video_room_members m
      where m.room_id = p_room_id
        and m.user_id = auth.jwt() ->> 'sub'
        and m.status = 'active'
    ) and not exists (
      select 1 from public.video_room_bans b
      where b.room_id = p_room_id
        and b.user_id = auth.jwt() ->> 'sub'
        and (b.expires_at is null or b.expires_at > now())
    )
  end;
$$;

revoke all on function public.viewer_admitted_to_lynk_room(integer) from public, anon;
grant execute on function public.viewer_admitted_to_lynk_room(integer) to authenticated, service_role;

create or replace function public.viewer_in_lynk_room(p_room_id integer)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when coalesce(auth.jwt() ->> 'role', '') = 'service_role' then true
    when auth.jwt() ->> 'sub' is null then false
    else exists (
      select 1 from public.video_room_members m
      where m.room_id = p_room_id
        and m.user_id = auth.jwt() ->> 'sub'
        and m.status not in ('kicked', 'banned')
    ) and not exists (
      select 1 from public.video_room_bans b
      where b.room_id = p_room_id
        and b.user_id = auth.jwt() ->> 'sub'
        and (b.expires_at is null or b.expires_at > now())
    )
  end;
$$;

revoke all on function public.viewer_in_lynk_room(integer) from public, anon;
grant execute on function public.viewer_in_lynk_room(integer) to authenticated, service_role;

-- Same signature and columns as 20261208211832; only the audience changes.
create or replace function public.lynk_room_roster(p_room_id integer, p_member_id integer default null)
returns table(member_id integer, room_id integer, user_id text, role varchar, status varchar,
    hand_raised boolean, joined_at timestamptz, left_at timestamptz, is_anonymous boolean, anon_label text, rtc_peer_id text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select m.id, m.room_id,
    case when not m.is_anonymous or m.user_id = (select auth.jwt() ->> 'sub')
      then m.user_id else 'member:' || m.id::text end,
    m.role::varchar, m.status::varchar, m.hand_raised, m.joined_at, m.left_at, m.is_anonymous, m.anon_label,
    case when m.status = 'active' and m.role in ('host', 'co-host', 'speaker', 'participant') then m.rtc_peer_id end
  from public.video_room_members m
  where m.room_id = p_room_id
    and (p_member_id is null or m.id = p_member_id)
    and (public.viewer_admitted_to_lynk_room(p_room_id) or public.viewer_hosts_lynk_room(p_room_id))
  order by m.id;
$$;

revoke all on function public.lynk_room_roster(integer, integer) from public, anon;
grant execute on function public.lynk_room_roster(integer, integer) to authenticated, service_role;

create or replace function public.viewer_reads_lynk_chat(p_room_uuid text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.video_rooms r
    where r.uuid = case
      when p_room_uuid ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then p_room_uuid::uuid
    end
      and (public.viewer_admitted_to_lynk_room(r.id) or public.viewer_hosts_lynk_room(r.id))
  );
$$;

revoke all on function public.viewer_reads_lynk_chat(text) from public, anon;
grant execute on function public.viewer_reads_lynk_chat(text) to authenticated, service_role;

drop policy if exists video_room_events_select_participant on public.video_room_events;
create policy video_room_events_select_participant
  on public.video_room_events
  for select
  to authenticated
  using (
    target_id = (select auth.jwt() ->> 'sub')
    or actor_id = (select auth.jwt() ->> 'sub')
    or public.viewer_admitted_to_lynk_room(room_id)
    or public.viewer_hosts_lynk_room(room_id)
  );

revoke all on table public.video_room_tokens from anon, authenticated;
drop policy if exists vrt_insert on public.video_room_tokens;
drop policy if exists vrt_select on public.video_room_tokens;
drop policy if exists vrt_update on public.video_room_tokens;
alter table public.video_room_tokens enable row level security;

revoke all on table public.video_room_bans from anon, authenticated;
drop policy if exists vrb_insert_all on public.video_room_bans;
drop policy if exists vrb_select_all on public.video_room_bans;
drop policy if exists vrb_delete_all on public.video_room_bans;
alter table public.video_room_bans enable row level security;

commit;
