-- One aggregate cap: an admission on an inactive, moved, or untiered tier
-- still occupies a seat. Active inventory and issued tickets are not separate
-- pools. Apply after the initial tier and conversion migrations.
BEGIN;

CREATE FUNCTION public.sneaky_lynk_projected_admissions(
  p_event_id integer, p_tier uuid DEFAULT NULL,
  p_quantity integer DEFAULT NULL, p_sold integer DEFAULT NULL
) RETURNS TABLE(open_ended bigint, projected numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
  WITH active_tiers AS (
    SELECT t.id, t.quantity_total, t.quantity_sold
      FROM public.ticket_types t
     WHERE t.event_id=p_event_id AND t.category='admission' AND t.is_active IS NOT FALSE
       AND t.id IS DISTINCT FROM p_tier
    UNION ALL
    SELECT p_tier, p_quantity, p_sold WHERE p_tier IS NOT NULL
  ), issued AS (
    SELECT k.ticket_type_id, count(*) AS held
      FROM public.tickets k
     WHERE k.event_id=p_event_id AND k.category='admission'
       AND k.status IN ('active','scanned','transfer_pending')
     GROUP BY k.ticket_type_id
  ), active_totals AS (
    SELECT count(*) FILTER (WHERE a.quantity_total IS NULL OR a.quantity_total <= 0) AS open_ended,
           COALESCE(sum(greatest(COALESCE(a.quantity_total,0)::bigint,
             COALESCE(i.held,0) + greatest(0, COALESCE(a.quantity_total,0)::bigint -
                                                  greatest(0,COALESCE(a.quantity_sold,0)::bigint)))),0) AS projected
      FROM active_tiers a LEFT JOIN issued i ON i.ticket_type_id=a.id
  )
  SELECT a.open_ended, a.projected + COALESCE((
    SELECT sum(i.held) FROM issued i
    WHERE NOT EXISTS (SELECT 1 FROM active_tiers t WHERE t.id=i.ticket_type_id)
  ),0) FROM active_totals a;
$$;

REVOKE ALL ON FUNCTION public.sneaky_lynk_projected_admissions(integer,uuid,integer,integer)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.enforce_sneaky_lynk_event_conversion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE exposure record;
BEGIN
  IF (NEW.location_type='virtual' AND NEW.lynk_room_id IS NOT NULL) IS NOT TRUE OR
     (OLD.location_type='virtual' AND OLD.lynk_room_id IS NOT NULL) IS TRUE THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sneaky_lynk_event_inventory'), NEW.id);
  SELECT * INTO exposure FROM public.sneaky_lynk_projected_admissions(NEW.id);
  IF exposure.open_ended > 0 THEN
    RAISE EXCEPTION 'A Sneaky Lynk event needs a ticket quantity on every tier (up to 49 in total)'
      USING ERRCODE='23514';
  END IF;
  IF exposure.projected > 49 THEN
    RAISE EXCEPTION 'A Sneaky Lynk event can admit up to 49 guests; issued and available tickets add up to %',
      exposure.projected USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_sneaky_lynk_event_inventory()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE is_lynk boolean; exposure record;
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
  SELECT * INTO exposure FROM public.sneaky_lynk_projected_admissions(
    NEW.event_id, NEW.id, NEW.quantity_total, NEW.quantity_sold);
  IF exposure.open_ended > 0 THEN
    RAISE EXCEPTION 'A Sneaky Lynk event needs a ticket quantity on every tier (up to 49 in total)'
      USING ERRCODE='23514';
  END IF;
  IF exposure.projected > 49 THEN
    RAISE EXCEPTION 'A Sneaky Lynk event can admit up to 49 guests; issued and available tickets add up to %',
      exposure.projected USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_sneaky_lynk_event_conversion() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_sneaky_lynk_event_inventory() FROM PUBLIC, anon, authenticated;

COMMIT;
