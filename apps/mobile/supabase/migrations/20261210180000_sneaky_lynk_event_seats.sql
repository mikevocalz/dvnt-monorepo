-- Sneaky Lynk events on the seat model (docs/adr/006-lynk-seat-model.md),
-- lane WS-5 of the one-room program.
--
-- Ship order: 20261204040000, 20261204041000, 20261207163000 (and, on
-- production only, 20261204042000), then 20261210023309_lynk_seat_model,
-- then this file. 20261207163000's room sizer (least(50, tickets + 1)) must
-- never run on production without this file: it strands a ticket holder as
-- soon as a co-host is named.
--
-- What this file does:
-- 1. One seat rule for events. An event's host seats are lynk_room_seats'
--    host seats, plus a seat held for an accepted admin/editor co-organizer.
--    Tickets sellable = room seat cap - host seats. The cap is one value,
--    lynk_room_config.seat_cap, read through lynk_room_seat_cap(); the
--    ticket cap triggers, the paid room sizer and the co-host hold read it.
-- 2. A co-host can be named after sales start only while cap - 2 or fewer
--    tickets are sold or held. Naming one trims unsold inventory to cap - 2
--    and re-sizes a paid room, under the room lock and the event inventory
--    lock.
-- 3. An accepted admin/editor co-organizer who joins takes the co-host seat.
-- 4. Start window: a host may start a Sneaky Lynk event from 15 minutes
--    before its start time. A room is never auto-ended before its schedule
--    (lynk_event_room_held_open, read by video_leave_room).
-- 5. No-show refunds: never started 15 minutes after the start time, or
--    live for under 10 minutes and not restarted within 15 minutes. Refund
--    runs resume until event-cancel reports them complete.
-- 6. The lifecycle sweep reads only events that still need work.
-- 7. lynk_cohost_invites is no longer readable by clients; the
--    lynk-cohost-invite edge function lists a user's own invites.
--
-- Lock order everywhere in this file: video_rooms row, then admission
-- ticket_types rows (by id), then the per-event inventory advisory lock.
-- Tier edits take their row then the advisory lock, so they never wait on a
-- lock this file holds while holding one it wants.
BEGIN;

ALTER TABLE public.event_lynk_lifecycle
  ADD COLUMN IF NOT EXISTS host_left_at timestamptz,
  ADD COLUMN IF NOT EXISTS no_show_refund_done_at timestamptz;

-- ── 1. Seats ────────────────────────────────────────────────────────────────

-- The room seat cap: the most seats any Sneaky Lynk room has, hosts included.
-- One row. Every seat rule in SQL and every edge function reads it through
-- lynk_room_seat_cap(); clients read the same function. 50 is the room
-- layout's ceiling (one Grid page), so the check stops there.
CREATE TABLE IF NOT EXISTS public.lynk_room_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  seat_cap integer NOT NULL CHECK (seat_cap BETWEEN 2 AND 50),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.lynk_room_config (id, seat_cap) VALUES (true, 50)
  ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.lynk_room_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lynk_room_config FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE public.lynk_room_config TO service_role;

CREATE OR REPLACE FUNCTION public.lynk_room_seat_cap()
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_cap integer;
BEGIN
  SELECT c.seat_cap INTO v_cap FROM public.lynk_room_config c WHERE c.id;
  IF v_cap IS NULL THEN
    RAISE EXCEPTION 'lynk_room_config has no seat cap row' USING ERRCODE = '55000';
  END IF;
  RETURN v_cap;
END;
$function$;
REVOKE ALL ON FUNCTION public.lynk_room_seat_cap() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lynk_room_seat_cap() TO anon, authenticated, service_role;

