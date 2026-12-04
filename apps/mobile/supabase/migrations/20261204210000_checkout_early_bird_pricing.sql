-- Online buyers share a quantity-aware price decision; the tier lock rechecks
-- it before any hold/free issue. No catalog or historic orders are updated.
BEGIN;
CREATE FUNCTION public.ticket_checkout_price(p_tier_id uuid, p_quantity integer, p_exclude_cart_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_tier public.ticket_types%ROWTYPE;
  v_price integer;
  v_used bigint;
  v_band jsonb;
  v_end bigint := 0;
BEGIN
  IF p_quantity IS NULL OR p_quantity < 1 THEN
    RETURN jsonb_build_object('ok',false,'error','invalid_quantity');
  END IF;
  SELECT * INTO v_tier FROM public.ticket_types WHERE id = p_tier_id;
  IF NOT FOUND OR v_tier.price_cents IS NULL THEN
    RETURN jsonb_build_object('ok',false,'error','tier_not_found');
  END IF;
  SELECT (e->>'price_cents')::integer INTO v_price
  FROM jsonb_array_elements(v_tier.price_schedule) e
  WHERE (e->>'effective_at')::timestamptz <= clock_timestamp()
  ORDER BY (e->>'effective_at')::timestamptz DESC LIMIT 1;
  IF v_price IS NOT NULL THEN
    RETURN jsonb_build_object('ok',true,'unit_price_cents',v_price);
  END IF;

  IF COALESCE(jsonb_array_length(v_tier.sub_allocations),0) > 0 THEN
    SELECT greatest(COALESCE(v_tier.quantity_sold,0), (
      SELECT count(*) FROM public.tickets WHERE ticket_type_id=p_tier_id
        AND status IS DISTINCT FROM 'refunded' AND status IS DISTINCT FROM 'void'
    )) + COALESCE((
      SELECT sum(quantity) FROM public.ticket_holds
      WHERE ticket_type_id=p_tier_id AND status='active' AND expires_at > clock_timestamp()
    ),0) + COALESCE((
      SELECT sum(qty) FROM public.cart_holds
      WHERE tier_id=p_tier_id AND released=false AND expires_at > clock_timestamp()
        AND (p_exclude_cart_id IS NULL OR cart_id <> p_exclude_cart_id)
    ),0) INTO v_used;

    FOR v_band IN SELECT value FROM jsonb_array_elements(v_tier.sub_allocations) LOOP
      v_end := v_end + (v_band->>'quantity')::integer;
      IF v_used < v_end THEN
        -- One line carries one unit price. Never apply it to more seats than
        -- remain at that price, or silently promote the whole order to $25.
        IF p_quantity > v_end - v_used THEN
          RETURN jsonb_build_object('ok',false,'error','price_band_limit','remaining',v_end-v_used);
        END IF;
        RETURN jsonb_build_object('ok',true,'unit_price_cents',(v_band->>'price_cents')::integer);
      END IF;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('ok',true,'unit_price_cents',v_tier.price_cents);
END;
$$;
REVOKE ALL ON FUNCTION public.ticket_checkout_price(uuid,integer,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ticket_checkout_price(uuid,integer,uuid) TO service_role;

CREATE FUNCTION public.ticket_purchase_hold_priced_atomic(
  p_ticket_type_id uuid, p_quantity integer, p_expected_unit_price_cents integer,
  p_payment_intent_id text DEFAULT NULL, p_user_id text DEFAULT NULL,
  p_guest_email text DEFAULT NULL, p_hold_seconds integer DEFAULT 600
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_price jsonb;
BEGIN
  PERFORM 1 FROM public.ticket_types WHERE id=p_ticket_type_id FOR UPDATE;
  v_price := public.ticket_checkout_price(p_ticket_type_id,p_quantity);
  IF v_price->>'ok' IS DISTINCT FROM 'true' THEN RETURN v_price; END IF;
  IF (v_price->>'unit_price_cents')::integer IS DISTINCT FROM p_expected_unit_price_cents THEN
    RETURN jsonb_build_object('ok',false,'error','quote_changed');
  END IF;
  RETURN public.ticket_purchase_hold_atomic(
    p_ticket_type_id,p_quantity,p_payment_intent_id,p_user_id,p_guest_email,p_hold_seconds,NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.ticket_purchase_hold_priced_atomic(uuid,integer,integer,text,text,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ticket_purchase_hold_priced_atomic(uuid,integer,integer,text,text,text,integer) TO service_role;

-- Keep current production permissions, ownership, and unrelated hotfixes.
DO $patch$
DECLARE
  src text;
  old text;
  new text;
BEGIN
  src := pg_get_functiondef('public.cart_create_hold(uuid,integer,jsonb)'::regprocedure);
  old := 'v_price integer;';
  IF (length(src) - length(replace(src,old,''))) <> length(old) THEN
    RAISE EXCEPTION 'Unexpected cart pricing declaration';
  END IF;
  src := replace(src,old,old || E'\n  v_checkout_prices jsonb := ''{}''::jsonb;\n  v_checkout_quote jsonb;');

  old := 'UPDATE public.cart_holds SET released = true, released_at = now()';
  new := $cart$
  -- The tier rows were locked above. Quote every full grouped quantity before
  -- changing any holds, then reuse the price for all lines of that tier.
  FOR v_line IN
    SELECT tier_id, SUM(quantity)::integer AS quantity
    FROM public.cart_line_items WHERE cart_id=p_cart_id AND tier_id IS NOT NULL
    GROUP BY tier_id
  LOOP
    v_checkout_quote := public.ticket_checkout_price(v_line.tier_id, v_line.quantity, p_cart_id);
    IF v_checkout_quote->>'ok' IS DISTINCT FROM 'true' THEN
      RETURN v_checkout_quote || jsonb_build_object('tierId',v_line.tier_id);
    END IF;
    v_checkout_prices := v_checkout_prices || jsonb_build_object(v_line.tier_id::text, v_checkout_quote->'unit_price_cents');
  END LOOP;
  UPDATE public.cart_holds SET released = true, released_at = now()
$cart$;
  IF (length(src) - length(replace(src,old,''))) <> length(old) THEN
    RAISE EXCEPTION 'Unexpected cart hold release definition';
  END IF;
  src := replace(src,old,new);
  old := 'v_price := public.ticket_type_current_price_cents(v_line.tier_id);';
  IF (length(src) - length(replace(src,old,''))) <> length(old) THEN
    RAISE EXCEPTION 'Unexpected cart pricing definition';
  END IF;
  EXECUTE replace(src,old,'v_price := (v_checkout_prices->>v_line.tier_id::text)::integer;');

  src := pg_get_functiondef('public.free_ticket_checkout_atomic(uuid,jsonb,jsonb)'::regprocedure);
  old := $free_old$IF v_tier.price_cents IS DISTINCT FROM (p_order->>'expected_unit_price_cents')::integer
     OR coalesce(v_order.discount_cents, 0)::bigint <>
        v_tier.price_cents::bigint * v_quantity THEN
    RETURN jsonb_build_object('ok', false, 'error', 'quote_changed');
  END IF;$free_old$;
  new := $free_new$
  DECLARE
    quoted jsonb;
    quoted_price integer;
  BEGIN
    quoted := public.ticket_checkout_price(p_ticket_type_id,v_quantity);
    IF quoted->>'ok' IS DISTINCT FROM 'true' THEN RETURN quoted; END IF;
    quoted_price := (quoted->>'unit_price_cents')::integer;
    IF quoted_price IS DISTINCT FROM (p_order->>'expected_unit_price_cents')::integer
       OR coalesce(v_order.discount_cents,0)::bigint <> quoted_price::bigint * v_quantity THEN
      RETURN jsonb_build_object('ok',false,'error','quote_changed');
    END IF;
  END;
$free_new$;
  IF (length(src) - length(replace(src,old,''))) <> length(old) THEN
    RAISE EXCEPTION 'Unexpected free checkout pricing definition';
  END IF;
  EXECUTE replace(src,old,new);
END;
$patch$;
COMMIT;
