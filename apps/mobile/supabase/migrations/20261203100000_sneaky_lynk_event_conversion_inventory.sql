-- 20261202213000 caps a Sneaky Lynk event at 49 admission tickets whenever a
-- tier is written. It never looked at the other direction: an ordinary event
-- with 300 tickets could afterwards be made a Sneaky Lynk event (location_type
-- set to 'virtual', or a room linked to an event that is already virtual) and
-- keep every tier. Event rows are edited by clients under RLS, so the check
-- has to hold here.
--
-- The change is refused, never trimmed: tickets already sold are seats that
-- have been paid for, and lowering inventory is the organizer's decision.
-- Three things refuse it, counted the way the tier trigger counts:
--   * an active admission tier with no quantity,
--   * active admission tiers adding up to more than 49,
--   * more than 49 admission tickets already held (active or scanned), which
--     inventory alone misses once a sold tier has been lowered or switched off.
--
-- Only the change INTO a Sneaky Lynk event is checked. An event that already
-- is one, and every other event, is untouched by this trigger.

CREATE OR REPLACE FUNCTION public.enforce_sneaky_lynk_event_conversion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  max_tickets CONSTANT integer := 49;
  open_ended bigint;
  inventory bigint;
  held bigint;
BEGIN
  IF (NEW.location_type = 'virtual' AND NEW.lynk_room_id IS NOT NULL) IS NOT TRUE THEN
    RETURN NEW;
  END IF;
  IF (OLD.location_type = 'virtual' AND OLD.lynk_room_id IS NOT NULL) IS TRUE THEN
    RETURN NEW;
  END IF;

  -- Shared with the tier trigger, so a tier saved while the event is being
  -- converted is either counted here or checked against the converted event.
  PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), NEW.id);

  SELECT count(*) FILTER (WHERE t.quantity_total IS NULL OR t.quantity_total <= 0),
         COALESCE(SUM(t.quantity_total), 0)
    INTO open_ended, inventory
    FROM public.ticket_types t
   WHERE t.event_id = NEW.id
     AND t.category = 'admission'
     AND t.is_active IS NOT FALSE;

  IF open_ended > 0 THEN
    RAISE EXCEPTION 'A Sneaky Lynk event needs a ticket quantity on every tier (up to % in total)', max_tickets
      USING ERRCODE = '23514';
  END IF;
  IF inventory > max_tickets THEN
    RAISE EXCEPTION 'A Sneaky Lynk event can sell up to % tickets; these tiers add up to %',
      max_tickets, inventory
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*)
    INTO held
    FROM public.tickets k
   WHERE k.event_id = NEW.id
     AND k.category = 'admission'
     AND k.status IN ('active', 'scanned');

  IF held > max_tickets THEN
    RAISE EXCEPTION 'A Sneaky Lynk event can sell up to % tickets; % are already sold',
      max_tickets, held
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_sneaky_lynk_event_conversion() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sneaky_lynk_event_conversion ON public.events;
CREATE TRIGGER sneaky_lynk_event_conversion
  BEFORE UPDATE OF location_type, lynk_room_id
  ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.enforce_sneaky_lynk_event_conversion();

-- The tier trigger, unchanged in what it allows and refuses. The one edit is
-- that it takes the per-event lock BEFORE reading the event instead of after:
-- with the lock taken later, a tier saved in the same moment as a conversion
-- read "not a Sneaky Lynk event" and left without waiting, while the
-- conversion could not yet see that tier, and both committed.
CREATE OR REPLACE FUNCTION public.enforce_sneaky_lynk_event_inventory()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  max_tickets CONSTANT integer := 49;
  held_in_lynk boolean;
  other_tickets bigint;
BEGIN
  IF NEW.category IS DISTINCT FROM 'admission' OR NEW.is_active IS FALSE THEN
    RETURN NEW;
  END IF;

  -- Two tiers saved at once must not each see room for themselves, and a tier
  -- must not slip past an event that is being converted.
  PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), NEW.event_id);

  SELECT e.location_type = 'virtual' AND e.lynk_room_id IS NOT NULL
    INTO held_in_lynk
    FROM public.events e
   WHERE e.id = NEW.event_id;
  IF held_in_lynk IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.event_id = NEW.event_id
     AND OLD.category = 'admission'
     AND OLD.is_active IS NOT FALSE
     AND NEW.quantity_total IS NOT NULL
     AND OLD.quantity_total IS NOT NULL
     AND NEW.quantity_total <= OLD.quantity_total THEN
    RETURN NEW;
  END IF;

  IF NEW.quantity_total IS NULL OR NEW.quantity_total <= 0 THEN
    RAISE EXCEPTION 'A Sneaky Lynk event needs a ticket quantity on every tier (up to % in total)', max_tickets
      USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM(t.quantity_total), 0)
    INTO other_tickets
    FROM public.ticket_types t
   WHERE t.event_id = NEW.event_id
     AND t.category = 'admission'
     AND t.is_active IS NOT FALSE
     AND t.id IS DISTINCT FROM NEW.id;

  IF other_tickets + NEW.quantity_total > max_tickets THEN
    RAISE EXCEPTION 'A Sneaky Lynk event can sell up to % tickets; these tiers add up to %',
      max_tickets, other_tickets + NEW.quantity_total
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_sneaky_lynk_event_inventory() FROM PUBLIC, anon, authenticated;