-- Co-host claims, now including the accepted admin/editor co-organizers of a
-- Sneaky Lynk event (virtual, the room is the venue). Such a co-organizer can
-- start the room and is admitted into the co-host seat, so the seat is held
-- from the moment they accept. Room-level claims are unchanged from
-- 20261210023309.
CREATE OR REPLACE FUNCTION public.lynk_cohost_claims(
  p_room_id integer,
  p_except_user text DEFAULT NULL
) RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT count(DISTINCT claim.user_id)::integer
  FROM (
    SELECT m.user_id
      FROM public.video_room_members m
     WHERE m.room_id = p_room_id
       AND m.role = 'co-host'
       AND m.status NOT IN ('kicked', 'banned')
    UNION
    SELECT i.invitee_id
      FROM public.lynk_cohost_invites i
     WHERE i.room_id = p_room_id
       AND i.status = 'pending'
       AND EXISTS (
         SELECT 1 FROM public.video_room_members inviter
          WHERE inviter.room_id = p_room_id
            AND inviter.user_id = i.inviter_id
            AND inviter.role IN ('host', 'co-host')
            AND inviter.status NOT IN ('kicked', 'banned'))
       AND NOT EXISTS (
         SELECT 1 FROM public.video_room_members invitee
          WHERE invitee.room_id = p_room_id
            AND invitee.user_id = i.invitee_id
            AND invitee.role = 'host')
    UNION
    SELECT c.user_id::text
      FROM public.video_rooms r
      JOIN public.events e ON e.lynk_room_id = r.uuid
      JOIN public.event_co_organizers c ON c.event_id = e.id
     WHERE r.id = p_room_id
       AND e.location_type = 'virtual'
       AND c.accepted IS TRUE
       AND c.role IN ('admin', 'editor')
       AND c.user_id::text IS DISTINCT FROM e.host_id::text
       AND NOT EXISTS (
         SELECT 1 FROM public.video_room_members gone
          WHERE gone.room_id = p_room_id
            AND gone.user_id = c.user_id::text
            AND gone.status IN ('kicked', 'banned'))
  ) claim
  WHERE p_except_user IS NULL OR claim.user_id IS DISTINCT FROM p_except_user;
