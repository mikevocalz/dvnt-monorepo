-- Additive conference opt-in. Existing rooms/clients remain on MoQ. Only the
-- trusted create edge function may put a NEW private video room on Fishjam RTC.
begin;

alter table public.video_rooms add column media_transport text not null default 'moq'
  check (media_transport in ('moq', 'fishjam-webrtc'));
alter table public.video_rooms add constraint lynk_rtc_private_video_only
  check (media_transport <> 'fishjam-webrtc' or
    (room_kind is not distinct from 'lynk' and has_video is true and is_public is false and app_only is false));
alter table public.video_room_members add column rtc_peer_id text;

-- Assigned provider IDs are opaque (not credentials or a profile). Preserve
-- the existing room-scoped RLS and still never grant user_id or writes.
grant select (rtc_peer_id) on public.video_room_members to authenticated;

create function public.guard_lynk_media_transport()
returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if old.media_transport is distinct from new.media_transport then
    raise exception 'A room cannot change its media transport';
  end if;
  return new;
end
$$;
create trigger lynk_media_transport_immutable
before update of media_transport on public.video_rooms
for each row execute function public.guard_lynk_media_transport();

-- A prior invitation cannot reactivate a removed RTC peer. Enforce this
-- under the membership row lock as well as at Edge (concurrent joins).
create function public.guard_lynk_rtc_kick()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if old.status = 'kicked' and new.status = 'active' and exists (
    select 1 from public.video_rooms r where r.id = old.room_id and r.media_transport = 'fishjam-webrtc'
  ) then
    raise exception 'Kicked member cannot rejoin this video room';
  end if;
  return new;
end
$$;
create trigger lynk_rtc_kick_is_final
before update of status on public.video_room_members
for each row execute function public.guard_lynk_rtc_kick();

create table public.lynk_rtc_media_leases (
  room_id integer primary key references public.video_rooms(id) on delete cascade,
  user_id text not null,
  lease_id uuid not null,
  expires_at timestamptz not null
);
alter table public.lynk_rtc_media_leases enable row level security;
revoke all on table public.lynk_rtc_media_leases from public, anon, authenticated;
grant select, insert, update, delete on table public.lynk_rtc_media_leases to service_role;

-- Re-read and lock both authority rows. Called separately at claim, at the
-- first provider room bind, and again before any credential can leave Edge.
create function public.lock_lynk_rtc_publisher(p_room_uuid uuid, p_user_id text)
returns table(member_id integer, room_id integer, publisher_role text, provider_room_id text, old_peer_id text)
language plpgsql set search_path = public, pg_temp
as $$
declare
  r public.video_rooms%rowtype;
  m public.video_room_members%rowtype;
begin
  select * into r from public.video_rooms where uuid = p_room_uuid for update;
  if not found or r.media_transport <> 'fishjam-webrtc' or r.status is distinct from 'open'
     or (r.ends_at is not null and r.ends_at <= clock_timestamp())
     or exists (select 1 from public.events where lynk_room_id = r.uuid) then return; end if;
  select * into m from public.video_room_members
    where video_room_members.room_id = r.id and user_id = p_user_id order by id limit 1 for update;
  if not found or m.status is distinct from 'active' or m.role is null or m.role not in ('host','co-host','speaker','participant')
    or public.is_user_banned_from_room(p_user_id, r.id) then return; end if;
  return query select m.id, r.id, m.role::text, r.fishjam_room_id, m.rtc_peer_id;
end
$$;

create function public.claim_lynk_rtc_media(p_room_uuid uuid, p_user_id text, p_lease_id uuid)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare a record;
begin
  select * into a from public.lock_lynk_rtc_publisher(p_room_uuid,p_user_id);
  if not found then return jsonb_build_object('ok',false,'reason','forbidden'); end if;
  if exists (select 1 from public.lynk_rtc_media_leases
      where room_id = a.room_id and expires_at > clock_timestamp()) then
    return jsonb_build_object('ok',false,'reason','pending');
  end if;
  insert into public.lynk_rtc_media_leases(room_id,user_id,lease_id,expires_at)
      values(a.room_id,p_user_id,p_lease_id,clock_timestamp()+interval '55 seconds')
    on conflict(room_id) do update set user_id = excluded.user_id,
      lease_id = excluded.lease_id, expires_at = excluded.expires_at;
  return jsonb_build_object('ok',true,'role',a.publisher_role,'roomId',a.provider_room_id,
    'previousPeerId',a.old_peer_id);
