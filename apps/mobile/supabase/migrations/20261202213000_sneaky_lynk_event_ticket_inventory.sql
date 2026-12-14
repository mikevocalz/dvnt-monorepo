-- A Sneaky Lynk event is held in its Lynk room (events.location_type =
-- 'virtual' with a lynk_room_id), so every admission ticket is a seat in that
-- room. The room seats 50 including the host (EVENT_LYNK_MAX_SEATS in
-- supabase/functions/_shared/event-lynk-entitlement.ts). Tier inventory is
-- written by clients under RLS, so the limit has to hold here: without it a
-- guest can pay and be turned away at a full room.
--
-- Other events are untouched. An update that does not raise a tier's quantity
-- is always allowed, so an organizer can lower inventory that predates this.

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

  -- Two tiers saved at once must not each see room for themselves.
  PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), NEW.event_id);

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

DROP TRIGGER IF EXISTS sneaky_lynk_event_inventory ON public.ticket_types;
CREATE TRIGGER sneaky_lynk_event_inventory
  BEFORE INSERT OR UPDATE OF quantity_total, category, is_active, event_id
  ON public.ticket_types
  FOR EACH ROW EXECUTE FUNCTION public.enforce_sneaky_lynk_event_inventory();
