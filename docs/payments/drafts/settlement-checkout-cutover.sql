-- Permanent per-event routing fence. Installation does NOT cut over events
-- without an approved release/cohort policy or an existing separate charge.
BEGIN;
CREATE TABLE dvnt_settlement.checkout_cutovers (
 event_id int PRIMARY KEY REFERENCES public.events(id),
 review_reference text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE dvnt_settlement.checkout_cutovers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dvnt_settlement.checkout_cutovers FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION dvnt_settlement.freeze_checkout_cutover() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$ BEGIN RAISE EXCEPTION 'checkout cutover is permanent'; END $$;
CREATE TRIGGER immutable_checkout_cutover BEFORE UPDATE OR DELETE ON dvnt_settlement.checkout_cutovers
 FOR EACH ROW EXECUTE FUNCTION dvnt_settlement.freeze_checkout_cutover();
CREATE TRIGGER no_truncate_checkout_cutover BEFORE TRUNCATE ON dvnt_settlement.checkout_cutovers
 FOR EACH STATEMENT EXECUTE FUNCTION dvnt_settlement.freeze_checkout_cutover();
CREATE FUNCTION dvnt_settlement.record_checkout_cutover() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 INSERT INTO dvnt_settlement.checkout_cutovers(event_id,review_reference) VALUES(NEW.event_id,NEW.review_reference)
  ON CONFLICT(event_id) DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER mark_checkout_cohort_cutover AFTER INSERT OR UPDATE ON dvnt_settlement.release_policies
 FOR EACH ROW EXECUTE FUNCTION dvnt_settlement.record_checkout_cutover();
INSERT INTO dvnt_settlement.checkout_cutovers(event_id,review_reference)
 SELECT event_id,review_reference FROM dvnt_settlement.release_policies ON CONFLICT DO NOTHING;
INSERT INTO dvnt_settlement.checkout_cutovers(event_id,review_reference)
 SELECT DISTINCT event_id,'pre-existing separate-charge history' FROM public.orders
 WHERE charge_model='separate_charges_and_transfers' AND event_id IS NOT NULL ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.settlement_checkout_route(p_event_id int) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_event_id IS NULL OR p_event_id<=0 OR NOT EXISTS(SELECT 1 FROM public.events WHERE id=p_event_id)
 THEN RAISE EXCEPTION 'checkout route unavailable'; END IF;
 -- A read cannot fence an already-running legacy provider request. Operators
 -- must quiesce and drain this event BEFORE changing its reviewed cohort.
 -- Once cut over, removing a policy or turning flags off never restores legacy.
 RETURN jsonb_build_object('ok',true,'charge_model',CASE WHEN
  EXISTS(SELECT 1 FROM dvnt_settlement.checkout_cutovers WHERE event_id=p_event_id)
  OR EXISTS(SELECT 1 FROM dvnt_settlement.release_policies WHERE event_id=p_event_id)
  OR EXISTS(SELECT 1 FROM public.orders WHERE event_id=p_event_id AND charge_model='separate_charges_and_transfers')
  THEN 'separate_charges_and_transfers' ELSE 'destination_charge' END);
END $$;
REVOKE ALL ON FUNCTION dvnt_settlement.freeze_checkout_cutover(),dvnt_settlement.record_checkout_cutover() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.settlement_checkout_route(int) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.settlement_checkout_route(int) TO service_role;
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

COMMIT;
