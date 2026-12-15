begin;

create function public.event_lynk_uses_room_id(p_room_id integer)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from public.video_rooms r join public.events e on e.lynk_room_id = r.uuid
    where r.id = p_room_id and r.room_kind = 'lynk');
$$;

-- Applies to admission and re-admission while leaving role and media ownership alone.
create function public.require_event_lynk_attendee_alias()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare next_label integer;
begin
  if new.role in ('host', 'co-host') or not public.event_lynk_uses_room_id(new.room_id)
    or exists(select 1 from public.video_rooms r where r.id = new.room_id and r.created_by = new.user_id)
  then return new; end if;
  new.is_anonymous := true;
  if nullif(btrim(new.anon_label), '') is null then
    -- The admission path already holds this room's capacity lock. Do the
    -- same here for any other writer establishing a new attendee identity.
    perform 1 from public.video_rooms where id = new.room_id for update;
    select coalesce(max(regexp_replace(lower(btrim(m.anon_label)), '^anon( lynk)? ', '')::integer), 0) + 1
    into next_label from public.video_room_members m
    where m.room_id = new.room_id and lower(btrim(m.anon_label)) ~ '^anon( lynk)? [0-9]{1,8}$';
    new.anon_label := 'Anon ' || next_label::text;
  end if;
  return new;
end;
$$;
create trigger require_event_lynk_attendee_alias before insert or update of status, role, is_anonymous, anon_label
on public.video_room_members for each row execute function public.require_event_lynk_attendee_alias();

update public.video_room_members m set is_anonymous = true
where not m.is_anonymous and m.role not in ('host', 'co-host')
  and public.event_lynk_uses_room_id(m.room_id)
  and not exists(select 1 from public.video_rooms r where r.id = m.room_id and r.created_by = m.user_id);

create function public.event_lynk_event_handle(p_room_id integer, p_user_id text)
returns text language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((select 'member:' || m.id from public.video_room_members m
    where m.room_id = p_room_id and m.user_id = p_user_id and m.is_anonymous
      and public.event_lynk_uses_room_id(p_room_id)), p_user_id);
$$;

-- Raw Better Auth ids must never go out over the room-wide Realtime feed.
create function public.mask_event_lynk_room_event()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  new.actor_id := public.event_lynk_event_handle(new.room_id, new.actor_id);
  new.target_id := public.event_lynk_event_handle(new.room_id, new.target_id);
  return new;
end;
$$;
create trigger mask_event_lynk_room_event before insert or update of actor_id, target_id on public.video_room_events
for each row execute function public.mask_event_lynk_room_event();
update public.video_room_events e set actor_id = e.actor_id, target_id = e.target_id
where public.event_lynk_uses_room_id(e.room_id);

create function public.my_lynk_event_handle(p_room_id integer)
returns text language sql stable security definer set search_path = public, pg_temp
as $$ select public.event_lynk_event_handle(p_room_id, auth.jwt()->>'sub'); $$;

drop policy video_room_events_select_participant on public.video_room_events;
create policy video_room_events_select_participant on public.video_room_events for select to authenticated
using (
  target_id = (select auth.jwt()->>'sub') or actor_id = (select auth.jwt()->>'sub')
  or target_id = public.my_lynk_event_handle(room_id) or actor_id = public.my_lynk_event_handle(room_id)
  or public.viewer_admitted_to_lynk_room(room_id) or public.viewer_hosts_lynk_room(room_id)
);

-- Structured mentions used to carry raw usernames even when the user id was
-- masked. Event-room chat keeps plain text and threads, but not profile metadata.
create function public.strip_event_lynk_comment_profile_metadata()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if exists(select 1 from public.video_rooms r where r.uuid::text = new.room_id and public.event_lynk_uses_room_id(r.id))
    then new.mentions := '[]'::jsonb; end if;
  return new;
