-- Cards show only currently purchasable public admission, never a service or extra.
BEGIN;
CREATE FUNCTION public.get_event_card_admission_prices(p_event_ids integer[])
RETURNS TABLE(event_id integer, admission_prices_cents integer[], fee_mode text, free_rsvp boolean)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  WITH eligible_events AS MATERIALIZED (
    SELECT e.id,e.ticketing_enabled,e.price,e.fee_mode
    FROM (SELECT DISTINCT id FROM unnest((p_event_ids)[1:200]) AS requested(id)) wanted
    JOIN public.events e ON e.id=wanted.id
    WHERE public.can_view_event(e.id)
      AND COALESCE(e.visibility,'public')='public'
      AND e.is_hidden IS NOT TRUE
      AND COALESCE(e.status,'active') NOT IN ('draft','cancelled','canceled','suspended')
      AND (e.publish_at IS NULL OR e.publish_at <= now())
      AND COALESCE(e.end_date,e.start_date + interval '6 hours', 'infinity'::timestamptz)
          - interval '30 minutes' > now()
  ), eligible_tiers AS MATERIALIZED (
    SELECT t.id,t.event_id
    FROM eligible_events e JOIN public.ticket_types t ON t.event_id=e.id
    WHERE COALESCE(t.category,'admission')='admission'
      AND COALESCE(t.tier_visibility,'public')='public'
      AND t.is_active IS NOT FALSE AND t.is_sold_out IS NOT TRUE
      AND COALESCE(t.status,'on_sale')='on_sale'
      AND (t.sale_start IS NULL OR (isfinite(t.sale_start) AND t.sale_start <= now()))
      AND (t.sale_end IS NULL OR (isfinite(t.sale_end) AND t.sale_end > now()))
      AND (t.sale_start IS NULL OR t.sale_end IS NULL OR t.sale_start < t.sale_end)
      AND (e.ticketing_enabled IS TRUE OR (e.ticketing_enabled IS FALSE AND t.price_cents=0))
      AND (t.quantity_total IS NULL OR t.quantity_total >
          greatest(COALESCE(t.quantity_sold,0),(
            SELECT count(*) FROM public.tickets x WHERE x.ticket_type_id=t.id
              AND x.status IS DISTINCT FROM 'refunded' AND x.status IS DISTINCT FROM 'void'
          )) + COALESCE(t.quantity_reserved_comp,0) + greatest(COALESCE(t.quantity_held,0),(
            SELECT COALESCE(sum(held.qty),0) FROM (
              SELECT th.quantity AS qty FROM public.ticket_holds th
              WHERE th.ticket_type_id=t.id AND th.status='active' AND th.expires_at > now()
              UNION ALL
              SELECT ch.qty FROM public.cart_holds ch
              WHERE ch.tier_id=t.id AND ch.released=false AND ch.expires_at > now()
            ) held
          )))
  ), priced AS MATERIALIZED (
    SELECT t.event_id, public.ticket_checkout_price(t.id,1) AS p FROM eligible_tiers t
  )
  SELECT e.id,
    COALESCE(array_agg(DISTINCT (p.p->>'unit_price_cents')::integer)
      FILTER (WHERE p.p->>'ok'='true' AND (e.ticketing_enabled IS TRUE OR (p.p->>'unit_price_cents')::integer=0)),
      ARRAY[]::integer[]),
    e.fee_mode::text, e.ticketing_enabled IS FALSE AND COALESCE(e.price,0) = 0
  FROM eligible_events e LEFT JOIN priced p ON p.event_id=e.id
  GROUP BY e.id,e.fee_mode,e.ticketing_enabled,e.price
$$;
REVOKE ALL ON FUNCTION public.get_event_card_admission_prices(integer[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_event_card_admission_prices(integer[]) TO anon, authenticated, service_role;
COMMIT;
