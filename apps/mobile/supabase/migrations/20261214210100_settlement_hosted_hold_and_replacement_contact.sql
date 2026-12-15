-- Forward delta for the settlement runtime production adopted in 20261128083607.
-- Brings the installed runtime up to the reviewed artifact in
-- docs/payments/drafts/settlement-adoption.generated.sql:
--   1. settlement_hosted_ticket_hold reuses a hosted order's reservation on retry.
--   2. settlement_replacement_accept copies a guest's bound contact onto the
--      replacement order inside the same transaction, before provider dispatch.
-- No control, cutover, release policy or recipient row changes. Every
-- execution gate in dvnt_settlement.controls stays off.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $require$ BEGIN
 IF to_regclass('dvnt_settlement.checkouts') IS NULL
  OR to_regprocedure('public.settlement_replacement_accept(uuid,text,text,bigint,text,jsonb,jsonb,text,boolean,jsonb)') IS NULL
  OR to_regprocedure('public.set_web_ticket_order_contact(uuid,text,text,text)') IS NULL
  OR to_regprocedure('public.ticket_purchase_hold_atomic(uuid,integer,text,text,text,integer,text)') IS NULL
 THEN RAISE EXCEPTION 'adopted settlement runtime (20261128083607) required'; END IF;
END $require$;