$function$;
REVOKE ALL ON FUNCTION public.lynk_cohost_claims(integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lynk_cohost_claims(integer, text) TO service_role;

-- Host seats of a Sneaky Lynk event: lynk_room_seats' host seats for its room.
-- p_room_uuid lets the conversion trigger ask before the event row points at
-- the room; the co-organizer check covers that moment.
CREATE OR REPLACE FUNCTION public.sneaky_lynk_event_host_seats(
  p_event_id integer,
  p_room_uuid uuid DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_room_id integer;
  v_seats integer;
BEGIN
  SELECT r.id INTO v_room_id
    FROM public.video_rooms r
   WHERE r.uuid = coalesce(p_room_uuid,
           (SELECT e.lynk_room_id FROM public.events e WHERE e.id = p_event_id));
  IF v_room_id IS NOT NULL THEN
    SELECT s.host_seats INTO v_seats FROM public.lynk_room_seats(v_room_id) s;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.event_co_organizers c
      JOIN public.events e ON e.id = c.event_id
     WHERE c.event_id = p_event_id AND c.accepted IS TRUE
       AND c.role IN ('admin', 'editor')
       AND c.user_id::text IS DISTINCT FROM e.host_id::text
  ) THEN
    v_seats := 2;
  END IF;
  RETURN least(greatest(coalesce(v_seats, 1), 1), 2);
END;
$function$;
REVOKE ALL ON FUNCTION public.sneaky_lynk_event_host_seats(integer, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sneaky_lynk_event_host_seats(integer, uuid) TO service_role;

-- Admission tickets sold or held: issued tickets (a stale sold counter never
-- hides one), live checkout holds and comps reserved on an on-sale tier. A
-- comp ticket is an issued ticket like any other.
CREATE OR REPLACE FUNCTION public.sneaky_lynk_sold_or_held(p_event_id integer)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH tiers AS (
    SELECT t.id, greatest(coalesce(t.quantity_sold, 0), 0)::bigint AS sold,
           greatest(coalesce(t.quantity_reserved_comp, 0), 0)::bigint AS reserved
      FROM public.ticket_types t
     WHERE t.event_id = p_event_id AND t.category = 'admission' AND t.is_active IS NOT FALSE
  ), issued AS (
    SELECT k.ticket_type_id, count(*)::bigint AS n
      FROM public.tickets k
     WHERE k.event_id = p_event_id AND k.category = 'admission'
       AND k.status IN ('active', 'scanned', 'transfer_pending')
     GROUP BY k.ticket_type_id
  ), holds AS (
    SELECT coalesce(sum(q), 0)::bigint AS n FROM (
      SELECT h.quantity AS q FROM public.ticket_holds h
        JOIN tiers ON tiers.id = h.ticket_type_id
       WHERE h.status = 'active' AND h.expires_at > clock_timestamp()
      UNION ALL
      SELECT c.qty FROM public.cart_holds c
        JOIN tiers ON tiers.id = c.tier_id
       WHERE c.released = false AND c.expires_at > clock_timestamp()
    ) live
  )
  SELECT coalesce((SELECT sum(greatest(t.sold, coalesce(i.n, 0)) + t.reserved)
                     FROM tiers t LEFT JOIN issued i ON i.ticket_type_id = t.id), 0)
       + coalesce((SELECT sum(i.n) FROM issued i
                    WHERE NOT EXISTS (SELECT 1 FROM tiers t WHERE t.id = i.ticket_type_id)), 0)
       + (SELECT n FROM holds);
$function$;
REVOKE ALL ON FUNCTION public.sneaky_lynk_sold_or_held(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sneaky_lynk_sold_or_held(integer) TO service_role;

-- The paid room sizer, replacing 20261207163000's least(50, tickets + 1).
-- Room size = tickets + host seats, so lynk_room_seats' guest seats equal the
-- tickets that can exist. NULL for a free-only event (host plan limits).
CREATE OR REPLACE FUNCTION public.paid_event_lynk_ticket_seats(p_event_id integer)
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
  ) THEN CASE WHEN x.open_ended>0 THEN public.lynk_room_seat_cap()
    ELSE least(public.lynk_room_seat_cap(), x.projected + public.sneaky_lynk_event_host_seats(p_event_id))::integer END
  ELSE NULL END FROM public.sneaky_lynk_projected_admissions(p_event_id) x;
$$;
REVOKE ALL ON FUNCTION public.paid_event_lynk_ticket_seats(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.paid_event_lynk_ticket_seats(integer) TO service_role;

-- Apply the paid room limits: the same conditions applyPaidEventLynkLimits
-- (_shared/event-lynk-entitlement.ts) checked in TypeScript, now in one place
-- so co-host naming can re-size the room under its lock. Returns the seats
-- applied, or NULL when the host's plan limits stay.
CREATE OR REPLACE FUNCTION public.apply_paid_event_lynk_limits(p_event_id integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  e public.events%ROWTYPE;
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
  v_seats := public.paid_event_lynk_ticket_seats(p_event_id);
  IF v_seats IS NULL THEN
    RETURN NULL;
  END IF;
  IF v_seats < 1 OR v_seats > public.lynk_room_seat_cap() THEN
    RAISE EXCEPTION 'Invalid event admission inventory' USING ERRCODE = '22023';
  END IF;
  UPDATE public.video_rooms SET max_participants = v_seats, ends_at = NULL
   WHERE uuid = e.lynk_room_id AND status = 'open'
     AND (max_participants IS DISTINCT FROM v_seats OR ends_at IS NOT NULL);
  RETURN v_seats;
END;
$function$;
REVOKE ALL ON FUNCTION public.apply_paid_event_lynk_limits(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_paid_event_lynk_limits(integer) TO service_role;

-- Ticket cap on conversion to a Sneaky Lynk event: seat cap - host seats.
CREATE OR REPLACE FUNCTION public.enforce_sneaky_lynk_event_conversion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE exposure record; cap integer;
BEGIN
  IF (NEW.location_type='virtual' AND NEW.lynk_room_id IS NOT NULL) IS NOT TRUE OR
     (OLD.location_type='virtual' AND OLD.lynk_room_id IS NOT NULL) IS TRUE THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), NEW.id);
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

-- Ticket cap on tier edits: seat cap - host seats. Reductions are still let through.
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

-- ── 2. Naming a co-host ─────────────────────────────────────────────────────

-- Hold the co-host seat for a ticketed Sneaky Lynk event: refuse while more
-- than seat cap - 2 tickets are sold or held, otherwise lower unsold
-- inventory until at most that many tickets can exist. The caller holds the
-- room lock.
CREATE OR REPLACE FUNCTION public.sneaky_lynk_hold_cohost_seat(p_event_id integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  e public.events%ROWTYPE;
  exposure record;
  v_sold bigint;
  v_excess bigint;
  v_trimmed bigint := 0;
  t record;
  v_cut bigint;
  v_tickets integer := public.lynk_room_seat_cap() - 2;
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

  v_sold := public.sneaky_lynk_sold_or_held(p_event_id);
  IF v_sold > v_tickets THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'event_seats_sold', 'soldOrHeld', v_sold);
  END IF;
  SELECT * INTO exposure FROM public.sneaky_lynk_projected_admissions(p_event_id);
  IF exposure.open_ended > 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'event_seats_sold', 'soldOrHeld', v_sold);
  END IF;
  v_excess := exposure.projected - v_tickets;
  -- Take unsold seats from the tiers with the most of them first.
  FOR t IN
    SELECT tt.id, tt.quantity_total,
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
     ORDER BY 3 DESC, tt.id
  LOOP
    EXIT WHEN v_excess <= 0;
    CONTINUE WHEN t.unsold <= 0;
    v_cut := least(v_excess, t.unsold);
    UPDATE public.ticket_types SET quantity_total = quantity_total - v_cut WHERE id = t.id;
    v_excess := v_excess - v_cut;
    v_trimmed := v_trimmed + v_cut;
  END LOOP;
  IF v_excess > 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'event_seats_sold', 'soldOrHeld', v_sold);
  END IF;
  RETURN jsonb_build_object('ok', true, 'trimmed', v_trimmed);
END;
$function$;
REVOKE ALL ON FUNCTION public.sneaky_lynk_hold_cohost_seat(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sneaky_lynk_hold_cohost_seat(integer) TO service_role;

-- Every way a co-host comes to exist goes through this: a co-host invite, a
-- promotion, an accepted invite, a co-organizer accepting an admin/editor
-- role. When nobody else already holds the co-host seat, the seat is held
-- (refused past seat cap - 2 sold or held), then a paid room is re-sized.
CREATE OR REPLACE FUNCTION public.sneaky_lynk_cohost_seat_guard(
  p_event_id integer,
  p_user_id text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  e public.events%ROWTYPE;
  v_room_id integer;
  v_held jsonb;
BEGIN
  SELECT * INTO e FROM public.events WHERE id = p_event_id;
  IF NOT FOUND OR e.location_type IS DISTINCT FROM 'virtual' OR e.lynk_room_id IS NULL THEN
    RETURN;
  END IF;
  SELECT id INTO v_room_id FROM public.video_rooms WHERE uuid = e.lynk_room_id FOR UPDATE;
  IF v_room_id IS NULL THEN
    RETURN;
  END IF;
  IF public.lynk_cohost_claims(v_room_id, p_user_id) = 0 THEN
    v_held := public.sneaky_lynk_hold_cohost_seat(p_event_id);
    IF coalesce((v_held->>'ok')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'event_seats_sold: % tickets are sold or held, so this Sneaky Lynk has no seat for a co-host',
        v_held->>'soldOrHeld' USING ERRCODE = '23514';
    END IF;
  END IF;
  PERFORM public.apply_paid_event_lynk_limits(p_event_id);
END;
$function$;
REVOKE ALL ON FUNCTION public.sneaky_lynk_cohost_seat_guard(integer, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sneaky_lynk_room_cohost_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_event_id integer; v_user text;
BEGIN
  IF TG_TABLE_NAME = 'lynk_cohost_invites' THEN
    v_user := NEW.invitee_id;
  ELSE
    v_user := NEW.user_id;
  END IF;
  SELECT e.id INTO v_event_id
    FROM public.video_rooms r JOIN public.events e ON e.lynk_room_id = r.uuid
   WHERE r.id = NEW.room_id;
  IF v_event_id IS NOT NULL THEN
    PERFORM public.sneaky_lynk_cohost_seat_guard(v_event_id, v_user);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.sneaky_lynk_room_cohost_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sneaky_lynk_cohost_invite_seat ON public.lynk_cohost_invites;
CREATE TRIGGER sneaky_lynk_cohost_invite_seat
  AFTER INSERT ON public.lynk_cohost_invites
  FOR EACH ROW WHEN (NEW.status = 'pending')
  EXECUTE FUNCTION public.sneaky_lynk_room_cohost_guard();

DROP TRIGGER IF EXISTS sneaky_lynk_cohost_member_seat ON public.video_room_members;
CREATE TRIGGER sneaky_lynk_cohost_member_seat
  AFTER UPDATE OF role ON public.video_room_members
  FOR EACH ROW WHEN (NEW.role = 'co-host' AND OLD.role IS DISTINCT FROM 'co-host')
  EXECUTE FUNCTION public.sneaky_lynk_room_cohost_guard();

CREATE OR REPLACE FUNCTION public.sneaky_lynk_coorganizer_seat_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.accepted IS NOT TRUE OR NEW.role NOT IN ('admin', 'editor') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.accepted IS TRUE AND OLD.role IN ('admin', 'editor')
     AND OLD.event_id = NEW.event_id AND OLD.user_id = NEW.user_id THEN
    RETURN NEW;
  END IF;
  PERFORM public.sneaky_lynk_cohost_seat_guard(NEW.event_id, NEW.user_id::text);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.sneaky_lynk_coorganizer_seat_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sneaky_lynk_coorganizer_seat ON public.event_co_organizers;
CREATE TRIGGER sneaky_lynk_coorganizer_seat
  AFTER INSERT OR UPDATE OF accepted, role, event_id, user_id ON public.event_co_organizers
  FOR EACH ROW EXECUTE FUNCTION public.sneaky_lynk_coorganizer_seat_guard();

-- ── 3. A co-organizer joining takes the co-host seat ────────────────────────

-- video_join_room calls this instead of lynk_admit_member_atomic for an
-- accepted admin/editor co-organizer of the room's event. Free co-host seat:
-- admitted as co-host. Seat taken by someone else: admitted as a guest only
-- with an admission ticket on a ticketed event, because every non-host in a
-- Sneaky Lynk event room holds a ticket.
CREATE OR REPLACE FUNCTION public.lynk_admit_event_cohost_atomic(
  p_room_id integer,
  p_user_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_room public.video_rooms%ROWTYPE;
  e public.events%ROWTYPE;
  v_member public.video_room_members%ROWTYPE;
  v_admission jsonb;
  v_seat_free boolean;
BEGIN
  IF p_room_id IS NULL OR nullif(btrim(p_user_id), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_input');
  END IF;
  SELECT * INTO v_room FROM public.video_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND OR v_room.room_kind IS DISTINCT FROM 'lynk' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'room_not_found');
  END IF;
  SELECT * INTO e FROM public.events WHERE lynk_room_id = v_room.uuid;
  IF NOT FOUND OR e.host_id::text = p_user_id THEN
    RETURN public.lynk_admit_member_seated(p_room_id, p_user_id, false, false);
  END IF;
  -- Hold the co-organizer's standing until this admission commits, as
  -- start_event_lynk_atomic does.
  PERFORM 1 FROM public.event_co_organizers c
   WHERE c.event_id = e.id AND c.user_id::text = p_user_id
     AND c.accepted IS TRUE AND c.role IN ('admin', 'editor')
   FOR SHARE;
  IF NOT FOUND THEN
    RETURN public.lynk_admit_member_seated(p_room_id, p_user_id, false, false);
  END IF;

  SELECT * INTO v_member FROM public.video_room_members
    WHERE room_id = p_room_id AND user_id = p_user_id;
  IF v_member.id IS NOT NULL AND v_member.role IN ('host', 'co-host')
     AND v_member.status NOT IN ('kicked', 'banned') THEN
    RETURN public.lynk_admit_member_seated(p_room_id, p_user_id, false, false);
  END IF;

  v_seat_free := NOT EXISTS (
    SELECT 1 FROM public.video_room_members m
     WHERE m.room_id = p_room_id AND m.role = 'co-host'
       AND m.status NOT IN ('kicked', 'banned') AND m.user_id IS DISTINCT FROM p_user_id
  ) AND NOT EXISTS (
    SELECT 1 FROM public.lynk_cohost_invites i
     WHERE i.room_id = p_room_id AND i.status = 'pending'
       AND i.invitee_id IS DISTINCT FROM p_user_id
       AND EXISTS (SELECT 1 FROM public.video_room_members inviter
                    WHERE inviter.room_id = p_room_id AND inviter.user_id = i.inviter_id
                      AND inviter.role IN ('host', 'co-host')
                      AND inviter.status NOT IN ('kicked', 'banned'))
  );

  IF NOT v_seat_free THEN
    IF e.ticketing_enabled IS TRUE AND e.location_type = 'virtual' AND NOT EXISTS (
      SELECT 1 FROM public.tickets k
       WHERE k.event_id = e.id AND k.user_id::text = p_user_id
         AND k.category = 'admission' AND k.status IN ('active', 'scanned')
    ) THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'cohost_taken');
    END IF;
    RETURN public.lynk_admit_member_seated(p_room_id, p_user_id, false, false);
  END IF;

  BEGIN
    v_admission := public.lynk_admit_member_seated(p_room_id, p_user_id, false, true);
    IF coalesce((v_admission->>'ok')::boolean, false) IS NOT TRUE THEN
      RETURN v_admission;
    END IF;
    UPDATE public.video_room_members SET role = 'co-host'
      WHERE room_id = p_room_id AND user_id = p_user_id AND role IS DISTINCT FROM 'host';
    UPDATE public.lynk_cohost_invites SET status = 'accepted', responded_at = now()
      WHERE room_id = p_room_id AND invitee_id = p_user_id AND status = 'pending';
  EXCEPTION WHEN check_violation THEN
    -- Only an event oversold before the seat rule existed reaches this: the
    -- seat guard found more than seat cap - 2 tickets for a co-host who accepted earlier.
    RETURN jsonb_build_object('ok', false, 'reason', 'event_seats_sold');
  END;
  RETURN v_admission || jsonb_build_object('memberRole', 'co-host');
END;
$function$;
REVOKE ALL ON FUNCTION public.lynk_admit_event_cohost_atomic(integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lynk_admit_event_cohost_atomic(integer, text) TO service_role;

-- ── 4. Start window, host presence, never auto-end early ────────────────────

-- The start RPC from 20261107151000 plus the start window: a Sneaky Lynk
-- event may be started from 15 minutes before its start time. A start with no
-- host or co-host in the room records the host as absent, so a Start that is
-- never followed by the host joining is still refunded.
CREATE OR REPLACE FUNCTION public.start_event_lynk_atomic(p_event_id integer, p_actor text, p_room_uuid uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $function$
DECLARE
  e public.events%ROWTYPE;
  lifecycle public.event_lynk_lifecycle%ROWTYPE;
  synced jsonb;
  started boolean;
  admitted integer;
  at_time timestamptz;
  host_present boolean;
BEGIN
  IF nullif(btrim(p_actor), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_host', 'message', 'Only a host can do this');
  END IF;
  SELECT * INTO e FROM public.events WHERE id = p_event_id FOR UPDATE;
  IF NOT FOUND OR e.lynk_room_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'event_unavailable', 'message', 'Event or Lynk room missing');
  END IF;
  IF e.lynk_room_id IS DISTINCT FROM p_room_uuid THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'event_link_changed',
      'message', 'The event room changed. Open the event again.');
  END IF;
  IF e.host_id IS DISTINCT FROM p_actor THEN
    PERFORM 1 FROM public.event_co_organizers
      WHERE event_id = e.id AND user_id = p_actor AND accepted = true AND role IN ('admin', 'editor')
      FOR SHARE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'not_host', 'message', 'Only a host can do this');
    END IF;
  END IF;
  synced := public.sync_event_lynk_lifecycle(e.id);
  IF coalesce((synced->>'ok')::boolean, false) IS NOT TRUE THEN
    RETURN synced || jsonb_build_object('message', synced->>'error');
  END IF;
  SELECT * INTO lifecycle FROM public.event_lynk_lifecycle WHERE event_id = e.id FOR UPDATE;
  IF lifecycle.state IN ('ended', 'cancelled') THEN
    RETURN jsonb_build_object('ok', false,
      'reason', CASE WHEN lifecycle.state = 'cancelled' THEN 'event_unavailable' ELSE 'room_ended' END,
      'message', CASE WHEN lifecycle.state = 'cancelled' THEN 'This event was cancelled' ELSE 'This Lynk has ended' END,
      'state', lifecycle.state);
  END IF;
  IF lifecycle.state IS NULL OR lifecycle.state NOT IN ('scheduled', 'ready', 'live') THEN
    RAISE EXCEPTION 'Could not verify the Lynk lifecycle';
  END IF;
  at_time := clock_timestamp();
  started := lifecycle.state <> 'live';
  IF started AND e.location_type = 'virtual'
     AND at_time < e.start_date - interval '15 minutes' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_early',
      'message', 'You can start this Lynk 15 minutes before its start time',
      'opensAt', e.start_date - interval '15 minutes');
  END IF;
  host_present := EXISTS (
    SELECT 1 FROM public.video_room_members m
      JOIN public.video_rooms r ON r.id = m.room_id
     WHERE r.uuid = e.lynk_room_id AND m.status = 'active' AND m.role IN ('host', 'co-host'));
  IF started THEN
    UPDATE public.event_lynk_lifecycle SET state = 'live', live_at = at_time,
      started_by = p_actor, updated_at = at_time,
      host_left_at = CASE WHEN host_present THEN NULL ELSE at_time END
      WHERE event_id = e.id;
  END IF;
  UPDATE public.event_lynk_waiting SET admitted_at = at_time
    WHERE event_id = e.id AND admitted_at IS NULL;
  GET DIAGNOSTICS admitted = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'started', started, 'admitted', admitted);
END;
$function$;
REVOKE ALL ON FUNCTION public.start_event_lynk_atomic(integer, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_event_lynk_atomic(integer, text, uuid) TO service_role;

-- Host presence on a live event room. The last host or co-host going inactive
-- stamps host_left_at; any host or co-host becoming active again (a restart in
-- the same room) clears it. Hosts are never released as stale
-- (release_stale_lynk_seats), so a stamp means a real leave, kick or end.
CREATE OR REPLACE FUNCTION public.track_event_lynk_host_presence()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_uuid uuid; now_hosting boolean; was_hosting boolean;
BEGIN
  now_hosting := coalesce(NEW.status = 'active' AND NEW.role IN ('host', 'co-host'), false);
  was_hosting := false;
  IF TG_OP = 'UPDATE' THEN
    was_hosting := coalesce(OLD.status = 'active' AND OLD.role IN ('host', 'co-host'), false);
  END IF;
  IF now_hosting = was_hosting THEN
    RETURN NEW;
  END IF;
  SELECT uuid INTO v_uuid FROM public.video_rooms WHERE id = NEW.room_id;
  IF v_uuid IS NULL THEN
    RETURN NEW;
  END IF;
  IF now_hosting THEN
    UPDATE public.event_lynk_lifecycle SET host_left_at = NULL, updated_at = clock_timestamp()
      WHERE room_uuid = v_uuid AND state = 'live' AND host_left_at IS NOT NULL;
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.video_room_members m
     WHERE m.room_id = NEW.room_id AND m.status = 'active' AND m.role IN ('host', 'co-host')
  ) THEN
    UPDATE public.event_lynk_lifecycle SET host_left_at = clock_timestamp(), updated_at = clock_timestamp()
      WHERE room_uuid = v_uuid AND state = 'live' AND host_left_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.track_event_lynk_host_presence() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS event_lynk_host_presence ON public.video_room_members;
CREATE TRIGGER event_lynk_host_presence
  AFTER INSERT OR UPDATE OF status, role ON public.video_room_members
  FOR EACH ROW EXECUTE FUNCTION public.track_event_lynk_host_presence();

-- A lifecycle row moved to a different room starts with no host absence.
CREATE OR REPLACE FUNCTION public.reset_event_lynk_host_presence()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.room_uuid IS DISTINCT FROM OLD.room_uuid THEN
    NEW.host_left_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reset_event_lynk_host_presence() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS event_lynk_lifecycle_room_change ON public.event_lynk_lifecycle;
CREATE TRIGGER event_lynk_lifecycle_room_change
  BEFORE UPDATE OF room_uuid ON public.event_lynk_lifecycle
  FOR EACH ROW EXECUTE FUNCTION public.reset_event_lynk_host_presence();

-- True while a Sneaky Lynk event room must stay open: the event is not
-- cancelled and its scheduled end (the same effective end as
-- sync_event_lynk_lifecycle) has not passed. video_leave_room reads it before
-- ending a room for "everyone left" or "no host left".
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
  duration_end timestamptz;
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
  duration_end := r.ends_at;
  IF r.ends_at IS NOT NULL AND r.created_at IS NOT NULL THEN
    duration_end := greatest(e.start_date, r.created_at) + greatest(interval '0', r.ends_at - r.created_at);
  END IF;
  IF e.end_date IS NOT NULL THEN
    effective_end := least(e.end_date, duration_end);
  ELSE
    effective_end := greatest(e.start_date + interval '6 hours', duration_end);
  END IF;
  RETURN clock_timestamp() < effective_end;
END;
$function$;
REVOKE ALL ON FUNCTION public.lynk_event_room_held_open(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lynk_event_room_held_open(integer) TO service_role;

-- ── 5. No-show refunds ──────────────────────────────────────────────────────

-- Which no-show, if any, a ticketed Sneaky Lynk event is in right now:
--   never_started  15 minutes past the start time and never started.
--   short_session  live for under 10 minutes (to the last host leaving or the
--                  room ending) and not restarted: the room has ended, or no
--                  host has been back for 15 minutes (and the start-time grace
--                  has passed).
-- A host or co-host whose heartbeat (last_seen_at, every 30 s from
-- video_heartbeat) is older than the 3-minute stale window that
-- release_stale_lynk_seats uses counts as gone from their last heartbeat. That
-- is for this timing only: their membership and seat are left alone, so a host
-- whose app crashed can still come back.
-- The claim below re-reads it under the event lock; the sweep uses it to pick
-- events.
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
     OR e.start_date IS NULL THEN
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
REVOKE ALL ON FUNCTION public.event_lynk_no_show_kind(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_lynk_no_show_kind(integer) TO service_role;

-- The atomic claim event-cancel calls before moving money. Same event row lock
-- as start_event_lynk_atomic. 'resumed' now lasts until the refund run is
-- recorded complete, not two hours.
CREATE OR REPLACE FUNCTION public.claim_event_lynk_no_show_cancellation(p_event_id integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  e public.events%ROWTYPE;
  l public.event_lynk_lifecycle%ROWTYPE;
  at_time timestamptz;
  kind text;
  never_started CONSTANT text := 'The host did not start this Sneaky Lynk within 15 minutes of its start time.';
  short_session CONSTANT text := 'The Sneaky Lynk ended within 10 minutes of going live and the host did not restart it.';
BEGIN
  SELECT * INTO e FROM public.events WHERE id=p_event_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_no_show'; END IF;
  SELECT * INTO l FROM public.event_lynk_lifecycle WHERE event_id=e.id FOR UPDATE;
  at_time := clock_timestamp();
  IF e.status='cancelled' AND e.cancel_reason IN (never_started, short_session)
     AND e.cancelled_at <= at_time AND l.no_show_refund_done_at IS NULL THEN
    RETURN 'resumed';
  END IF;
  kind := public.event_lynk_no_show_kind(e.id);
  IF kind IS NULL THEN RETURN 'not_no_show'; END IF;
  UPDATE public.events SET status='cancelled', cancelled_at=at_time,
    cancel_reason=CASE kind WHEN 'never_started' THEN never_started ELSE short_session END
    WHERE id=e.id;
  RETURN 'cancelled';
END;
$$;
REVOKE ALL ON FUNCTION public.claim_event_lynk_no_show_cancellation(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_event_lynk_no_show_cancellation(integer) TO service_role;

-- Recorded by the sweep when event-cancel answers done: true.
CREATE OR REPLACE FUNCTION public.complete_event_lynk_no_show_refund(p_event_id integer)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH done AS (
    UPDATE public.event_lynk_lifecycle l SET no_show_refund_done_at = clock_timestamp()
      FROM public.events e
     WHERE l.event_id = p_event_id AND e.id = l.event_id AND e.status = 'cancelled'
       AND e.cancel_reason IN (
         'The host did not start this Sneaky Lynk within 15 minutes of its start time.',
         'The Sneaky Lynk ended within 10 minutes of going live and the host did not restart it.')
       AND l.no_show_refund_done_at IS NULL
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM done);
$$;
REVOKE ALL ON FUNCTION public.complete_event_lynk_no_show_refund(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_event_lynk_no_show_refund(integer) TO service_role;

-- 'claim' when event-cancel should be asked to cancel and refund, 'resume'
-- when a no-show refund run is unfinished, otherwise NULL.
CREATE OR REPLACE FUNCTION public.event_lynk_refund_due(p_event_id integer)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN e.status = 'cancelled' AND e.cancel_reason IN (
           'The host did not start this Sneaky Lynk within 15 minutes of its start time.',
           'The Sneaky Lynk ended within 10 minutes of going live and the host did not restart it.')
         AND l.no_show_refund_done_at IS NULL THEN 'resume'
    WHEN public.event_lynk_no_show_kind(e.id) IS NOT NULL THEN 'claim'
  END
  FROM public.events e LEFT JOIN public.event_lynk_lifecycle l ON l.event_id = e.id
  WHERE e.id = p_event_id;
$$;
REVOKE ALL ON FUNCTION public.event_lynk_refund_due(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_lynk_refund_due(integer) TO service_role;

-- ── 6. Sweep candidates ─────────────────────────────────────────────────────

-- One keyset page of events the lifecycle sweep still has work on: no
-- lifecycle row or one for another room, a non-terminal lifecycle, an open
-- room, a short session ended in the last week that may still be claimed, or
-- an unfinished no-show refund. Terminal, closed, settled events are skipped.
CREATE OR REPLACE FUNCTION public.event_lynk_sweep_page(p_after integer, p_limit integer)
RETURNS TABLE (event_id integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT e.id
    FROM public.events e
    LEFT JOIN public.event_lynk_lifecycle l ON l.event_id = e.id
    LEFT JOIN public.video_rooms r ON r.uuid = e.lynk_room_id
   WHERE e.lynk_room_id IS NOT NULL AND e.id > coalesce(p_after, 0)
     AND (
       l.event_id IS NULL
       OR l.room_uuid IS DISTINCT FROM e.lynk_room_id
       OR l.state NOT IN ('ended', 'cancelled')
       OR r.status = 'open'
       OR (e.status = 'cancelled' AND l.no_show_refund_done_at IS NULL
           AND e.cancel_reason IN (
             'The host did not start this Sneaky Lynk within 15 minutes of its start time.',
             'The Sneaky Lynk ended within 10 minutes of going live and the host did not restart it.'))
       OR (l.state = 'ended' AND l.live_at IS NOT NULL AND e.status::text IN ('active', 'published')
           AND e.location_type = 'virtual' AND e.ticketing_enabled IS TRUE
           AND coalesce(l.ended_at, clock_timestamp()) > clock_timestamp() - interval '7 days')
     )
   ORDER BY e.id
   LIMIT greatest(1, least(coalesce(p_limit, 500), 500));
$$;
REVOKE ALL ON FUNCTION public.event_lynk_sweep_page(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_lynk_sweep_page(integer, integer) TO service_role;

-- ── 7. Co-host invites are not public ───────────────────────────────────────

-- 20260904200600 granted select to anon and authenticated with using (true):
-- anyone could read who invited whom. The lynk-cohost-invite edge function
-- now lists a user's own invites with the service role.
DROP POLICY IF EXISTS lynk_cohost_invites_select ON public.lynk_cohost_invites;
REVOKE ALL ON public.lynk_cohost_invites FROM anon, authenticated;

COMMIT;
