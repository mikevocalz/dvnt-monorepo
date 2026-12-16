-- Mutable presentation only; peer ids, profile ids and anonymous handles are immutable.
begin;
alter table public.video_room_members
  add column room_nickname text,
  add column room_avatar_preset text,
  add constraint lynk_room_nickname_valid check (
    room_nickname is null or room_nickname ~ '^[A-Za-z0-9][A-Za-z0-9 ._''-]{0,23}$'),
  add constraint lynk_room_avatar_valid check (
    room_avatar_preset is null or room_avatar_preset in ('nova','ember','pixel','onyx','orbit','ivy'));

-- Extend the privacy-filtered projection without changing the existing RPC's signature.
create function public.lynk_room_roster_with_appearance(p_room_id integer)
returns table(member_id integer, room_id integer, user_id text, role varchar, status varchar,
    hand_raised boolean, joined_at timestamptz, left_at timestamptz, is_anonymous boolean,
    anon_label text, rtc_peer_id text, room_nickname text, room_avatar_preset text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select r.*, case when r.is_anonymous then m.room_nickname end,
    case when r.is_anonymous then m.room_avatar_preset end
  from public.lynk_room_roster(p_room_id) r
  join public.video_room_members m on m.id = r.member_id;
$$;

create function public.lynk_set_my_room_appearance(p_room_id integer, p_member_id integer, p_nickname text, p_preset text)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare actor text := auth.jwt()->>'sub';
begin
  if actor is null then return false; end if;
  update public.video_room_members m
  set room_nickname = nullif(btrim(p_nickname), ''), room_avatar_preset = p_preset
  where m.id = p_member_id and m.room_id = p_room_id and m.user_id = actor
    and m.status = 'active' and m.is_anonymous
    and public.viewer_admitted_to_lynk_room(p_room_id)
    and exists (select 1 from public.video_rooms r where r.id = m.room_id and r.room_kind = 'lynk' and r.status = 'open'
      and (r.ends_at is null or r.ends_at > now()));
  return found;
end;
$$;

revoke all on function public.lynk_room_roster_with_appearance(integer) from public, anon;
revoke all on function public.lynk_set_my_room_appearance(integer, integer, text, text) from public, anon;
grant execute on function public.lynk_room_roster_with_appearance(integer) to authenticated, service_role;
grant execute on function public.lynk_set_my_room_appearance(integer, integer, text, text) to authenticated;
commit;
