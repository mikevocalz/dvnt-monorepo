-- Seat cap follow-ups from the #355 review. Applies after 20261214232641 and
-- leaves the files before it untouched.
--
-- 1. apply_paid_event_lynk_limits sized the room from a read taken without
--    the event inventory lock, so a tier raise that committed between that
--    read and the room UPDATE left the room one resize behind. It now takes
--    the lock order every seat rule uses (video_rooms row, admission
--    ticket_types rows by id, then the per-event advisory lock) before it
--    reads anything it sizes from.
-- 2. lynk_room_config.updated_at moves on every UPDATE.
-- 3. Lowering lynk_room_config.seat_cap reconciles events sold against the
--    old cap: unsold inventory is trimmed to the new guest seats, and every
--    event whose sold or held tickets still exceed them is reported to the
--    owner through lynk_event_seat_overage. Sold tickets are never cancelled
--    or refunded here.
-- 4. sneaky_subscription_plans.max_participants follows the cap: no plan row
--    describes a room size other than the one rooms are clamped to.
-- 5. Seat rules that read the cap (tier and conversion triggers, the co-host
--    hold) take lynk_room_config's row FOR SHARE first, so a tier raise in
--    flight when the cap is lowered either commits before the cap change
--    (and is reconciled) or waits and is checked against the new cap.
--
-- Room size decision (Mike, 2026-12-14; sl-program DECISIONS.md D2): every
-- Sneaky Lynk room holds 50 people in total, hosts included. One host leaves
-- 49 guest seats; a host and a co-host leave 48. lynk_room_config.seat_cap
-- holds that 50, and guest tickets are always seat_cap minus host seats.
-- There is no 12-person or 25-person room. Plans differ in price and session
-- rules, never in room size.
BEGIN;

COMMENT ON TABLE public.lynk_room_config IS
  'One row. seat_cap = people per Sneaky Lynk room, hosts included (50, decided 2026-12-14). '
  'Guest seats = seat_cap - host seats: 49 with one host, 48 with a co-host. Every plan gets the same room size.';
COMMENT ON COLUMN public.lynk_room_config.seat_cap IS
  'People per Sneaky Lynk room, hosts included. Read through lynk_room_seat_cap(); never copy the number.';

-- ── 1. Paid room sizer under the inventory lock ─────────────────────────────

CREATE OR REPLACE FUNCTION public.apply_paid_event_lynk_limits(p_event_id integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  e public.events%ROWTYPE;
  v_room_id integer;
  v_seats integer;
BEGIN
  SELECT * INTO e FROM public.events WHERE id = p_event_id;
  IF NOT FOUND OR e.lynk_room_id IS NULL OR e.location_type IS DISTINCT FROM 'virtual'
     OR e.ticketing_enabled IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.organizer_accounts o
     WHERE o.host_id::text = e.host_id::text
       AND o.stripe_account_id IS NOT NULL AND o.charges_enabled IS TRUE
  ) THEN
    RETURN NULL;
  END IF;
  -- Same order as the co-host guard and the tier triggers. A tier edit in
  -- flight holds its row, so this waits for it to commit and then reads the
  -- committed inventory; a later tier edit waits for this transaction.
  SELECT r.id INTO v_room_id FROM public.video_rooms r
   WHERE r.uuid = e.lynk_room_id FOR UPDATE;
  PERFORM 1 FROM public.ticket_types
    WHERE event_id = p_event_id AND category = 'admission'
    ORDER BY id FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), p_event_id);

  v_seats := public.paid_event_lynk_ticket_seats(p_event_id);
  IF v_seats IS NULL THEN
    RETURN NULL;
  END IF;
  IF v_seats < 1 OR v_seats > public.lynk_room_seat_cap() THEN
    RAISE EXCEPTION 'Invalid event admission inventory' USING ERRCODE = '22023';
  END IF;
  UPDATE public.video_rooms SET max_participants = v_seats, ends_at = NULL
   WHERE id = v_room_id AND status = 'open'
     AND (max_participants IS DISTINCT FROM v_seats OR ends_at IS NOT NULL);
  RETURN v_seats;
