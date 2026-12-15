-- The cap reconciliation never waits on an event's locks (follow-up to
-- 20261215001000).
--
-- While a cap-lowering transaction is open it holds lynk_room_config's row.
-- A tier raise (or a co-host being named) that already holds its tier rows,
-- its room row or its event inventory lock then waits for that config row
-- FOR SHARE. reconcile_lynk_event_seats used to wait for those same rows,
-- which closed a lock cycle: deadlock detection broke it by failing the sale
-- write with 40P01 or by leaving the event as a trim_error.
--
-- Now each event's room row and tier rows are taken with SKIP LOCKED and its
-- inventory lock with pg_try_advisory_xact_lock. An event whose locks are
-- held elsewhere is skipped, tried once more after the other events, and if
-- still held is recorded as busy: it is listed in lynk_event_seat_overage
-- with status 'busy' until a later reconcile_lynk_event_seats() call fits it.
-- The writer that held the locks goes on once the cap change commits and is
-- checked against the new cap, so nothing has to give way.
BEGIN;

CREATE TABLE IF NOT EXISTS public.lynk_event_seat_reconcile_busy (
  event_id integer PRIMARY KEY,
  seat_cap integer NOT NULL,
  noted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.lynk_event_seat_reconcile_busy ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lynk_event_seat_reconcile_busy FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.lynk_event_seat_reconcile_busy TO service_role;

-- Take one event's locks without waiting, in the usual order (room row, tier
-- rows by id, inventory lock). Raises lock_not_available when any of them is
-- held elsewhere, so the caller's subtransaction gives back what it did get.
CREATE OR REPLACE FUNCTION public.sneaky_lynk_try_lock_event(p_event_id integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_room uuid;
  v_tiers integer;
  v_locked integer;
BEGIN
  SELECT e.lynk_room_id INTO v_room FROM public.events e WHERE e.id = p_event_id;
  IF EXISTS (SELECT 1 FROM public.video_rooms r WHERE r.uuid = v_room) THEN
    PERFORM 1 FROM public.video_rooms r WHERE r.uuid = v_room FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'busy' USING ERRCODE = '55P03';
    END IF;
  END IF;
  SELECT count(*) INTO v_tiers FROM public.ticket_types t
   WHERE t.event_id = p_event_id AND t.category = 'admission';
  SELECT count(*) INTO v_locked FROM (
    SELECT 1 FROM public.ticket_types t
     WHERE t.event_id = p_event_id AND t.category = 'admission'
     ORDER BY t.id FOR UPDATE SKIP LOCKED) locked;
  IF v_locked < v_tiers THEN
    RAISE EXCEPTION 'busy' USING ERRCODE = '55P03';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), p_event_id) THEN
    RAISE EXCEPTION 'busy' USING ERRCODE = '55P03';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.sneaky_lynk_try_lock_event(integer) FROM PUBLIC, anon, authenticated, service_role;