end;
$$;
create trigger strip_event_lynk_comment_profile_metadata before insert or update of mentions
on public.room_comments for each row execute function public.strip_event_lynk_comment_profile_metadata();
update public.room_comments c set
  author_handle = case when c.author_handle ~ '^(member|legacy-comment):[0-9]+$' then c.author_handle
    else coalesce(public.room_comment_author_handle(c.room_id, c.author_id), 'legacy-comment:' || c.id) end,
  mentions = '[]'::jsonb
where exists (select 1 from public.video_rooms r where r.uuid::text = c.room_id and public.event_lynk_uses_room_id(r.id));

revoke all on function public.event_lynk_uses_room_id(integer), public.require_event_lynk_attendee_alias(),
  public.mask_event_lynk_room_event(), public.strip_event_lynk_comment_profile_metadata() from public, anon, authenticated;
revoke all on function public.event_lynk_event_handle(integer, text), public.my_lynk_event_handle(integer) from public, anon, authenticated;
grant execute on function public.event_lynk_event_handle(integer, text), public.event_lynk_uses_room_id(integer) to service_role;

-- The public event page must not offer a second way to identify attendees.
-- Keep the existing organizer rules for ordinary events.
create or replace function public.guard_event_attendee_opt_out()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.lynk_room_id is not null and exists
    (select 1 from public.video_rooms r where r.uuid = new.lynk_room_id and r.room_kind = 'lynk') then
    new.hide_attendees := true;
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.hide_attendees and not (
      coalesce(auth.jwt()->>'role', '') = 'service_role'
      or (coalesce(auth.jwt()->>'role', '') = 'authenticated'
        and new.host_id is not distinct from nullif(auth.jwt()->>'sub', '')
        and nullif(auth.jwt()->>'sub', '') is not null)
    ) then
      raise exception 'Only the organizer may set attendee privacy' using errcode = '42501';
    end if;
  elsif new.hide_attendees is distinct from old.hide_attendees
    and not public.can_manage_event_attendance(old.id) then
    raise exception 'Only the organizer may change attendee privacy' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_event_attendee_opt_out() from public, anon, authenticated;
drop trigger if exists guard_event_attendee_opt_out on public.events;
create trigger guard_event_attendee_opt_out before insert or update of hide_attendees, lynk_room_id on public.events
for each row execute function public.guard_event_attendee_opt_out();
update public.events e set hide_attendees = true
where not e.hide_attendees and exists (select 1 from public.video_rooms r where r.uuid = e.lynk_room_id and r.room_kind = 'lynk');

-- Events can be linked after a room exists. Seal any existing attendees and
-- legacy metadata in that same transaction before the new event is visible.
create function public.seal_new_event_lynk_link()
returns trigger language plpgsql security definer set search_path=public, pg_temp
as $$
declare room_key integer;
begin
  if new.lynk_room_id is null then return new; end if;
  if tg_op = 'UPDATE' and old.lynk_room_id is not distinct from new.lynk_room_id then return new; end if;
  select id into room_key from public.video_rooms where uuid = new.lynk_room_id and room_kind = 'lynk' for update;
  if room_key is null then return new; end if;
  update public.video_room_members set is_anonymous = true
    where room_id = room_key and not is_anonymous and role not in ('host', 'co-host')
    and user_id not in (select created_by from public.video_rooms where id = room_key);
  update public.video_room_events set actor_id = actor_id, target_id = target_id where room_id = room_key;
  update public.room_comments c set
    author_handle = case when c.author_handle ~ '^(member|legacy-comment):[0-9]+$' then c.author_handle
      else coalesce(public.room_comment_author_handle(c.room_id, c.author_id), 'legacy-comment:' || c.id) end,
    mentions = '[]'::jsonb
    where c.room_id = new.lynk_room_id::text;
  return new;
end;
$$;
revoke all on function public.seal_new_event_lynk_link() from public, anon, authenticated;
create trigger seal_new_event_lynk_link after insert or update of lynk_room_id on public.events
for each row execute function public.seal_new_event_lynk_link();
grant execute on function public.my_lynk_event_handle(integer) to authenticated;
commit;