END;
$function$;
REVOKE ALL ON FUNCTION public.apply_paid_event_lynk_limits(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_paid_event_lynk_limits(integer) TO service_role;

-- ── 2. lynk_room_config.updated_at ──────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.touch_lynk_room_config()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.touch_lynk_room_config() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS touch_lynk_room_config ON public.lynk_room_config;
CREATE TRIGGER touch_lynk_room_config
  BEFORE UPDATE ON public.lynk_room_config
  FOR EACH ROW EXECUTE FUNCTION public.touch_lynk_room_config();

-- ── 3. Lowering the cap ─────────────────────────────────────────────────────

-- Every seat the reconciliation or a co-host hold takes off sale, for the
-- owner's audit and so a paid event whose paid tiers were all trimmed off sale
-- is still sized as a paid room.
CREATE TABLE IF NOT EXISTS public.lynk_event_seat_trims (
  id bigserial PRIMARY KEY,
  event_id integer NOT NULL,
  ticket_type_id uuid NOT NULL,
  seats integer NOT NULL CHECK (seats > 0),
  deactivated boolean NOT NULL,
  seat_cap integer NOT NULL,
  trimmed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lynk_event_seat_trims_event ON public.lynk_event_seat_trims (event_id, ticket_type_id);
ALTER TABLE public.lynk_event_seat_trims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lynk_event_seat_trims FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.lynk_event_seat_trims TO service_role;

-- The paid room sizer, from 20261210180000, with one addition: a paid tier
-- that a trim switched off still makes the event paid, so the room stays
-- sized to tickets + host seats instead of falling back to the host's plan.
CREATE OR REPLACE FUNCTION public.paid_event_lynk_ticket_seats(p_event_id integer)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM public.ticket_types t WHERE t.event_id=p_event_id
      AND t.category='admission' AND t.price_cents>0
      AND (t.is_active IS NOT FALSE OR EXISTS (
        SELECT 1 FROM public.lynk_event_seat_trims z
         WHERE z.event_id=p_event_id AND z.ticket_type_id=t.id AND z.deactivated))
  ) OR EXISTS (
    SELECT 1 FROM public.tickets k
    LEFT JOIN public.ticket_types t ON t.id=k.ticket_type_id AND t.event_id=k.event_id
    WHERE k.event_id=p_event_id AND k.category='admission'
      AND k.status IN ('active','scanned','transfer_pending')
      AND coalesce(k.purchase_amount_cents,t.price_cents,0)>0
  ) THEN CASE WHEN x.open_ended>0 THEN public.lynk_room_seat_cap()
    ELSE least(public.lynk_room_seat_cap(), x.projected + public.sneaky_lynk_event_host_seats(p_event_id))::integer END
  ELSE NULL END FROM public.sneaky_lynk_projected_admissions(p_event_id) x;
$$;
REVOKE ALL ON FUNCTION public.paid_event_lynk_ticket_seats(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.paid_event_lynk_ticket_seats(integer) TO service_role;

-- Tier and conversion triggers, from 20261210180000, now holding the cap row
-- FOR SHARE before they read the cap (see 5 above). Reductions still return
-- before taking it.
CREATE OR REPLACE FUNCTION public.enforce_sneaky_lynk_event_conversion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE exposure record; cap integer;
BEGIN
  IF (NEW.location_type='virtual' AND NEW.lynk_room_id IS NOT NULL) IS NOT TRUE OR
     (OLD.location_type='virtual' AND OLD.lynk_room_id IS NOT NULL) IS TRUE THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), NEW.id);
  PERFORM 1 FROM public.lynk_room_config c WHERE c.id FOR SHARE;
  cap := public.lynk_room_seat_cap() - public.sneaky_lynk_event_host_seats(NEW.id, NEW.lynk_room_id);
  SELECT * INTO exposure FROM public.sneaky_lynk_projected_admissions(NEW.id);
  IF exposure.open_ended > 0 THEN
    RAISE EXCEPTION 'A Sneaky Lynk event needs a ticket quantity on every tier (up to % in total)', cap
      USING ERRCODE='23514';
  END IF;
  IF exposure.projected > cap THEN
    RAISE EXCEPTION 'A Sneaky Lynk event can admit up to % guests; issued and available tickets add up to %',
      cap, exposure.projected USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_sneaky_lynk_event_inventory()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE is_lynk boolean; exposure record; cap integer;
