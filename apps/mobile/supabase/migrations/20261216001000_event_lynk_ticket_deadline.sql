-- One deadline for admission, listing, lifecycle and expiry. Do not restamp ends_at.
BEGIN;

CREATE OR REPLACE FUNCTION public.event_lynk_effective_deadline(e public.events, r public.video_rooms)
RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE
  duration_end timestamptz := r.ends_at;
  paid_inventory integer;
BEGIN
  IF e.start_date IS NULL THEN RETURN NULL; END IF;
  IF r.ends_at IS NOT NULL AND r.created_at IS NOT NULL THEN
    duration_end := greatest(e.start_date, r.created_at) + greatest(interval '0', r.ends_at - r.created_at);
  END IF;
  IF e.location_type = 'virtual' AND e.lynk_room_id IS NOT NULL THEN
    paid_inventory := public.paid_event_lynk_ticket_seats(e.id);
    IF paid_inventory IS NULL THEN
      RETURN least(e.end_date, duration_end, greatest(e.start_date, r.created_at) + interval '5 minutes');
    END IF;
    IF e.ticketing_enabled IS TRUE AND EXISTS (
      SELECT 1 FROM public.organizer_accounts o WHERE o.host_id::text = e.host_id::text
        AND o.stripe_account_id IS NOT NULL AND o.charges_enabled IS TRUE
    ) THEN
      RETURN coalesce(e.end_date, e.start_date + interval '6 hours');
    END IF;
  END IF;
  RETURN CASE WHEN e.end_date IS NULL THEN greatest(e.start_date + interval '6 hours', duration_end)
              ELSE least(e.end_date, duration_end) END;
END;
$fn$;
REVOKE ALL ON FUNCTION public.event_lynk_effective_deadline(public.events, public.video_rooms) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_lynk_effective_deadline(public.events, public.video_rooms) TO service_role;

