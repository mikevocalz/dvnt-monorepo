-- One server-owned checkout slot per host, independent of browser attempt IDs.
-- An expired provider session must be verified before another slot is issued.
BEGIN;

CREATE TABLE public.sneaky_checkout_slots (
  host_id text PRIMARY KEY,
  slot_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  plan_id text NOT NULL CHECK (plan_id IN ('host_25', 'host_50')),
  attempt_id text NOT NULL CHECK (attempt_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  stripe_customer_id text NOT NULL,
  stripe_price_id text NOT NULL,
  stripe_session_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sneaky_checkout_slots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sneaky_checkout_slots FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sneaky_checkout_slots TO service_role;


-- The provider call is outside Postgres. Once its ID is known, serialize
-- recording against the exact slot so a duplicate retry cannot race its order.
CREATE FUNCTION public.record_sneaky_checkout_session(
  p_host text, p_slot uuid, p_session text, p_total integer
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  existing public.sneaky_checkout_slots%ROWTYPE;
BEGIN
  IF NULLIF(p_session, '') IS NULL OR p_total IS NULL OR p_total < 0 THEN RETURN false; END IF;
  SELECT * INTO existing FROM public.sneaky_checkout_slots
    WHERE host_id=p_host AND slot_id=p_slot FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF existing.stripe_session_id IS NOT NULL THEN RETURN existing.stripe_session_id=p_session; END IF;

  INSERT INTO public.orders(user_id,type,status,subtotal_cents,total_cents,fee_policy_version,stripe_checkout_session_id)
    VALUES(p_host,'sneaky_subscription','payment_pending',p_total,p_total,'none',p_session);
  UPDATE public.sneaky_checkout_slots SET stripe_session_id=p_session
    WHERE host_id=p_host AND slot_id=p_slot;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.record_sneaky_checkout_session(text,uuid,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_sneaky_checkout_session(text,uuid,text,integer) TO service_role;

COMMIT;