end
$$;

create function public.bind_lynk_rtc_room(p_room_uuid uuid,p_user_id text,p_lease_id uuid,p_fishjam_room_id text)
returns boolean language plpgsql set search_path = public, pg_temp
as $$
declare a record;
begin
  select * into a from public.lock_lynk_rtc_publisher(p_room_uuid,p_user_id);
  if not found or p_fishjam_room_id is null or p_fishjam_room_id !~ '^[A-Za-z0-9_-]{1,128}$'
    or a.provider_room_id is not null
    or not exists (select 1 from public.lynk_rtc_media_leases l
        where l.room_id = a.room_id and l.user_id = p_user_id and l.lease_id = p_lease_id and l.expires_at > clock_timestamp())
    then return false; end if;
  update public.video_rooms set fishjam_room_id = p_fishjam_room_id where id = a.room_id;
  return found;
end
$$;

create function public.commit_lynk_rtc_peer(p_room_uuid uuid,p_user_id text,p_lease_id uuid,p_fishjam_room_id text,p_peer_id text)
returns text language plpgsql set search_path = public, pg_temp
as $$
declare a record;
begin
  select * into a from public.lock_lynk_rtc_publisher(p_room_uuid,p_user_id);
  if not found or a.provider_room_id is null or a.provider_room_id is distinct from p_fishjam_room_id
    or p_peer_id is null or p_peer_id !~ '^[A-Za-z0-9_-]{1,128}$'
    or not exists (select 1 from public.lynk_rtc_media_leases l
        where l.room_id = a.room_id and l.user_id = p_user_id and l.lease_id = p_lease_id and l.expires_at > clock_timestamp())
    then return null; end if;
  update public.video_room_members set rtc_peer_id = p_peer_id where id = a.member_id;
  return a.publisher_role;
end
$$;

create function public.release_lynk_rtc_media(p_room_uuid uuid,p_user_id text,p_lease_id uuid)
returns void language sql set search_path = public, pg_temp
as $$
  delete from public.lynk_rtc_media_leases l using public.video_rooms r
    where r.uuid = p_room_uuid and r.id = l.room_id and l.user_id = p_user_id and l.lease_id = p_lease_id;
$$;

revoke all on function public.lock_lynk_rtc_publisher(uuid,text),
  public.claim_lynk_rtc_media(uuid,text,uuid), public.bind_lynk_rtc_room(uuid,text,uuid,text),
  public.commit_lynk_rtc_peer(uuid,text,uuid,text,text), public.release_lynk_rtc_media(uuid,text,uuid)
  from public, anon, authenticated;
grant execute on function public.lock_lynk_rtc_publisher(uuid,text),
  public.claim_lynk_rtc_media(uuid,text,uuid), public.bind_lynk_rtc_room(uuid,text,uuid,text),
  public.commit_lynk_rtc_peer(uuid,text,uuid,text,text), public.release_lynk_rtc_media(uuid,text,uuid)
  to service_role;

-- PostgreSQL requires recreation to append a result column. This is atomic,
-- keeps the existing audience and anonymous handles, and leaves old callers
-- reading the same fields. No secrets are returned.
drop function public.lynk_room_roster(integer,integer);
create function public.lynk_room_roster(p_room_id integer,p_member_id integer default null)
returns table(member_id integer,room_id integer,user_id text,role varchar,status varchar,
    hand_raised boolean,joined_at timestamptz,left_at timestamptz,is_anonymous boolean,anon_label text,rtc_peer_id text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select m.id,m.room_id,
    case when not m.is_anonymous or m.user_id = (select auth.jwt()->>'sub')
      then m.user_id else 'member:' || m.id::text end,
    m.role::varchar,m.status::varchar,m.hand_raised,m.joined_at,m.left_at,m.is_anonymous,m.anon_label,
    case when m.status = 'active' and m.role in ('host','co-host','speaker','participant') then m.rtc_peer_id end
  from public.video_room_members m where m.room_id = p_room_id
    and (p_member_id is null or m.id = p_member_id)
    and (public.viewer_in_lynk_room(p_room_id) or public.viewer_hosts_lynk_room(p_room_id))
  order by m.id;
$$;
revoke all on function public.lynk_room_roster(integer,integer) from public, anon;
grant execute on function public.lynk_room_roster(integer,integer) to authenticated, service_role;

commit;