-- Reuse a hosted order's exact reservation on retry, including at the buyer cap.
CREATE FUNCTION public.settlement_hosted_ticket_hold(p_order_id uuid, p_session_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 c dvnt_settlement.checkouts%ROWTYPE; o public.orders%ROWTYPE; h record;
 tier uuid; deadline timestamptz; hold_kind text; result jsonb; session_deadline timestamptz;
BEGIN
 SELECT * INTO STRICT c FROM dvnt_settlement.checkouts WHERE order_id=p_order_id FOR UPDATE;
 SELECT * INTO STRICT o FROM public.orders WHERE id=p_order_id FOR UPDATE;
 IF c.snapshot->>'rail' NOT IN ('guest-checkout','ticket-checkout')
 OR p_session_id IS NULL OR o.stripe_checkout_session_id IS DISTINCT FROM p_session_id
 OR o.status IS DISTINCT FROM 'payment_pending' OR o.charge_model IS DISTINCT FROM 'separate_charges_and_transfers'
 THEN RAISE EXCEPTION 'hosted checkout reservation mismatch'; END IF;
 tier := (c.snapshot->'selection'->>'ticket_type_id')::uuid;
 session_deadline := to_timestamp((c.stripe_params->>'expires_at')::bigint);
 IF tier IS NULL OR session_deadline IS NULL OR session_deadline <= clock_timestamp()
 THEN RAISE EXCEPTION 'hosted checkout expired or unverified'; END IF;
 IF c.stripe_params->>'payment_method_types[1]' = 'us_bank_account' THEN
  hold_kind := 'async_settlement';
  deadline := greatest(session_deadline + interval '1 minute',c.attempted_at + interval '7 days');
 ELSE
  hold_kind := 'checkout'; deadline := session_deadline + interval '1 minute';
 END IF;
 BEGIN
  SELECT * INTO STRICT h FROM public.ticket_holds WHERE payment_intent_id=p_session_id FOR UPDATE;
 EXCEPTION WHEN NO_DATA_FOUND THEN
  result := public.ticket_purchase_hold_atomic(tier,o.quantity,p_session_id,o.user_id,o.guest_email,
   greatest(60,ceil(extract(epoch FROM deadline-now()))::int),hold_kind);
  IF result->>'ok' = 'true' AND ((result->>'expiresAt') IS NULL OR (result->>'expiresAt')::timestamptz < deadline)
  THEN RAISE EXCEPTION 'hosted checkout reservation too short'; END IF;
  RETURN result;
 END;
 IF h.ticket_type_id IS DISTINCT FROM tier OR h.event_id IS DISTINCT FROM o.event_id OR h.quantity IS DISTINCT FROM o.quantity
 OR h.user_id IS DISTINCT FROM o.user_id OR lower(btrim(h.guest_email)) IS DISTINCT FROM lower(btrim(o.guest_email))
 OR h.hold_kind IS DISTINCT FROM hold_kind
 THEN RAISE EXCEPTION 'hosted checkout reservation mismatch'; END IF;
 IF h.status IS DISTINCT FROM 'active' OR h.expires_at IS NULL OR h.expires_at <= clock_timestamp() THEN
  RETURN jsonb_build_object('ok',false,'error','reservation_expired');
 END IF;
 UPDATE public.ticket_holds SET expires_at=greatest(expires_at,deadline) WHERE id=h.id;
 RETURN jsonb_build_object('ok',true,'holdId',h.id,'expiresAt',greatest(h.expires_at,deadline));
END $$;
REVOKE ALL ON FUNCTION public.settlement_hosted_ticket_hold(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.settlement_hosted_ticket_hold(uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.settlement_replacement_accept(p_quote_id uuid,p_actor_id text,p_guest_session_hash text,
 p_accepted_total_cents bigint,p_accepted_currency text,p_intent jsonb,p_session jsonb,p_platform_account text,p_livemode boolean,p_charges jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q dvnt_settlement.replacement_quotes%ROWTYPE; original public.orders%ROWTYPE; successor public.orders%ROWTYPE;
 checkout dvnt_settlement.checkouts%ROWTYPE; s uuid; fresh jsonb; v jsonb; proof jsonb; ancestors uuid[];
 ancestor uuid; new_cart uuid; new_order uuid:=gen_random_uuid(); item jsonb; new_line uuid; line_map jsonb:='{}';
 hold jsonb; parent_c dvnt_settlement.checkouts%ROWTYPE; replacement dvnt_settlement.checkout_replacements%ROWTYPE;
BEGIN
 SELECT * INTO q FROM dvnt_settlement.replacement_quotes WHERE id=p_quote_id;
 IF q.id IS NULL THEN RAISE EXCEPTION 'replacement unavailable'; END IF;
 s:=dvnt_settlement.replacement_authorize(q.original_order_id,p_actor_id,p_guest_session_hash,p_quote_id);
 SELECT * INTO STRICT q FROM dvnt_settlement.replacement_quotes WHERE id=p_quote_id FOR UPDATE;
 IF q.actor_id IS DISTINCT FROM p_actor_id OR (q.accepted_at IS NULL AND q.guest_session_id IS DISTINCT FROM s)
 OR p_accepted_total_cents IS DISTINCT FROM (q.snapshot->'order'->>'total_cents')::bigint
 OR p_accepted_currency IS DISTINCT FROM q.snapshot->'order'->>'currency' THEN RAISE EXCEPTION 'replacement acceptance mismatch'; END IF;
 IF q.accepted_at IS NOT NULL THEN
  SELECT * INTO STRICT successor FROM public.orders WHERE id=q.successor_order_id;
  SELECT * INTO STRICT checkout FROM dvnt_settlement.checkouts WHERE order_id=successor.id;
  IF s IS NOT NULL THEN
   INSERT INTO dvnt_settlement.replacement_recovery_resumptions(session_id,quote_id) VALUES(s,q.id) ON CONFLICT(session_id) DO NOTHING;
   UPDATE dvnt_settlement.guest_recovery_sessions SET consumed_at=coalesce(consumed_at,clock_timestamp()) WHERE id=s;
  END IF;
 ELSE
  IF q.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'replacement quote expired'; END IF;
  IF EXISTS(SELECT 1 FROM dvnt_settlement.checkout_replacements WHERE original_order_id=q.original_order_id)
   THEN RAISE EXCEPTION 'replacement already authorized; recover existing successor'; END IF;
  SELECT * INTO STRICT original FROM public.orders WHERE id=q.original_order_id;
  -- All events share the global buyer mutex acquired by authorization.
  IF (SELECT count(*) FROM dvnt_settlement.checkout_replacements r JOIN public.orders o ON o.id=r.successor_order_id
   WHERE o.id<>original.id AND (CASE WHEN original.user_id IS NOT NULL THEN o.user_id=original.user_id
     ELSE o.user_id IS NULL AND lower(o.guest_email)=lower(original.guest_email) END)
   AND (EXISTS(SELECT 1 FROM public.ticket_holds h WHERE h.status='active' AND h.payment_intent_id IN('replacement:'||o.id::text,o.stripe_payment_intent_id,o.stripe_checkout_session_id))
    OR EXISTS(SELECT 1 FROM public.cart_holds h WHERE h.cart_id=o.cart_id AND NOT h.released)))
   >=(SELECT max_active_replacements FROM dvnt_settlement.controls WHERE singleton)
   THEN RAISE EXCEPTION 'replacement active inventory limit reached'; END IF;
  IF (SELECT coalesce(sum(o.quantity),0) FROM dvnt_settlement.checkout_replacements r JOIN public.orders o ON o.id=r.successor_order_id
   WHERE o.id<>original.id AND (CASE WHEN original.user_id IS NOT NULL THEN o.user_id=original.user_id
     ELSE o.user_id IS NULL AND lower(o.guest_email)=lower(original.guest_email) END)
   AND (EXISTS(SELECT 1 FROM public.ticket_holds h WHERE h.status='active' AND h.payment_intent_id IN('replacement:'||o.id::text,o.stripe_payment_intent_id,o.stripe_checkout_session_id))
    OR EXISTS(SELECT 1 FROM public.cart_holds h WHERE h.cart_id=o.cart_id AND NOT h.released)))+(q.snapshot->'order'->>'quantity')::bigint
   >(SELECT max_active_replacement_units FROM dvnt_settlement.controls WHERE singleton)
   THEN RAISE EXCEPTION 'replacement active inventory unit limit reached'; END IF;
  SELECT * INTO STRICT parent_c FROM dvnt_settlement.checkouts WHERE order_id=original.id;
  WITH RECURSIVE chain(id) AS(SELECT original.id UNION SELECT r.original_order_id FROM dvnt_settlement.checkout_replacements r JOIN chain pathnode ON r.successor_order_id=pathnode.id)
   SELECT array_agg(id ORDER BY id) INTO ancestors FROM chain;
  FOREACH ancestor IN ARRAY ancestors LOOP PERFORM dvnt_settlement.replacement_assert_clear(ancestor); END LOOP;
  IF EXISTS(SELECT 1 FROM dvnt_settlement.checkouts c JOIN public.orders o ON o.id=c.order_id
   WHERE NOT(o.id=ANY(ancestors)) AND o.event_id=original.event_id
    AND (o.status IS DISTINCT FROM 'paid' OR c.created_at>=parent_c.created_at)
    AND (CASE WHEN original.user_id IS NOT NULL THEN o.user_id=original.user_id ELSE o.user_id IS NULL AND lower(o.guest_email)=lower(original.guest_email) END)
    AND dvnt_settlement.checkout_selections_overlap(c.snapshot->'selection',parent_c.snapshot->'selection'))
   THEN RAISE EXCEPTION 'replacement conflicts with another purchase'; END IF;
  proof:=dvnt_settlement.replacement_proof(original.id,p_intent,p_session,p_platform_account,p_livemode,p_charges);
  fresh:=dvnt_settlement.replacement_snapshot(original.id);
  IF fresh IS DISTINCT FROM q.snapshot THEN RAISE EXCEPTION 'replacement quote changed; review fresh total'; END IF;
  -- Original reservation history is retained. Only active holds exactly bound
  -- to this canceled payment are expired; no deletion or identity reassignment.
  IF EXISTS(SELECT 1 FROM public.ticket_holds h WHERE h.status='active' AND h.payment_intent_id IN(original.stripe_payment_intent_id,original.stripe_checkout_session_id)
   AND (h.event_id IS DISTINCT FROM original.event_id OR h.user_id IS DISTINCT FROM original.user_id OR lower(h.guest_email) IS DISTINCT FROM lower(original.guest_email)
    OR h.ticket_type_id IS DISTINCT FROM (parent_c.snapshot->'selection'->>'ticket_type_id')::uuid OR h.quantity IS DISTINCT FROM original.quantity))
   THEN RAISE EXCEPTION 'replacement original inventory ownership mismatch'; END IF;
  INSERT INTO dvnt_settlement.replacement_inventory_releases(order_id,reason,proof) VALUES(original.id,'canceled',proof) ON CONFLICT(order_id,reason) DO NOTHING;
  UPDATE public.ticket_holds SET status='expired' WHERE status='active'
   AND payment_intent_id IN(original.stripe_payment_intent_id,original.stripe_checkout_session_id);
  IF original.cart_id IS NOT NULL THEN
   UPDATE public.cart_holds SET released=true,released_at=clock_timestamp() WHERE cart_id=original.cart_id AND NOT released;
   new_cart:=gen_random_uuid();
   INSERT INTO public.carts(id,user_id,event_id,status,currency,idempotency_key)
    VALUES(new_cart,original.user_id,original.event_id,'draft',original.currency,'replacement:'||new_order::text);
   FOR item IN SELECT value FROM jsonb_array_elements(fresh->'replacement_lines') LOOP
    new_line:=gen_random_uuid();line_map:=line_map||jsonb_build_object(item->>'id',new_line);
   END LOOP;
   FOR item IN SELECT value FROM jsonb_array_elements(fresh->'replacement_lines') LOOP
    INSERT INTO public.cart_line_items(id,cart_id,category,tier_id,addon_id,variant_id,bound_line_item_id,quantity,unit_price_cents,metadata)
     VALUES((line_map->>(item->>'id'))::uuid,new_cart,item->>'category',(item->>'tier_id')::uuid,(item->>'addon_id')::uuid,(item->>'variant_id')::uuid,
      (line_map->>(item->>'bound_line_item_id'))::uuid,(item->>'quantity')::int,(item->>'unit_price_cents')::int,coalesce(item->'metadata','{}'));
   END LOOP;
   hold:=public.cart_create_hold(new_cart,3600,'[]');
   IF hold->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'replacement inventory unavailable: %',hold->>'error'; END IF;
   fresh:=jsonb_set(fresh,'{order,cart_id}',to_jsonb(new_cart));
   SELECT jsonb_set(fresh,'{selection}',jsonb_build_object('lines',jsonb_agg(jsonb_build_object('id',id,'tier_id',tier_id,'addon_id',addon_id,'variant_id',variant_id,'quantity',quantity,'unit_price_cents',unit_price_cents) ORDER BY id::text)))
    INTO fresh FROM public.cart_line_items WHERE cart_id=new_cart;
  ELSE
   hold:=public.ticket_purchase_hold_atomic((fresh->'selection'->>'ticket_type_id')::uuid,(fresh->'order'->>'quantity')::int,
    'replacement:'||new_order::text,original.user_id,original.guest_email,3600,'checkout');
   IF hold->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'replacement inventory unavailable: %',hold->>'error'; END IF;
  END IF;
  v:=fresh->'order';
  INSERT INTO public.orders(id,user_id,guest_email,guest_phone,type,status,charge_model,event_id,quantity,currency,
   subtotal_cents,total_cents,platform_fee_cents,buyer_pct_fee_cents,buyer_per_ticket_fee_cents,buyer_fee_cents,
   org_pct_fee_cents,org_per_ticket_fee_cents,organizer_fee_cents,dvnt_total_fee_cents,fee_policy_version,
   cart_id,discount_cents,promoter_id,promoter_code,promoter_policy_version,promoter_original_amount_cents,
   promoter_customer_discount_bps,promoter_discount_amount_cents,promoter_discounted_amount_cents,promoter_commission_bps,promoter_commission_amount_cents)
  VALUES(new_order,original.user_id,original.guest_email,original.guest_phone,'event_ticket','payment_pending','separate_charges_and_transfers',
   original.event_id,(v->>'quantity')::int,original.currency,(v->>'subtotal_cents')::int,(v->>'total_cents')::int,
   (v->>'platform_fee_cents')::int,(v->>'buyer_pct_fee_cents')::int,(v->>'buyer_per_ticket_fee_cents')::int,(v->>'buyer_fee_cents')::int,
   (v->>'org_pct_fee_cents')::int,(v->>'org_per_ticket_fee_cents')::int,(v->>'organizer_fee_cents')::int,(v->>'dvnt_total_fee_cents')::int,v->>'fee_policy_version',
   new_cart,(v->>'discount_cents')::int,(v->>'promoter_id')::uuid,v->>'promoter_code',v->>'promoter_policy_version',(v->>'promoter_original_amount_cents')::int,
   (v->>'promoter_customer_discount_bps')::int,(v->>'promoter_discount_amount_cents')::int,(v->>'promoter_discounted_amount_cents')::int,
   (v->>'promoter_commission_bps')::int,(v->>'promoter_commission_amount_cents')::int) RETURNING * INTO successor;
  IF original.user_id IS NULL AND original.guest_email IS NOT NULL THEN
   -- Only the original order's bound contact can follow a verified replacement.
   -- The binder checks the new order's email and rejects conflicting contact.
   PERFORM public.set_web_ticket_order_contact(successor.id,c.guest_email,c.guest_username,c.guest_phone)
    FROM public.web_ticket_order_contacts c WHERE c.order_id=original.id;
  END IF;
  IF successor.promoter_id IS NOT NULL THEN
   INSERT INTO public.promoter_attributions(order_id,promoter_id,locked_rev_share_bps,locked_customer_discount_bps,
    locked_promoter_commission_bps,locked_promoter_discount_amount_cents,locked_promoter_commission_amount_cents)
   SELECT successor.id,id,coalesce(rev_share_bps,0),customer_discount_bps,promoter_commission_bps,
    successor.promoter_discount_amount_cents,successor.promoter_commission_amount_cents FROM public.event_promoters WHERE id=successor.promoter_id;
  END IF;
  INSERT INTO dvnt_settlement.checkouts(order_id,request_scope,snapshot,release_not_before,promoter_release_not_before,organizer_user_id,promoter_id,promoter_user_id)
   VALUES(successor.id,'replacement:'||original.id::text,fresh,
    greatest(parent_c.release_not_before,dvnt_settlement.event_release_at(original.event_id)),
    parent_c.promoter_release_not_before,parent_c.organizer_user_id,parent_c.promoter_id,parent_c.promoter_user_id) RETURNING * INTO checkout;
  INSERT INTO dvnt_settlement.checkout_replacements(original_order_id,successor_order_id,quote_id,proof,original_cart_id,successor_cart_id,line_map)
   VALUES(original.id,successor.id,q.id,proof,original.cart_id,new_cart,line_map);
  -- Outstanding/unknown provider outcomes retain inventory indefinitely.
  UPDATE public.ticket_holds SET expires_at='infinity' WHERE payment_intent_id='replacement:'||successor.id::text AND status='active';
  UPDATE public.cart_holds SET expires_at='infinity' WHERE cart_id=new_cart AND NOT released;
  UPDATE dvnt_settlement.replacement_quotes SET accepted_at=clock_timestamp(),successor_order_id=successor.id WHERE id=q.id;
  IF s IS NOT NULL THEN UPDATE dvnt_settlement.guest_recovery_sessions SET consumed_at=clock_timestamp() WHERE id=s; END IF;
 END IF;
 RETURN jsonb_build_object('ok',true,'order_id',successor.id,'original_order_id',q.original_order_id,'snapshot',checkout.snapshot,
  'created_at',checkout.created_at,'idempotency_key','dvnt:checkout:v1:'||successor.id::text,'charge_model',successor.charge_model,
  'new_cart_id',successor.cart_id,'stripe_payment_intent_id',successor.stripe_payment_intent_id,'stripe_checkout_session_id',successor.stripe_checkout_session_id);
END $$;
REVOKE ALL ON FUNCTION public.settlement_replacement_accept(uuid,text,text,bigint,text,jsonb,jsonb,text,boolean,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.settlement_replacement_accept(uuid,text,text,bigint,text,jsonb,jsonb,text,boolean,jsonb) TO service_role;

-- Catalog check, not a name list: every function in dvnt_settlement, every
-- public function whose body reaches dvnt_settlement and the payout readiness
-- functions must stay closed to client roles, as must every settlement table.
DO $acl$
DECLARE leaked text;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text) INTO leaked
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE (n.nspname = 'dvnt_settlement'
     OR (n.nspname = 'public' AND (p.prosrc LIKE '%dvnt_settlement%'
       OR p.proname LIKE '%settlement%' OR p.proname LIKE '%payout_readiness%')))
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  IF leaked IS NOT NULL THEN RAISE EXCEPTION 'settlement functions executable by client roles: %', leaked; END IF;
  SELECT string_agg(c.oid::regclass::text, ', ') INTO leaked
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE (n.nspname = 'dvnt_settlement' OR c.oid = 'public.payout_readiness_alert_state'::regclass)
    AND c.relkind IN ('r','v','m','p')
    AND (has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE'));
  IF leaked IS NOT NULL THEN RAISE EXCEPTION 'settlement relations readable by client roles: %', leaked; END IF;
END $acl$;

NOTIFY pgrst, 'reload schema';
COMMIT;
