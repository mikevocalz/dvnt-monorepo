-- The room seat cap, everywhere. 20261210180000 added lynk_room_config and
-- lynk_room_seat_cap(); this file points the two seat rules written before it
-- at the same value: the seat model's room total (20261210023309) and the
-- free audio-event guest limits (20261211161614). Bodies are unchanged apart
-- from the cap. It also clamps every Lynk room row to the cap as it is
-- written, so video_create_room, the paid event sizer and the Fishjam
-- conference (maxPeers = max_participants) never see a bigger room.
BEGIN;

CREATE OR REPLACE FUNCTION public.clamp_lynk_room_seats()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_cap integer;
BEGIN
  IF NEW.room_kind IS DISTINCT FROM 'call' THEN
    v_cap := public.lynk_room_seat_cap();
    IF NEW.max_participants IS NULL OR NEW.max_participants > v_cap THEN
      NEW.max_participants := v_cap;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.clamp_lynk_room_seats() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS clamp_lynk_room_seats ON public.video_rooms;
CREATE TRIGGER clamp_lynk_room_seats
  BEFORE INSERT OR UPDATE OF max_participants, room_kind ON public.video_rooms
  FOR EACH ROW EXECUTE FUNCTION public.clamp_lynk_room_seats();

-- total_seats is max_participants capped at the room seat cap (a NULL max
-- means the cap). host_seats is 1, or 2 once a co-host is named or invited.
CREATE OR REPLACE FUNCTION public.lynk_room_seats(p_room_id integer)
RETURNS TABLE (total_seats integer, host_seats integer, guest_seats integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_cap integer := public.lynk_room_seat_cap();
  v_total integer;
  v_hosts integer;
BEGIN
  SELECT greatest(least(coalesce(r.max_participants, v_cap), v_cap), 0)
    INTO v_total
    FROM public.video_rooms r
   WHERE r.id = p_room_id AND r.room_kind IS DISTINCT FROM 'call';
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_hosts := least(
    v_total,
    CASE WHEN public.lynk_cohost_claims(p_room_id) > 0 THEN 2 ELSE 1 END
  );
  total_seats := v_total;
  host_seats := v_hosts;
  guest_seats := v_total - v_hosts;
  RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_free_lynk_audio_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  audio boolean;
  guest_limit integer;
BEGIN
  IF NEW.location_type IS DISTINCT FROM 'virtual' OR NEW.lynk_room_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), NEW.id);
  SELECT r.has_video IS FALSE, least(r.max_participants, public.lynk_room_seat_cap()) - 1
    INTO audio, guest_limit
    FROM public.video_rooms r WHERE r.uuid = NEW.lynk_room_id FOR SHARE;
  IF audio IS NOT TRUE THEN RETURN NEW; END IF;
  IF coalesce(NEW.price, 0) <> 0
    OR EXISTS (SELECT 1 FROM public.ticket_types t WHERE t.event_id = NEW.id AND (
      t.price_cents <> 0 OR coalesce(t.price_schedule, '[]'::jsonb) <> '[]'::jsonb
      OR coalesce(t.sub_allocations, '[]'::jsonb) <> '[]'::jsonb))
    OR EXISTS (SELECT 1 FROM public.ticket_addons a WHERE a.event_id = NEW.id)
    OR EXISTS (SELECT 1 FROM public.tickets t WHERE t.event_id = NEW.id
               AND t.status IN ('active', 'scanned', 'transfer_pending')
               AND coalesce(t.purchase_amount_cents, 0) > 0)
  THEN
    RAISE EXCEPTION 'Audio-only Lynk events are free. Remove paid tickets, pricing schedules and add-ons.' USING ERRCODE = '23514';
  END IF;
  IF NEW.max_attendees > guest_limit OR (
    SELECT coalesce(sum(t.quantity_total), 0) FROM public.ticket_types t
    WHERE t.event_id = NEW.id AND t.category = 'admission' AND t.is_active IS NOT FALSE
  ) > guest_limit THEN
    RAISE EXCEPTION 'Audio-only Lynk events must stay within the hosting plan’s % guest seats.', guest_limit USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_free_lynk_audio_catalog()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  guest_limit integer;
  other_guests bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), NEW.event_id);
  SELECT least(r.max_participants, public.lynk_room_seat_cap()) - 1 INTO guest_limit
    FROM public.events e JOIN public.video_rooms r ON r.uuid = e.lynk_room_id
    WHERE e.id = NEW.event_id AND e.location_type = 'virtual' AND r.has_video IS FALSE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'ticket_types' THEN
    IF NEW.price_cents = 0 AND coalesce(NEW.price_schedule, '[]'::jsonb) = '[]'::jsonb
      AND coalesce(NEW.sub_allocations, '[]'::jsonb) = '[]'::jsonb THEN
      IF NEW.category = 'admission' AND NEW.is_active IS NOT FALSE THEN
        SELECT coalesce(sum(t.quantity_total), 0) INTO other_guests FROM public.ticket_types t
        WHERE t.event_id = NEW.event_id AND t.category = 'admission' AND t.is_active IS NOT FALSE
          AND t.id IS DISTINCT FROM NEW.id;
        IF other_guests + coalesce(NEW.quantity_total, 0) > guest_limit THEN
          RAISE EXCEPTION 'Audio-only Lynk events must stay within the hosting plan’s % guest seats.', guest_limit USING ERRCODE = '23514';
        END IF;
      END IF;
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Audio-only Lynk events are free. Paid tickets, pricing schedules and add-ons are unavailable.' USING ERRCODE = '23514';
END;
$$;

REVOKE ALL ON FUNCTION public.lynk_room_seats(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lynk_room_seats(integer) TO service_role;
REVOKE ALL ON FUNCTION public.enforce_free_lynk_audio_event() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_free_lynk_audio_catalog() FROM PUBLIC, anon, authenticated;

COMMIT;