BEGIN
  IF NEW.category IS DISTINCT FROM 'admission' OR NEW.is_active IS FALSE THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), NEW.event_id);
  SELECT e.location_type='virtual' AND e.lynk_room_id IS NOT NULL
    INTO is_lynk FROM public.events e WHERE e.id=NEW.event_id;
  IF is_lynk IS NOT TRUE THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.event_id=NEW.event_id AND OLD.category='admission'
    AND OLD.is_active IS NOT FALSE AND NEW.quantity_total IS NOT NULL
    AND OLD.quantity_total IS NOT NULL AND NEW.quantity_total <= OLD.quantity_total
    AND greatest(0,COALESCE(NEW.quantity_sold,0)) >= greatest(0,COALESCE(OLD.quantity_sold,0)) THEN
    RETURN NEW; -- permit reductions that cannot add projected admissions
  END IF;
  PERFORM 1 FROM public.lynk_room_config c WHERE c.id FOR SHARE;
  cap := public.lynk_room_seat_cap() - public.sneaky_lynk_event_host_seats(NEW.event_id);
  SELECT * INTO exposure FROM public.sneaky_lynk_projected_admissions(
    NEW.event_id, NEW.id, NEW.quantity_total, NEW.quantity_sold);
  IF exposure.open_ended > 0 THEN
    RAISE EXCEPTION 'A Sneaky Lynk event needs a ticket quantity on every tier (up to % in total)', cap
      USING ERRCODE='23514';
  END IF;
  IF exposure.projected > cap THEN
    RAISE EXCEPTION 'A Sneaky Lynk event can admit up to % guests; issued and available tickets add up to %',
      cap, exposure.projected USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_sneaky_lynk_event_conversion() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_sneaky_lynk_event_inventory() FROM PUBLIC, anon, authenticated;

-- Free audio-only tiers, from 20261214230000, with one change: lowering a
-- tier's quantity is always allowed. The running guest-seat sum is checked
-- per row, so trimming one of two tiers used to fail while the other was
-- still over, and a reduction can never add a guest.
CREATE OR REPLACE FUNCTION public.enforce_free_lynk_audio_catalog()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  guest_limit integer;
  other_guests bigint;
  reducing boolean := false;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), NEW.event_id);
  SELECT least(r.max_participants, public.lynk_room_seat_cap()) - 1 INTO guest_limit
    FROM public.events e JOIN public.video_rooms r ON r.uuid = e.lynk_room_id
    WHERE e.id = NEW.event_id AND e.location_type = 'virtual' AND r.has_video IS FALSE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'ticket_types' THEN
    IF TG_OP = 'UPDATE' THEN
      reducing := OLD.event_id = NEW.event_id AND OLD.category IS NOT DISTINCT FROM NEW.category
        AND OLD.is_active IS NOT DISTINCT FROM NEW.is_active
        AND NEW.quantity_total IS NOT NULL AND OLD.quantity_total IS NOT NULL
        AND NEW.quantity_total <= OLD.quantity_total;
    END IF;
    IF NEW.price_cents = 0 AND coalesce(NEW.price_schedule, '[]'::jsonb) = '[]'::jsonb
      AND coalesce(NEW.sub_allocations, '[]'::jsonb) = '[]'::jsonb THEN
      IF NEW.category = 'admission' AND NEW.is_active IS NOT FALSE AND NOT reducing THEN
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
REVOKE ALL ON FUNCTION public.enforce_free_lynk_audio_catalog() FROM PUBLIC, anon, authenticated;

