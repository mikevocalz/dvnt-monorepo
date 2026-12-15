-- Deploy this read-only route before the checkout handlers. The reviewed
-- runtime replaces it atomically during any later adoption.
BEGIN;
DO $install$
BEGIN
 IF to_regprocedure('public.settlement_checkout_route(integer)') IS NOT NULL THEN RETURN; END IF;
 EXECUTE $ddl$
 CREATE FUNCTION public.settlement_checkout_route(p_event_id integer) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $body$
 BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.events WHERE id=p_event_id)
   OR to_regclass('dvnt_settlement.checkouts') IS NOT NULL
   OR to_regclass('dvnt_settlement.checkout_cutovers') IS NOT NULL
   OR to_regclass('dvnt_settlement.release_policies') IS NOT NULL
  THEN RAISE EXCEPTION 'checkout routing requires review'; END IF;
  IF EXISTS(SELECT 1 FROM public.orders WHERE event_id=p_event_id AND charge_model='separate_charges_and_transfers')
  THEN RETURN jsonb_build_object('ok',true,'charge_model','separate_charges_and_transfers'); END IF;
  RETURN jsonb_build_object('ok',true,'charge_model','destination_charge');
 END $body$;
 $ddl$;
 REVOKE ALL ON FUNCTION public.settlement_checkout_route(integer) FROM PUBLIC,anon,authenticated;
 GRANT EXECUTE ON FUNCTION public.settlement_checkout_route(integer) TO service_role;
END $install$;
COMMIT;