CREATE OR REPLACE FUNCTION public.event_lynk_deadlines(p_event_ids integer[])
RETURNS TABLE(event_id integer, room_uuid uuid, deadline timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
  SELECT e.id, r.uuid, public.event_lynk_effective_deadline(e, r)
    FROM public.events e JOIN public.video_rooms r ON r.uuid = e.lynk_room_id
   WHERE e.id = ANY(p_event_ids);
$fn$;
REVOKE ALL ON FUNCTION public.event_lynk_deadlines(integer[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_lynk_deadlines(integer[]) TO service_role;

CREATE OR REPLACE FUNCTION public.lynk_admission_window_open(p_room_id integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  r public.video_rooms%ROWTYPE;
  e public.events%ROWTYPE;
  event_count integer;
  effective_end timestamptz;
BEGIN
  SELECT * INTO r FROM public.video_rooms WHERE id = p_room_id;
  IF NOT FOUND OR r.status IS DISTINCT FROM 'open' THEN RETURN false; END IF;
  SELECT count(*) INTO event_count FROM public.events WHERE lynk_room_id = r.uuid;
  IF event_count = 0 OR r.room_kind = 'call' THEN
    RETURN r.ends_at IS NULL OR now() < r.ends_at;
  END IF;
  -- Duplicate legacy links and an incomplete schedule fail closed, matching
  -- resolveEventRoomAccess. A lifecycle/manual room end is never reopened.
  IF event_count <> 1 THEN RETURN false; END IF;
  SELECT * INTO e FROM public.events WHERE lynk_room_id = r.uuid;
  IF e.start_date IS NULL OR coalesce(e.status, '') IN ('cancelled', 'deleted')
     OR EXISTS (SELECT 1 FROM public.event_lynk_lifecycle
       WHERE event_id = e.id AND state IN ('ended', 'cancelled')) THEN
    RETURN false;
  END IF;
  effective_end := public.event_lynk_effective_deadline(e, r);
  RETURN now() < effective_end;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sync_event_lynk_lifecycle(p_event_id integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $function$
DECLARE
  e public.events%ROWTYPE;
  r public.video_rooms%ROWTYPE;
  previous public.event_lynk_lifecycle%ROWTYPE;
  same_room boolean;
  next_state text;
  effective_end timestamptz;
  at_time timestamptz;
BEGIN
  SELECT * INTO e FROM public.events WHERE id = p_event_id FOR UPDATE;
  IF NOT FOUND OR e.lynk_room_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'event_unavailable', 'error', 'Event or Lynk room missing');
  END IF;
  SELECT * INTO r FROM public.video_rooms WHERE uuid = e.lynk_room_id FOR UPDATE;
  IF NOT FOUND OR r.room_kind IS DISTINCT FROM 'lynk'
     OR r.created_by IS DISTINCT FROM e.host_id OR r.is_public IS DISTINCT FROM false THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'room_ended', 'error', 'This event needs a valid private Lynk room');
  END IF;
  -- New links take the room lock in validate_event_lynk_room. Thus an
  -- attachment cannot race this duplicate check and the lifecycle write.
  IF (SELECT count(*) FROM public.events WHERE lynk_room_id = r.uuid) <> 1
     OR EXISTS (SELECT 1 FROM public.event_lynk_lifecycle WHERE room_uuid = r.uuid AND event_id <> e.id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'event_link_ambiguous', 'error', 'The event room link could not be verified');
  END IF;
  IF e.start_date IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'event_schedule_missing', 'error', 'The event schedule is not ready');
  END IF;
  SELECT * INTO previous FROM public.event_lynk_lifecycle WHERE event_id = e.id FOR UPDATE;
  same_room := previous.event_id IS NOT NULL AND previous.room_uuid = r.uuid;
  at_time := clock_timestamp();

  -- Same effective deadline as event-access.ts and the admission allocator.
  -- Do not rewrite ends_at: it retains the purchased plan's original length.
  effective_end := public.event_lynk_effective_deadline(e, r);
  next_state := CASE
    WHEN e.status IN ('cancelled', 'deleted') THEN 'cancelled'
    WHEN same_room AND previous.state IN ('ended', 'cancelled') THEN previous.state
    WHEN r.status IS DISTINCT FROM 'open' OR at_time >= effective_end THEN 'ended'
    WHEN same_room THEN previous.state
    ELSE 'scheduled' END;

  INSERT INTO public.event_lynk_lifecycle (
    event_id, room_uuid, state, scheduled_start, scheduled_end,
    live_at, started_by, ended_at, updated_at
  ) VALUES (
    e.id, r.uuid, next_state, e.start_date, effective_end,
    CASE WHEN same_room THEN previous.live_at ELSE NULL END,
    CASE WHEN same_room THEN previous.started_by ELSE NULL END,
    CASE WHEN next_state IN ('ended', 'cancelled')
      THEN coalesce(CASE WHEN same_room THEN previous.ended_at END, at_time) ELSE NULL END,
    at_time
  ) ON CONFLICT (event_id) DO UPDATE SET
    room_uuid = excluded.room_uuid, state = excluded.state,
    scheduled_start = excluded.scheduled_start, scheduled_end = excluded.scheduled_end,
    live_at = excluded.live_at, started_by = excluded.started_by,
    ended_at = excluded.ended_at, updated_at = excluded.updated_at;
  RETURN jsonb_build_object('ok', true, 'state', next_state);
END;
$function$;

CREATE OR REPLACE FUNCTION public.lynk_event_room_held_open(p_room_id integer)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  r public.video_rooms%ROWTYPE;
  e public.events%ROWTYPE;
  effective_end timestamptz;
BEGIN
  SELECT * INTO r FROM public.video_rooms WHERE id = p_room_id;
  IF NOT FOUND OR r.status IS DISTINCT FROM 'open' THEN RETURN false; END IF;
  SELECT * INTO e FROM public.events WHERE lynk_room_id = r.uuid;
  IF NOT FOUND OR e.location_type IS DISTINCT FROM 'virtual' OR e.start_date IS NULL
     OR coalesce(e.status, '') IN ('cancelled', 'deleted') THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.event_lynk_lifecycle l
              WHERE l.event_id = e.id AND l.room_uuid = r.uuid
                AND l.state IN ('ended', 'cancelled')) THEN
    RETURN false;
  END IF;
  effective_end := public.event_lynk_effective_deadline(e, r);
  RETURN clock_timestamp() < effective_end;
END;
$function$;

CREATE OR REPLACE FUNCTION public.expire_event_lynk_room(p_event_id integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e public.events%ROWTYPE;
  r public.video_rooms%ROWTYPE;
  effective_end timestamptz;
  did_end boolean;
BEGIN
  SELECT * INTO e FROM public.events WHERE id = p_event_id FOR UPDATE;
  IF NOT FOUND OR e.lynk_room_id IS NULL THEN RETURN false; END IF;
  SELECT * INTO r FROM public.video_rooms WHERE uuid = e.lynk_room_id FOR UPDATE;
  IF NOT FOUND OR r.room_kind IS DISTINCT FROM 'lynk' THEN RETURN false; END IF;
  IF e.start_date IS NULL AND coalesce(e.status, '') NOT IN ('cancelled','deleted') THEN RETURN false; END IF;
  effective_end := public.event_lynk_effective_deadline(e, r);
  IF coalesce(e.status, '') NOT IN ('cancelled','deleted') AND r.status = 'open' AND now() < effective_end THEN
    RETURN false;
  END IF;
  did_end := r.status = 'open';
  UPDATE public.video_rooms SET status = 'ended', ended_at = coalesce(ended_at, now()), participant_count = 0 WHERE id = r.id;
  UPDATE public.video_room_members SET status = 'left', left_at = now(), hand_raised = false
    WHERE room_id = r.id AND status = 'active';
  UPDATE public.video_room_tokens SET is_revoked = true, revoked_at = coalesce(revoked_at, now())
    WHERE room_id = r.id AND (is_revoked IS DISTINCT FROM true OR revoked_at IS NULL);
  IF did_end THEN
    INSERT INTO public.video_room_events(room_id, type, actor_id, payload)
      VALUES(r.id, 'room_ended', r.created_by, jsonb_build_object('reason', 'event_session_expired'));
  END IF;
  UPDATE public.event_lynk_lifecycle SET
    state = CASE WHEN e.status IN ('cancelled','deleted') THEN 'cancelled' ELSE 'ended' END,
    ended_at = coalesce(ended_at, now()), updated_at = now() WHERE event_id = e.id;
  RETURN did_end;
END;
$$;

-- The paid ten-minute no-show rule must not cancel a legitimate free five-minute event.
CREATE OR REPLACE FUNCTION public.event_lynk_no_show_kind(p_event_id integer)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  e public.events%ROWTYPE;
  l public.event_lynk_lifecycle%ROWTYPE;
  r public.video_rooms%ROWTYPE;
  at_time timestamptz := clock_timestamp();
  room_closed boolean;
  session_end timestamptz;
  absent_since timestamptz;
  stale_after CONSTANT interval := interval '3 minutes';
BEGIN
  SELECT * INTO e FROM public.events WHERE id = p_event_id;
  IF NOT FOUND OR e.location_type IS DISTINCT FROM 'virtual' OR e.lynk_room_id IS NULL
     OR e.ticketing_enabled IS NOT TRUE OR e.status::text NOT IN ('active', 'published')
     OR e.start_date IS NULL OR public.paid_event_lynk_ticket_seats(e.id) IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO l FROM public.event_lynk_lifecycle WHERE event_id = e.id;
  IF NOT FOUND OR l.room_uuid IS DISTINCT FROM e.lynk_room_id OR l.state IS NULL THEN
    RETURN NULL;
  END IF;
  IF l.live_at IS NULL AND l.started_by IS NULL THEN
    IF l.state IN ('scheduled', 'ready', 'ended') AND at_time >= e.start_date + interval '15 minutes' THEN
      RETURN 'never_started';
    END IF;
    RETURN NULL;
  END IF;
  IF l.live_at IS NULL OR l.state NOT IN ('live', 'ended') THEN
    RETURN NULL;
  END IF;
  SELECT * INTO r FROM public.video_rooms WHERE uuid = e.lynk_room_id;
  room_closed := l.state = 'ended' OR r.status IS DISTINCT FROM 'open';
  -- No host or co-host with a fresh heartbeat: absent since the last one, or
  -- since the recorded leave when nobody is active at all.
  IF NOT EXISTS (SELECT 1 FROM public.video_room_members m
                  WHERE m.room_id = r.id AND m.status = 'active' AND m.role IN ('host', 'co-host')
                    AND coalesce(m.last_seen_at, m.joined_at) >= at_time - stale_after) THEN
    SELECT max(coalesce(m.last_seen_at, m.joined_at)) INTO absent_since
      FROM public.video_room_members m
     WHERE m.room_id = r.id AND m.status = 'active' AND m.role IN ('host', 'co-host');
    absent_since := coalesce(absent_since, l.host_left_at);
  END IF;
  session_end := least(absent_since,
    CASE WHEN room_closed THEN coalesce(r.ended_at, l.ended_at, at_time) END);
  IF session_end IS NULL OR session_end >= l.live_at + interval '10 minutes' THEN
    RETURN NULL;
  END IF;
  IF room_closed THEN
    RETURN 'short_session';
  END IF;
  IF absent_since IS NOT NULL
     AND at_time >= greatest(absent_since, e.start_date) + interval '15 minutes' THEN
    RETURN 'short_session';
  END IF;
  RETURN NULL;
END;
$function$;

COMMIT;