-- Lower unsold inventory on an event's admission tiers until at most
-- p_tickets tickets can exist, taking from the tiers with the most unsold
-- seats first. Sold, issued, comp and live-held seats are never touched.
-- A tier with nothing left on sale is switched off rather than set to 0, since
-- a quantity of 0 reads as open-ended to sneaky_lynk_projected_admissions; it
-- has no sold, issued, comp or held seats by construction.
-- The caller holds the room row, the tier rows and the event inventory lock,
-- so only the definer functions below call it.
-- Returns how many seats came off sale and how many projected admissions
-- are still over p_tickets (sold or held tickets that cannot be trimmed, or
-- an open-ended tier).
CREATE OR REPLACE FUNCTION public.sneaky_lynk_trim_unsold(p_event_id integer, p_tickets integer)
RETURNS TABLE (trimmed bigint, over_by bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  exposure record;
  v_excess bigint;
  v_trimmed bigint := 0;
  t record;
  v_cut bigint;
BEGIN
  SELECT * INTO exposure FROM public.sneaky_lynk_projected_admissions(p_event_id);
  IF exposure.open_ended > 0 THEN
    trimmed := 0;
    over_by := greatest(public.sneaky_lynk_sold_or_held(p_event_id) - p_tickets, 0);
    RETURN NEXT;
    RETURN;
  END IF;
  v_excess := exposure.projected - p_tickets;
  FOR t IN
    SELECT tt.id,
           tt.quantity_total - greatest(greatest(coalesce(tt.quantity_sold, 0), 0),
             (SELECT count(*) FROM public.tickets k WHERE k.ticket_type_id = tt.id
                AND k.category = 'admission' AND k.status IN ('active', 'scanned', 'transfer_pending')))
             - greatest(coalesce(tt.quantity_reserved_comp, 0), 0)
             - (SELECT coalesce(sum(h.quantity), 0) FROM public.ticket_holds h
                 WHERE h.ticket_type_id = tt.id AND h.status = 'active'
                   AND h.expires_at > clock_timestamp())
             - (SELECT coalesce(sum(c.qty), 0) FROM public.cart_holds c
                 WHERE c.tier_id = tt.id AND c.released = false
                   AND c.expires_at > clock_timestamp()) AS unsold
      FROM public.ticket_types tt
     WHERE tt.event_id = p_event_id AND tt.category = 'admission'
       AND tt.is_active IS NOT FALSE AND tt.quantity_total IS NOT NULL
     ORDER BY 2 DESC, tt.id
  LOOP
    EXIT WHEN v_excess <= 0;
    CONTINUE WHEN t.unsold <= 0;
    v_cut := least(v_excess, t.unsold);
    IF v_cut >= (SELECT quantity_total FROM public.ticket_types WHERE id = t.id) THEN
      UPDATE public.ticket_types SET is_active = false WHERE id = t.id;
      INSERT INTO public.lynk_event_seat_trims (event_id, ticket_type_id, seats, deactivated, seat_cap)
        VALUES (p_event_id, t.id, v_cut, true, public.lynk_room_seat_cap());
    ELSE
      UPDATE public.ticket_types SET quantity_total = quantity_total - v_cut WHERE id = t.id;
      INSERT INTO public.lynk_event_seat_trims (event_id, ticket_type_id, seats, deactivated, seat_cap)
        VALUES (p_event_id, t.id, v_cut, false, public.lynk_room_seat_cap());
    END IF;
    v_excess := v_excess - v_cut;
    v_trimmed := v_trimmed + v_cut;
  END LOOP;
  trimmed := v_trimmed;
  over_by := greatest(v_excess, 0);
  RETURN NEXT;
END;
$function$;
REVOKE ALL ON FUNCTION public.sneaky_lynk_trim_unsold(integer, integer) FROM PUBLIC, anon, authenticated, service_role;

-- The co-host hold, now on the shared trim. Same rules as 20261210180000:
-- refuse past seat cap - 2 sold or held, otherwise trim unsold inventory to
-- seat cap - 2. A tier trimmed to nothing is now switched off instead of
-- being left at 0.
CREATE OR REPLACE FUNCTION public.sneaky_lynk_hold_cohost_seat(p_event_id integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  e public.events%ROWTYPE;
  v_sold bigint;
  v_trim record;
  v_tickets integer;
BEGIN
  SELECT * INTO e FROM public.events WHERE id = p_event_id;
  IF NOT FOUND OR e.location_type IS DISTINCT FROM 'virtual' OR e.lynk_room_id IS NULL
     OR e.ticketing_enabled IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', true, 'trimmed', 0);
  END IF;
  PERFORM 1 FROM public.ticket_types
    WHERE event_id = p_event_id AND category = 'admission'
    ORDER BY id FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), p_event_id);
  PERFORM 1 FROM public.lynk_room_config c WHERE c.id FOR SHARE;
  v_tickets := public.lynk_room_seat_cap() - 2;

  v_sold := public.sneaky_lynk_sold_or_held(p_event_id);
  IF v_sold > v_tickets THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'event_seats_sold', 'soldOrHeld', v_sold);
  END IF;
  IF (SELECT x.open_ended FROM public.sneaky_lynk_projected_admissions(p_event_id) x) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'event_seats_sold', 'soldOrHeld', v_sold);
  END IF;
  SELECT * INTO v_trim FROM public.sneaky_lynk_trim_unsold(p_event_id, v_tickets);
  IF v_trim.over_by > 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'event_seats_sold', 'soldOrHeld', v_sold);
  END IF;
  RETURN jsonb_build_object('ok', true, 'trimmed', v_trim.trimmed);
