-- Apply after deploying process-event-lynk-lifecycle with its RTC expiry scope.
begin;

alter table public.video_rooms add column rtc_close_attempt_at timestamptz;
alter table public.video_rooms add column rtc_closed_at timestamptz;
create index lynk_rtc_provider_cleanup on public.video_rooms (rtc_close_attempt_at nulls first,id)
  where media_transport = 'fishjam-webrtc' and fishjam_room_id is not null and rtc_closed_at is null;

-- Only terminal rooms (or open RTC rooms whose immutable-at-open duration is
-- already over) may reach the provider DELETE path. Close the application room
-- under its lock before calling Fishjam, so no new grant can race the sweep.
create function public.claim_lynk_rtc_provider_cleanup()
returns table(room_id integer,provider_room_id text)
language plpgsql set search_path = public, pg_temp as $$
declare
  r record;
begin
  for r in
    select room.id,room.created_by,room.status,room.fishjam_room_id
      from public.video_rooms room
      where room.media_transport = 'fishjam-webrtc' and room.fishjam_room_id is not null
        and room.rtc_closed_at is null
        and (room.rtc_close_attempt_at is null or room.rtc_close_attempt_at < clock_timestamp()-interval '50 seconds')
        and (room.status in ('ended','closed') or
             (room.status = 'open' and room.ends_at <= clock_timestamp()))
      order by room.rtc_close_attempt_at nulls first,room.id limit 16
      for update of room skip locked
  loop
    if r.status = 'open' then
      update public.video_room_members set status='left',left_at=clock_timestamp(),hand_raised=false
        where video_room_members.room_id=r.id and status='active';
      insert into public.video_room_events(room_id,type,actor_id,payload)
        values(r.id,'room_ended',r.created_by,jsonb_build_object('reason','session_expired'));
      update public.video_rooms set status='ended',ended_at=clock_timestamp(),participant_count=0
        where id=r.id;
    end if;
    update public.video_rooms set rtc_close_attempt_at=clock_timestamp() where id=r.id;
    room_id := r.id;
    provider_room_id := r.fishjam_room_id;
    return next;
  end loop;
end
$$;
revoke all on function public.claim_lynk_rtc_provider_cleanup() from public,anon,authenticated;
grant execute on function public.claim_lynk_rtc_provider_cleanup() to service_role;

alter table public.video_room_members add column rtc_revoke_attempt_at timestamptz;
alter table public.video_room_members add column rtc_revoked_at timestamptz;
create function public.reset_lynk_rtc_peer_cleanup()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.rtc_peer_id is distinct from old.rtc_peer_id then
    new.rtc_revoke_attempt_at := null;
    new.rtc_revoked_at := null;
  end if;
  return new;
end
$$;
create trigger lynk_rtc_peer_cleanup_per_mapping
before update of rtc_peer_id on public.video_room_members for each row
execute function public.reset_lynk_rtc_peer_cleanup();
create index lynk_rtc_peer_cleanup on public.video_room_members (rtc_revoke_attempt_at nulls first,id)
  where rtc_peer_id is not null and rtc_revoked_at is null;

-- Retry a failed kick/ban at the provider without evicting innocent peers or
-- delaying room expiry. Authoritative membership/ban status and peer IDs only.
create function public.claim_lynk_rtc_peer_cleanup()
returns table(member_id integer,provider_room_id text,provider_peer_id text)
language plpgsql set search_path = public, pg_temp as $$
declare m record;
begin
  for m in
    select member.id,member.rtc_peer_id,room.fishjam_room_id
    from public.video_room_members member join public.video_rooms room on room.id=member.room_id
    where room.media_transport='fishjam-webrtc' and room.status='open' and room.fishjam_room_id is not null
      and member.rtc_peer_id is not null and member.rtc_revoked_at is null
      and (member.rtc_revoke_attempt_at is null or member.rtc_revoke_attempt_at < clock_timestamp()-interval '50 seconds')
      and (member.status in ('kicked','banned') or public.is_user_banned_from_room(member.user_id,room.id))
    order by member.rtc_revoke_attempt_at nulls first,member.id limit 8
    for update of member skip locked
  loop
    update public.video_room_members set rtc_revoke_attempt_at=clock_timestamp() where id=m.id;
    member_id := m.id;
    provider_room_id := m.fishjam_room_id;
    provider_peer_id := m.rtc_peer_id;
    return next;
  end loop;
end
$$;
revoke all on function public.claim_lynk_rtc_peer_cleanup() from public,anon,authenticated;
grant execute on function public.claim_lynk_rtc_peer_cleanup() to service_role;

create function public.cron_lynk_rtc_provider_cleanup()
returns void language plpgsql security definer set search_path = '' as $$
declare v_secret text;
begin
  -- Do not dispatch or incur Edge work when no closed/expired RTC media exists.
  if not exists (
    select 1 from public.video_rooms room
      where room.media_transport = 'fishjam-webrtc' and room.fishjam_room_id is not null
        and room.rtc_closed_at is null
        and (room.rtc_close_attempt_at is null or room.rtc_close_attempt_at < clock_timestamp()-interval '50 seconds')
        and (room.status in ('ended','closed') or
             (room.status = 'open' and room.ends_at <= clock_timestamp()))
  ) and not exists (
    select 1 from public.video_room_members member join public.video_rooms room on room.id=member.room_id
    where room.media_transport='fishjam-webrtc' and room.status='open' and room.fishjam_room_id is not null
      and member.rtc_peer_id is not null and member.rtc_revoked_at is null
      and (member.rtc_revoke_attempt_at is null or member.rtc_revoke_attempt_at < clock_timestamp()-interval '50 seconds')
      and (member.status in ('kicked','banned') or public.is_user_banned_from_room(member.user_id,room.id))
  ) then return; end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name='CRON_SECRET' limit 1;
  if v_secret is null then
    raise warning 'cron_lynk_rtc_provider_cleanup: CRON_SECRET missing';
    return;
  end if;
  perform net.http_post(
    url:='https://npfjanxturvmjyevoyfo.supabase.co/functions/v1/process-event-lynk-lifecycle',
    headers:=jsonb_build_object('Content-Type','application/json','x-cron-secret',v_secret),
    body:=jsonb_build_object('scope','rtcMediaExpiry'),
    timeout_milliseconds:=45000
  );
end
$$;
revoke all on function public.cron_lynk_rtc_provider_cleanup() from public,anon,authenticated;
grant execute on function public.cron_lynk_rtc_provider_cleanup() to service_role;

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('lynk-rtc-provider-cleanup-every-minute','* * * * *',
      'select public.cron_lynk_rtc_provider_cleanup();');
  end if;
end
$$;

commit;
