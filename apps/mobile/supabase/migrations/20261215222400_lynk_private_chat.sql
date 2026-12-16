-- Room DMs are not account DMs. No direct table access or Realtime publication.
begin;
create table public.lynk_private_messages (
  id bigint generated always as identity primary key,
  room_id integer not null references public.video_rooms(id) on delete cascade,
  sender_member_id integer not null references public.video_room_members(id) on delete cascade,
  recipient_member_id integer not null references public.video_room_members(id) on delete cascade,
  request_id uuid not null,
  body text not null check (char_length(body) between 1 and 800 and body !~ '^[[:space:]]*$'),
  created_at timestamptz not null default now(),
  check (sender_member_id <> recipient_member_id),
  unique (sender_member_id, request_id)
);
create index lynk_private_messages_outbox on public.lynk_private_messages(room_id, sender_member_id, id desc);
create index lynk_private_messages_inbox on public.lynk_private_messages(room_id, recipient_member_id, id desc);
alter table public.lynk_private_messages enable row level security;
revoke all on table public.lynk_private_messages from public, anon, authenticated, service_role;

-- Internal authorization helper. Also deny if either attendee blocked the other.
create function public.lynk_dm_peers(p_room_id integer, p_self_member_id integer)
returns table(member_id integer)
language sql stable security definer set search_path = public, pg_temp
as $$
  select peer.id
  from public.video_room_members own
  join public.video_rooms r on r.id = own.room_id
  join public.video_room_members peer on peer.room_id = own.room_id and peer.id <> own.id
  join public.users ua on ua.auth_id = own.user_id
  join public.users ub on ub.auth_id = peer.user_id
  where own.id = p_self_member_id and own.room_id = p_room_id
    and own.user_id = auth.jwt()->>'sub' and own.status = 'active'
    and peer.status = 'active'
    and r.room_kind = 'lynk' and r.status = 'open' and (r.ends_at is null or r.ends_at > now())
    and public.viewer_admitted_to_lynk_room(p_room_id)
    and not exists (select 1 from public.video_room_bans b
      where b.room_id = p_room_id and b.user_id = peer.user_id
        and (b.expires_at is null or b.expires_at > now()))
    and not exists (select 1 from public.blocks b
      where (b.blocker_id = ua.id and b.blocked_id = ub.id)
         or (b.blocker_id = ub.id and b.blocked_id = ua.id));
$$;
revoke all on function public.lynk_dm_peers(integer, integer) from public, anon, authenticated;

-- With no peer selected, return just the latest message per conversation.
-- With a peer selected, return the newest 100 messages for that pair only.
create function public.lynk_private_chat_read(p_room_id integer, p_self_member_id integer, p_peer_member_id integer default null)
returns table(message_id bigint, peer_member_id integer, mine boolean, body text, created_at timestamptz)
language sql stable security definer set search_path = public, pg_temp
as $$
  with allowed as materialized (select member_id from public.lynk_dm_peers(p_room_id, p_self_member_id)),
  visible as (
    select m.id, p.member_id as peer_id, true as own_message, m.body, m.created_at
    from public.lynk_private_messages m join allowed p on p.member_id = m.recipient_member_id
    where m.room_id = p_room_id and m.sender_member_id = p_self_member_id
      and (p_peer_member_id is null or p.member_id = p_peer_member_id)
    union all
    select m.id, p.member_id as peer_id, false as own_message, m.body, m.created_at
    from public.lynk_private_messages m join allowed p on p.member_id = m.sender_member_id
    where m.room_id = p_room_id and m.recipient_member_id = p_self_member_id
      and (p_peer_member_id is null or p.member_id = p_peer_member_id)
  ), numbered as (
    select *, case when p_peer_member_id is null then row_number() over (partition by peer_id order by id desc) else 1 end as ordinal
    from visible
  )
  select id, peer_id, own_message, numbered.body, numbered.created_at
  from numbered where ordinal = 1 order by id desc limit 100;
$$;

create function public.lynk_private_chat_send(p_room_id integer, p_self_member_id integer,
    p_peer_member_id integer, p_request_id uuid, p_body text)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare cleaned text := btrim(p_body);
begin
  if cleaned is null or char_length(cleaned) not between 1 and 800 or cleaned ~ '^[[:space:]]*$'
    or p_request_id is null then return false; end if;
  if not exists(select 1 from public.lynk_dm_peers(p_room_id, p_self_member_id)
    where member_id = p_peer_member_id) then return false; end if;

  -- Keep retry idempotency and rate limiting correct under concurrent sends.
  perform pg_advisory_xact_lock(14260, p_self_member_id);
  if not exists(select 1 from public.lynk_dm_peers(p_room_id, p_self_member_id)
    where member_id = p_peer_member_id) then return false; end if;
  if exists (select 1 from public.lynk_private_messages
    where sender_member_id = p_self_member_id and request_id = p_request_id) then
    return exists(select 1 from public.lynk_private_messages
      where sender_member_id = p_self_member_id and request_id = p_request_id
        and room_id = p_room_id and recipient_member_id = p_peer_member_id and body = cleaned);
  end if;
  if (select count(*) from public.lynk_private_messages where sender_member_id = p_self_member_id
    and room_id = p_room_id and created_at > now() - interval '10 seconds') >= 8 then return false; end if;
  insert into public.lynk_private_messages (room_id, sender_member_id, recipient_member_id, request_id, body)
    values (p_room_id, p_self_member_id, p_peer_member_id, p_request_id, cleaned);
  return true;
end;
$$;

revoke all on function public.lynk_private_chat_read(integer, integer, integer) from public, anon;
revoke all on function public.lynk_private_chat_send(integer, integer, integer, uuid, text) from public, anon;
grant execute on function public.lynk_private_chat_read(integer, integer, integer) to authenticated;
grant execute on function public.lynk_private_chat_send(integer, integer, integer, uuid, text) to authenticated;
commit;
