-- Fishjam room and peer identifiers are opaque. Keep their URL-safe alphabet,
-- but accept the multi-part IDs returned by the current provider.
-- CREATE OR REPLACE retains existing grants and every lease/admission check.
begin;

create or replace function public.bind_lynk_rtc_room(p_room_uuid uuid,p_user_id text,p_lease_id uuid,p_fishjam_room_id text)
returns boolean language plpgsql set search_path = public, pg_temp
as $$
declare a record;
begin
  select * into a from public.lock_lynk_rtc_publisher(p_room_uuid,p_user_id);
  if not found or p_fishjam_room_id is null or (length(p_fishjam_room_id) not between 1 and 512 or p_fishjam_room_id ~ '[^A-Za-z0-9_-]')
    or a.provider_room_id is not null
    or not exists (select 1 from public.lynk_rtc_media_leases l
        where l.room_id = a.room_id and l.user_id = p_user_id and l.lease_id = p_lease_id and l.expires_at > clock_timestamp())
    then return false; end if;
  update public.video_rooms set fishjam_room_id = p_fishjam_room_id where id = a.room_id;
  return found;
end
$$;

create or replace function public.commit_lynk_rtc_peer(p_room_uuid uuid,p_user_id text,p_lease_id uuid,p_fishjam_room_id text,p_peer_id text)
returns text language plpgsql set search_path = public, pg_temp
as $$
declare a record;
begin
  select * into a from public.lock_lynk_rtc_publisher(p_room_uuid,p_user_id);
  if not found or a.provider_room_id is null or a.provider_room_id is distinct from p_fishjam_room_id
    or p_peer_id is null or (length(p_peer_id) not between 1 and 512 or p_peer_id ~ '[^A-Za-z0-9_-]')
    or not exists (select 1 from public.lynk_rtc_media_leases l
        where l.room_id = a.room_id and l.user_id = p_user_id and l.lease_id = p_lease_id and l.expires_at > clock_timestamp())
    then return null; end if;
  update public.video_room_members set rtc_peer_id = p_peer_id where id = a.member_id;
  return a.publisher_role;
end
$$;

commit;
