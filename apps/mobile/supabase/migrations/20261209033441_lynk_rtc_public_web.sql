-- Allow newly created public browser video Lynks to opt into the same
-- authenticated conference transport. Never rewrite the transport of a room.
begin;

alter table public.video_rooms add constraint lynk_rtc_web_video_only
  check (media_transport <> 'fishjam-webrtc' or
    (room_kind is not distinct from 'lynk' and has_video is true
      and is_public is not null and app_only is false)) not valid;
alter table public.video_rooms validate constraint lynk_rtc_web_video_only;
alter table public.video_rooms drop constraint lynk_rtc_private_video_only;

commit;