END;
$function$;
REVOKE ALL ON FUNCTION public.sneaky_lynk_hold_cohost_seat(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sneaky_lynk_hold_cohost_seat(integer) TO service_role;

-- Sneaky Lynk events that still sell or seat guests: not cancelled, not over.
CREATE OR REPLACE FUNCTION public.sneaky_lynk_open_events()
RETURNS SETOF integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT e.id FROM public.events e
   WHERE e.location_type = 'virtual' AND e.lynk_room_id IS NOT NULL
     AND e.cancelled_at IS NULL AND e.status IS DISTINCT FROM 'cancelled'
     AND (e.end_date IS NULL OR e.end_date > now())
   ORDER BY e.id;
$function$;
REVOKE ALL ON FUNCTION public.sneaky_lynk_open_events() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sneaky_lynk_open_events() TO service_role;

-- For the owner: every open Sneaky Lynk event with more tickets sold or held
-- than its room has guest seats at the current cap. Read live, so it empties
-- as refunds or holds expiring bring an event back within its seats.
CREATE OR REPLACE VIEW public.lynk_event_seat_overage
WITH (security_invoker = true) AS
SELECT s.event_id, e.title, e.start_date, s.guest_seats, s.sold_or_held,
       s.sold_or_held - s.guest_seats AS over_by
  FROM (
    SELECT id AS event_id,
           public.lynk_room_seat_cap() - public.sneaky_lynk_event_host_seats(id) AS guest_seats,
           public.sneaky_lynk_sold_or_held(id) AS sold_or_held
      FROM public.sneaky_lynk_open_events() AS id
  ) s
  JOIN public.events e ON e.id = s.event_id
 WHERE s.sold_or_held > s.guest_seats;
REVOKE ALL ON TABLE public.lynk_event_seat_overage FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.lynk_event_seat_overage TO service_role;

-- Fit every open Sneaky Lynk event to the current cap. Open Lynk rooms above
-- the cap are held to it (a room another transaction holds is skipped; the
-- clamp trigger and lynk_room_seats cap it anyway). Only events whose
-- inventory exceeds cap minus host seats are locked, one at a time, in the
-- room row, tier rows, event inventory lock order, then trimmed. One row per
-- event that was trimmed or is still over; over_by > 0 is for the owner to
-- resolve (move buyers, refund by hand). Nothing here cancels or refunds a
-- ticket. An event that cannot be trimmed (busy for more than 2 seconds, or a
-- trigger refuses the change) is reported with its error and left as it was;
-- the other events still reconcile. Raising the cap never adds inventory back.
CREATE OR REPLACE FUNCTION public.reconcile_lynk_event_seats()
RETURNS TABLE (event_id integer, guest_seats integer, sold_or_held bigint,
               trimmed bigint, over_by bigint, trim_error text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_cap integer := public.lynk_room_seat_cap();
  v_lock_timeout text := current_setting('lock_timeout');
  v_event integer;
  v_room uuid;
  v_trim record;
  v_exposure record;
BEGIN
  -- Holding the cap row means every tier or conversion trigger that read the
  -- old cap has committed, and any new one waits for this transaction, so
  -- the unlocked pre-check below reads settled inventory. The trim itself
  -- re-reads it under the event's locks.
  PERFORM 1 FROM public.lynk_room_config c WHERE c.id FOR UPDATE;
  v_cap := public.lynk_room_seat_cap();
  UPDATE public.video_rooms SET max_participants = v_cap
   WHERE id IN (SELECT r.id FROM public.video_rooms r
                 WHERE r.room_kind IS DISTINCT FROM 'call' AND r.status = 'open'
                   AND (r.max_participants IS NULL OR r.max_participants > v_cap)
                 ORDER BY r.id FOR UPDATE SKIP LOCKED);

  PERFORM set_config('lock_timeout', '2s', true);
  FOR v_event IN SELECT * FROM public.sneaky_lynk_open_events() LOOP
    event_id := v_event;
    trimmed := 0;
    trim_error := NULL;
    guest_seats := v_cap - public.sneaky_lynk_event_host_seats(v_event);
    SELECT * INTO v_exposure FROM public.sneaky_lynk_projected_admissions(v_event);
    IF v_exposure.open_ended = 0 AND v_exposure.projected > guest_seats THEN
      BEGIN
        SELECT e.lynk_room_id INTO v_room FROM public.events e WHERE e.id = v_event;
        PERFORM 1 FROM public.video_rooms r WHERE r.uuid = v_room FOR UPDATE;
        PERFORM 1 FROM public.ticket_types
          WHERE ticket_types.event_id = v_event AND category = 'admission'
          ORDER BY id FOR UPDATE;
        PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), v_event);
        guest_seats := v_cap - public.sneaky_lynk_event_host_seats(v_event);
        SELECT * INTO v_trim FROM public.sneaky_lynk_trim_unsold(v_event, guest_seats);
        trimmed := v_trim.trimmed;
      EXCEPTION WHEN OTHERS THEN
        trim_error := SQLERRM;
        trimmed := 0;
      END;
    END IF;
    guest_seats := v_cap - public.sneaky_lynk_event_host_seats(v_event);
    sold_or_held := public.sneaky_lynk_sold_or_held(v_event);
    over_by := greatest(sold_or_held - guest_seats, 0);
    IF trimmed > 0 OR over_by > 0 OR trim_error IS NOT NULL THEN
      RETURN NEXT;
    END IF;
  END LOOP;
  PERFORM set_config('lock_timeout', v_lock_timeout, true);
