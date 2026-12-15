-- Every new Sneaky Lynk runs on the Fishjam conference: video or audio-only,
-- app-only or not, public, private or linked to an event. Calls keep their
-- own media path and can never be marked fishjam-webrtc.
--
-- Rooms already on MoQ keep MoQ until they end. media_transport stays
-- immutable (guard_lynk_media_transport), so no live room changes transport.
begin;

alter table public.video_rooms add constraint lynk_rtc_lynk_only
  check (media_transport <> 'fishjam-webrtc' or room_kind is not distinct from 'lynk') not valid;
alter table public.video_rooms validate constraint lynk_rtc_lynk_only;
-- The new check is strictly wider, so every row that passed the old one passes.
alter table public.video_rooms drop constraint lynk_rtc_web_video_only;

-- Same as 20261208211832_lynk_rtc_conference.sql, without the refusal of
-- rooms that an event links to. Event admission (tickets, staff, schedule) is
-- decided before this lock, by video_join_room and lynk_admit_member_atomic.
-- CREATE OR REPLACE keeps the existing service_role-only grants.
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
     or (r.ends_at is not null and r.ends_at <= clock_timestamp()) then return; end if;
  select * into m from public.video_room_members
    where video_room_members.room_id = r.id and user_id = p_user_id order by id limit 1 for update;
  if not found or m.status is distinct from 'active' or m.role is null or m.role not in ('host','co-host','speaker','participant')
    or public.is_user_banned_from_room(p_user_id, r.id) then return; end if;
  return query select m.id, r.id, m.role::text, r.fishjam_room_id, m.rtc_peer_id;
end
$$;

commit;
