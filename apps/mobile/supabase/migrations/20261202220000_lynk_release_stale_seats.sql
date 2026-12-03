-- Admission counts every `active` member row as a seat. A guest whose tab was
-- closed or whose app was killed never calls video_leave_room, so their row
-- stays active and the seat is lost until the room ends.
--
-- video_join_room calls this only when a join is refused as room_full, then
-- tries the admission once more. A guest whose heartbeat (`last_seen_at`,
-- written every 30 s by video_heartbeat) has been silent for the stale window
-- is marked left, exactly as video_leave_room would. Hosts and co-hosts are
-- never released: a host leaving has its own end-of-room rules.

CREATE OR REPLACE FUNCTION public.release_stale_lynk_seats(
  p_room_id integer,
  p_stale_after interval DEFAULT interval '3 minutes'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_released integer;
BEGIN
  IF p_room_id IS NULL OR p_stale_after IS NULL OR p_stale_after < interval '2 minutes' THEN
    RAISE EXCEPTION 'release_stale_lynk_seats needs a room and a stale window of at least two minutes'
      USING ERRCODE = '22023';
  END IF;

  -- Same lock order as lynk_admit_member_atomic: the room row first.
  PERFORM 1 FROM public.video_rooms WHERE id = p_room_id AND status = 'open' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  WITH released AS (
    UPDATE public.video_room_members m
       SET status = 'left', left_at = now(), hand_raised = false
     WHERE m.room_id = p_room_id
       AND m.status = 'active'
       AND m.role NOT IN ('host', 'co-host')
       AND COALESCE(m.last_seen_at, m.joined_at) < now() - p_stale_after
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_released FROM released;

  IF v_released > 0 THEN
    UPDATE public.video_rooms r
       SET participant_count = (
         SELECT count(*) FROM public.video_room_members m
          WHERE m.room_id = p_room_id AND m.status = 'active')
     WHERE r.id = p_room_id;
  END IF;
  RETURN v_released;
END;
$$;

REVOKE ALL ON FUNCTION public.release_stale_lynk_seats(integer, interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_stale_lynk_seats(integer, interval) TO service_role;