END;
$function$;
REVOKE ALL ON FUNCTION public.reconcile_lynk_event_seats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_lynk_event_seats() TO service_role;

-- ── 4. Plan rows follow the cap ─────────────────────────────────────────────

-- sneaky_subscription_plans.max_participants and its description were plan
-- room sizes (5, 25, 50). Every plan now gets the room cap. Prices are not
-- touched. The table is absent on databases built without the Sneaky Lynk
-- billing tables, hence the guard.
CREATE OR REPLACE FUNCTION public.sync_lynk_plan_room_size()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_cap integer := public.lynk_room_seat_cap();
BEGIN
  IF to_regclass('public.sneaky_subscription_plans') IS NULL THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.sneaky_subscription_plans'::regclass
              AND attname = 'max_participants' AND NOT attisdropped) THEN
    EXECUTE 'UPDATE public.sneaky_subscription_plans SET max_participants = $1
              WHERE max_participants IS DISTINCT FROM $1' USING v_cap;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.sneaky_subscription_plans'::regclass
              AND attname = 'description' AND NOT attisdropped) THEN
    EXECUTE 'UPDATE public.sneaky_subscription_plans
                SET description = regexp_replace(description, ''Up to [0-9]+ participants'', ''Up to '' || $1 || '' participants'', ''g'')
              WHERE description ~ ''Up to [0-9]+ participants''
                AND regexp_replace(description, ''Up to [0-9]+ participants'', ''Up to '' || $1 || '' participants'', ''g'') <> description' USING v_cap;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.sync_lynk_plan_room_size() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_lynk_plan_room_size() TO service_role;

-- ── The cap-change path ─────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.lynk_room_config_cap_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_over integer;
BEGIN
  -- Plan rows are descriptive; a failure there never blocks the cap change.
  BEGIN
    PERFORM public.sync_lynk_plan_room_size();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'sneaky_subscription_plans did not take the new room size: %', SQLERRM;
  END;
  IF NEW.seat_cap < OLD.seat_cap THEN
    SELECT count(*) INTO v_over FROM public.reconcile_lynk_event_seats() r WHERE r.over_by > 0;
    IF v_over > 0 THEN
      RAISE NOTICE '% Sneaky Lynk event(s) have more tickets sold or held than % seats allow; see public.lynk_event_seat_overage',
        v_over, NEW.seat_cap;
    END IF;
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.lynk_room_config_cap_changed() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS lynk_room_config_cap_changed ON public.lynk_room_config;
CREATE TRIGGER lynk_room_config_cap_changed
  AFTER UPDATE OF seat_cap ON public.lynk_room_config
  FOR EACH ROW WHEN (NEW.seat_cap IS DISTINCT FROM OLD.seat_cap)
  EXECUTE FUNCTION public.lynk_room_config_cap_changed();

-- Plan rows are descriptive; a row the update can't take never blocks this
-- migration, as on the cap-change path.
DO $$
BEGIN
  PERFORM public.sync_lynk_plan_room_size();
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'sneaky_subscription_plans did not take the room size: %', SQLERRM;
END;
$$;

COMMIT;