-- Fit every open Sneaky Lynk event to the current cap. Open Lynk rooms above
-- the cap are held to it (rooms held elsewhere are skipped; the clamp trigger
-- and lynk_room_seats cap them anyway). Events whose inventory exceeds cap
-- minus host seats are locked without waiting and trimmed; an event whose
-- locks are held elsewhere is tried again after the rest, then recorded as
-- busy (trim_error 'busy'). One row per event that was trimmed, is still
-- over, is busy or failed. Nothing here cancels or refunds a ticket, and
-- raising the cap never adds inventory back.
CREATE OR REPLACE FUNCTION public.reconcile_lynk_event_seats()
RETURNS TABLE (event_id integer, guest_seats integer, sold_or_held bigint,
               trimmed bigint, over_by bigint, trim_error text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_cap integer;
  v_event integer;
  v_pass integer;
  v_trim record;
  v_exposure record;
  v_busy integer[] := '{}';
  v_retry integer[];
BEGIN
  -- Holding the cap row means every seat rule that read the old cap has
  -- committed, and any new one waits for this transaction, so the unlocked
  -- pre-check reads settled inventory. The trim re-reads it under the
  -- event's locks.
  PERFORM 1 FROM public.lynk_room_config c WHERE c.id FOR UPDATE;
  v_cap := public.lynk_room_seat_cap();
  UPDATE public.video_rooms SET max_participants = v_cap
   WHERE id IN (SELECT r.id FROM public.video_rooms r
                 WHERE r.room_kind IS DISTINCT FROM 'call' AND r.status = 'open'
                   AND (r.max_participants IS NULL OR r.max_participants > v_cap)
                 ORDER BY r.id FOR UPDATE SKIP LOCKED);

  FOR v_pass IN 1..2 LOOP
    v_retry := v_busy;
    v_busy := '{}';
    FOR v_event IN
      SELECT o FROM public.sneaky_lynk_open_events() o
       WHERE v_pass = 1 OR o = ANY (v_retry)
    LOOP
      event_id := v_event;
      trimmed := 0;
      trim_error := NULL;
      guest_seats := v_cap - public.sneaky_lynk_event_host_seats(v_event);
      SELECT * INTO v_exposure FROM public.sneaky_lynk_projected_admissions(v_event);
      IF v_exposure.open_ended = 0 AND v_exposure.projected > guest_seats THEN
        BEGIN
          PERFORM public.sneaky_lynk_try_lock_event(v_event);
          guest_seats := v_cap - public.sneaky_lynk_event_host_seats(v_event);
          SELECT * INTO v_trim FROM public.sneaky_lynk_trim_unsold(v_event, guest_seats);
          trimmed := v_trim.trimmed;
        EXCEPTION
          WHEN lock_not_available THEN
            trim_error := 'busy';
          WHEN OTHERS THEN
            trim_error := SQLERRM;
            trimmed := 0;
        END;
      END IF;
      IF trim_error = 'busy' AND v_pass = 1 THEN
        v_busy := v_busy || v_event;
        CONTINUE;
      END IF;
      IF trim_error = 'busy' THEN
        INSERT INTO public.lynk_event_seat_reconcile_busy AS b (event_id, seat_cap)
          VALUES (v_event, v_cap)
          ON CONFLICT ON CONSTRAINT lynk_event_seat_reconcile_busy_pkey
          DO UPDATE SET seat_cap = EXCLUDED.seat_cap, noted_at = now();
      ELSE
        DELETE FROM public.lynk_event_seat_reconcile_busy b WHERE b.event_id = v_event;
      END IF;
      guest_seats := v_cap - public.sneaky_lynk_event_host_seats(v_event);
      sold_or_held := public.sneaky_lynk_sold_or_held(v_event);
      over_by := greatest(sold_or_held - guest_seats, 0);
      IF trimmed > 0 OR over_by > 0 OR trim_error IS NOT NULL THEN
        RETURN NEXT;
      END IF;
    END LOOP;
  END LOOP;
  -- Events that closed or were cancelled no longer need fitting.
  DELETE FROM public.lynk_event_seat_reconcile_busy b
   WHERE NOT EXISTS (SELECT 1 FROM public.sneaky_lynk_open_events() o WHERE o = b.event_id);
END;
$function$;
REVOKE ALL ON FUNCTION public.reconcile_lynk_event_seats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_lynk_event_seats() TO service_role;

-- The owner's report gains a status: 'over' (more tickets sold or held than
-- guest seats) or 'busy' (the last reconciliation could not take the event's
-- locks; call reconcile_lynk_event_seats() again).
DROP VIEW IF EXISTS public.lynk_event_seat_overage;
CREATE VIEW public.lynk_event_seat_overage
WITH (security_invoker = true) AS
SELECT s.event_id, e.title, e.start_date, s.guest_seats, s.sold_or_held,
       s.sold_or_held - s.guest_seats AS over_by,
       CASE WHEN b.event_id IS NOT NULL THEN 'busy' ELSE 'over' END AS status
  FROM (
    SELECT id AS event_id,
           public.lynk_room_seat_cap() - public.sneaky_lynk_event_host_seats(id) AS guest_seats,
           public.sneaky_lynk_sold_or_held(id) AS sold_or_held
      FROM public.sneaky_lynk_open_events() AS id
  ) s
  JOIN public.events e ON e.id = s.event_id
  LEFT JOIN public.lynk_event_seat_reconcile_busy b ON b.event_id = s.event_id
 WHERE s.sold_or_held > s.guest_seats OR b.event_id IS NOT NULL;
REVOKE ALL ON TABLE public.lynk_event_seat_overage FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.lynk_event_seat_overage TO service_role;

CREATE OR REPLACE FUNCTION public.lynk_room_config_cap_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_over integer;
  v_busy integer;
BEGIN
  -- Plan rows are descriptive; a failure there never blocks the cap change.
  BEGIN
    PERFORM public.sync_lynk_plan_room_size();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'sneaky_subscription_plans did not take the new room size: %', SQLERRM;
  END;
  IF NEW.seat_cap < OLD.seat_cap THEN
    SELECT count(*) FILTER (WHERE r.over_by > 0), count(*) FILTER (WHERE r.trim_error = 'busy')
      INTO v_over, v_busy FROM public.reconcile_lynk_event_seats() r;
    IF v_over > 0 OR v_busy > 0 THEN
      RAISE NOTICE '% Sneaky Lynk event(s) have more tickets sold or held than % seats allow and % were busy; see public.lynk_event_seat_overage',
        v_over, NEW.seat_cap, v_busy;
    END IF;
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.lynk_room_config_cap_changed() FROM PUBLIC, anon, authenticated;

COMMIT;
