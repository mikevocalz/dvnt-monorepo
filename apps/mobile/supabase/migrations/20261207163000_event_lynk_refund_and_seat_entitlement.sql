-- Serialize automatic cancellation with start_event_lynk_atomic on the same
-- event row. Mere caller observation of scheduled/ready cannot move money.
BEGIN;

CREATE OR REPLACE FUNCTION public.claim_event_lynk_no_show_cancellation(p_event_id integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.events%ROWTYPE;
  l public.event_lynk_lifecycle%ROWTYPE;
  at_time timestamptz;
  no_show_reason CONSTANT text := 'The host did not start this Sneaky Lynk within 15 minutes of its start time.';
BEGIN
  SELECT * INTO e FROM public.events WHERE id=p_event_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_no_show'; END IF;
  at_time := clock_timestamp();
  IF e.status='cancelled' AND e.cancel_reason=no_show_reason AND
    e.cancelled_at BETWEEN at_time-interval '2 hours' AND at_time THEN
    RETURN 'resumed';
  END IF;
  IF (e.location_type='virtual' AND e.lynk_room_id IS NOT NULL
    AND e.ticketing_enabled IS TRUE AND e.status::text IN ('active','published')
    AND e.start_date IS NOT NULL AND at_time>=e.start_date+interval '15 minutes') IS NOT TRUE THEN
    RETURN 'not_no_show';
  END IF;
  SELECT * INTO l FROM public.event_lynk_lifecycle WHERE event_id=e.id FOR UPDATE;
  IF NOT FOUND OR l.room_uuid IS DISTINCT FROM e.lynk_room_id OR
    l.state NOT IN ('scheduled','ready','ended') OR l.state IS NULL OR l.live_at IS NOT NULL OR
    l.started_by IS NOT NULL THEN
    RETURN 'not_no_show';
  END IF;
  UPDATE public.events SET status='cancelled',cancelled_at=at_time,cancel_reason=no_show_reason
    WHERE id=e.id;
  RETURN 'cancelled';
END;
$$;
REVOKE ALL ON FUNCTION public.claim_event_lynk_no_show_cancellation(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_event_lynk_no_show_cancellation(integer) TO service_role;

-- Return NULL for a free-only event. Already-issued admissions survive
-- deactivation and transfers. The same projection guards tier edits.
CREATE FUNCTION public.paid_event_lynk_ticket_seats(p_event_id integer)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM public.ticket_types t WHERE t.event_id=p_event_id
      AND t.category='admission' AND t.is_active IS NOT FALSE AND t.price_cents>0
  ) OR EXISTS (
    SELECT 1 FROM public.tickets k
    LEFT JOIN public.ticket_types t ON t.id=k.ticket_type_id AND t.event_id=k.event_id
    WHERE k.event_id=p_event_id AND k.category='admission'
      AND k.status IN ('active','scanned','transfer_pending')
      AND coalesce(k.purchase_amount_cents,t.price_cents,0)>0
  ) THEN CASE WHEN x.open_ended>0 THEN 50 ELSE least(50,x.projected+1)::integer END
  ELSE NULL END FROM public.sneaky_lynk_projected_admissions(p_event_id) x;
$$;
REVOKE ALL ON FUNCTION public.paid_event_lynk_ticket_seats(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.paid_event_lynk_ticket_seats(integer) TO service_role;

COMMIT;
