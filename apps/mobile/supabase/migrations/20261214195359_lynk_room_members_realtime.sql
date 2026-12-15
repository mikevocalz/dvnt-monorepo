-- Roster changes reach Sneaky Lynk clients live (PROGRAM.md B.8).
--
-- Clients subscribe to postgres_changes on public.video_room_members
-- (features/sneaky-lynk/api/room-snapshot-sync.ts, features/video/api.ts), but
-- no migration put the table in the supabase_realtime publication. Production
-- has it because it was added by hand; a branch or a fresh project built from
-- migrations does not, and there every join, leave and role change waited for
-- the next poll. The publication entry is added only when it is missing, so
-- this is a no-op on production.
--
-- Replica identity stays DEFAULT (primary key). Realtime does not apply RLS to
-- DELETE and sends only the primary key of a deleted row on an RLS table even
-- with REPLICA IDENTITY FULL, so FULL would add WAL volume and no data. The
-- client already treats a DELETE as an id and reloads the roster
-- (bindRoomSnapshotChanges).
--
-- Who receives a row: realtime.apply_rls evaluates the SELECT policy as the
-- subscriber, and drops columns the subscriber cannot select (user_id has been
-- column-revoked since 20261003150200). Until now the policy admitted anyone
-- with ANY member row in the room, so a member the host kicked or banned kept
-- reading the roster and kept receiving its changes. The policy below admits:
--   * the caller's own row,
--   * every row of a room where the caller holds a member row that is not
--     kicked or banned,
--   * every row of a room the caller created.
-- viewer_in_lynk_room is unchanged; room_comments policies still use it.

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
        and m.status not in ('kicked', 'banned')
    )
  end;
$$;

revoke all on function public.viewer_admitted_to_lynk_room(integer) from public, anon;
grant execute on function public.viewer_admitted_to_lynk_room(integer) to authenticated, service_role;

drop policy if exists video_room_members_select_participant on public.video_room_members;
create policy video_room_members_select_participant
  on public.video_room_members
  for select
  to authenticated
  using (
    user_id = (select auth.jwt() ->> 'sub')
    or public.viewer_admitted_to_lynk_room(room_id)
    or public.viewer_hosts_lynk_room(room_id)
  );

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'video_room_members'
     ) then
    alter publication supabase_realtime add table public.video_room_members;
  end if;
end
$$;

commit;
