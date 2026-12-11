-- Audio guests keep the participant seat/RTC identity. "speaker" grants only
-- stage access, never co-host authority. No existing rows are rewritten.
begin;

create or replace function public.lynk_set_audio_speaker(
  p_room_id integer,
  p_actor_id text,
  p_target_id text,
  p_allow boolean
) returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare
  r public.video_rooms%rowtype;
  m public.video_room_members%rowtype;
  next_role text;
begin
  if p_room_id is null or nullif(btrim(p_actor_id), '') is null
     or nullif(btrim(p_target_id), '') is null or p_allow is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid_input');
  end if;
  if p_actor_id = p_target_id then
    return jsonb_build_object('ok', false, 'reason', 'self_target');
  end if;

  -- Same lock order as admission and co-host changes. No seat, identity,
  -- token, or co-host invite is modified by speaking permission.
  select * into r from public.video_rooms where id = p_room_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'room_not_found');
  end if;
  if r.room_kind is distinct from 'lynk' or r.has_video is distinct from false then
    return jsonb_build_object('ok', false, 'reason', 'not_audio_room');
  end if;
  if r.status is distinct from 'open' or r.ends_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'room_ended');
  end if;
  perform 1 from public.video_room_members where room_id = r.id
    and user_id = p_actor_id and status = 'active' and role = 'host'
    for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_host');
  end if;

  select * into m from public.video_room_members where room_id = r.id
    and user_id = p_target_id and status = 'active' for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'target_not_active');
  end if;
  if m.role is null or m.role not in ('participant', 'speaker') then
    return jsonb_build_object('ok', false, 'reason', 'not_stage_guest');
  end if;

  next_role := case when p_allow then 'speaker' else 'participant' end;
  if m.role = next_role then
    return jsonb_build_object('ok', true, 'changed', false, 'oldRole', m.role, 'newRole', next_role);
  end if;
  update public.video_room_members set role = next_role, hand_raised = false where id = m.id;
  return jsonb_build_object('ok', true, 'changed', true, 'oldRole', m.role, 'newRole', next_role);
end;
$function$;

revoke all on function public.lynk_set_audio_speaker(integer, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.lynk_set_audio_speaker(integer, text, text, boolean)
  to service_role;

commit;
