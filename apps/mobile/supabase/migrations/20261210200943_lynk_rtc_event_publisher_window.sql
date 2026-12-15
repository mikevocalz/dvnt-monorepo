-- Keep Fishjam publisher leases on the same clock as atomic Lynk admission.
-- Older linked rooms can have a creation-time plan deadline before the event
-- starts. The event-aware helper preserves the plan duration at the event
-- start, applies the event deadline, and does not reopen terminal rooms.
-- No room values, grants, role checks, or ticket policy are changed.
begin;
create or replace function public.lock_lynk_rtc_publisher(p_room_uuid uuid, p_user_id text)
returns table(member_id integer, room_id integer, publisher_role text, provider_room_id text, old_peer_id text)
language plpgsql set search_path = public, pg_temp
as $$
declare
  r public.video_rooms%rowtype;
  m public.video_room_members%rowtype;
begin
  select * into r from public.video_rooms where uuid = p_room_uuid for update;
  if not found or r.media_transport <> 'fishjam-webrtc' or r.status is distinct from 'open'
     or not public.lynk_admission_window_open(r.id) then return; end if;
  select * into m from public.video_room_members
    where video_room_members.room_id = r.id and user_id = p_user_id order by id limit 1 for update;
  if not found or m.status is distinct from 'active' or m.role is null or m.role not in ('host','co-host','speaker','participant')
    or public.is_user_banned_from_room(p_user_id, r.id) then return; end if;
  return query select m.id, r.id, m.role::text, r.fishjam_room_id, m.rtc_peer_id;
end
$$;

commit;
