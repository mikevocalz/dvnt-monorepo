-- Durable reservations for the destination-charge (legacy) Stripe writes.
--
-- legacy_checkout_attempts: one row per derived Stripe Idempotency-Key. The
-- first request claims a short lease before calling Stripe; a concurrent
-- replay of the same attempt is refused while the lease is held, so it can
-- never take a second hold or save a second order. created_at fixes every
-- time-derived Stripe parameter (hosted session expiry) for the whole attempt.
--
-- legacy_ticket_refunds: one row per refunded ticket, written before the
-- Stripe refund and updated with the refund id right after it. A retry after
-- the Stripe idempotency window reconciles against the saved refund instead
-- of creating another one.
--
-- RPC only: the tables are closed to every role, service_role included, and
-- the service role reaches them through the four functions below.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE public.legacy_checkout_attempts (
  stripe_key text PRIMARY KEY CHECK (stripe_key ~ '^dvnt:legacy-checkout:v1:[a-z-]+:[0-9a-f]{64}$'),
  rail text NOT NULL CHECK (rail IN ('ticket-checkout','guest-checkout','create-payment-intent')),
  created_at timestamptz NOT NULL DEFAULT now(),
  leased_until timestamptz NOT NULL,
  provider_id text,
  completed_at timestamptz
);
ALTER TABLE public.legacy_checkout_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.legacy_checkout_attempts FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.claim_legacy_checkout_attempt(p_stripe_key text, p_rail text, p_lease_seconds integer DEFAULT 90)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.legacy_checkout_attempts%ROWTYPE; inserted boolean;
BEGIN
  IF p_lease_seconds IS NULL OR p_lease_seconds < 10 OR p_lease_seconds > 600 THEN
    RAISE EXCEPTION 'invalid lease';
  END IF;
  INSERT INTO public.legacy_checkout_attempts(stripe_key, rail, leased_until)
  VALUES (p_stripe_key, p_rail, clock_timestamp() + make_interval(secs => p_lease_seconds))
  ON CONFLICT (stripe_key) DO NOTHING;
  inserted := FOUND;
  SELECT * INTO STRICT a FROM public.legacy_checkout_attempts WHERE stripe_key = p_stripe_key FOR UPDATE;
  IF a.rail IS DISTINCT FROM p_rail THEN RAISE EXCEPTION 'attempt rail mismatch'; END IF;
  IF NOT inserted AND a.completed_at IS NULL AND a.leased_until > clock_timestamp() THEN
    RETURN jsonb_build_object('ok', false, 'state', 'in_progress', 'created_at', a.created_at);
  END IF;
  IF NOT inserted AND a.completed_at IS NULL THEN
    UPDATE public.legacy_checkout_attempts
       SET leased_until = clock_timestamp() + make_interval(secs => p_lease_seconds)
     WHERE stripe_key = p_stripe_key;
  END IF;
  RETURN jsonb_build_object('ok', true,
    'state', CASE WHEN inserted THEN 'claimed' WHEN a.completed_at IS NULL THEN 'reclaimed' ELSE 'completed' END,
    'created_at', a.created_at, 'provider_id', a.provider_id);
END $$;

CREATE FUNCTION public.complete_legacy_checkout_attempt(p_stripe_key text, p_provider_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_provider_id IS NULL OR p_provider_id !~ '^(cs|pi)_[A-Za-z0-9_]+$' THEN RAISE EXCEPTION 'invalid provider id'; END IF;
  UPDATE public.legacy_checkout_attempts
     SET provider_id = coalesce(provider_id, p_provider_id), completed_at = coalesce(completed_at, clock_timestamp())
   WHERE stripe_key = p_stripe_key AND (provider_id IS NULL OR provider_id = p_provider_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'attempt provider mismatch'; END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE TABLE public.legacy_ticket_refunds (
  ticket_id text PRIMARY KEY,
  payment_intent_id text NOT NULL CHECK (payment_intent_id ~ '^pi_[A-Za-z0-9_]+$'),
  amount_cents integer CHECK (amount_cents IS NULL OR amount_cents > 0),
  initiator text NOT NULL CHECK (initiator IN ('buyer','organizer')),
  request_key text NOT NULL,
  refund_id text CHECK (refund_id IS NULL OR refund_id ~ '^re_[A-Za-z0-9_]+$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  recorded_at timestamptz
);
ALTER TABLE public.legacy_ticket_refunds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.legacy_ticket_refunds FROM PUBLIC, anon, authenticated, service_role;

-- Returns the reservation that owns this ticket's refund. The caller sends
-- the saved request_key, never its own, so every retry reuses the first key.
CREATE FUNCTION public.begin_legacy_ticket_refund(p_ticket_id text, p_payment_intent_id text,
  p_amount_cents integer, p_initiator text, p_request_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.legacy_ticket_refunds%ROWTYPE; inserted boolean;
BEGIN
  INSERT INTO public.legacy_ticket_refunds(ticket_id, payment_intent_id, amount_cents, initiator, request_key)
  VALUES (p_ticket_id, p_payment_intent_id, p_amount_cents, p_initiator, p_request_key)
  ON CONFLICT (ticket_id) DO NOTHING;
  inserted := FOUND;
  SELECT * INTO STRICT r FROM public.legacy_ticket_refunds WHERE ticket_id = p_ticket_id FOR UPDATE;
  IF r.payment_intent_id IS DISTINCT FROM p_payment_intent_id THEN RAISE EXCEPTION 'refund reservation mismatch'; END IF;
  RETURN jsonb_build_object('ok', true, 'claimed', inserted, 'request_key', r.request_key,
    'amount_cents', r.amount_cents, 'refund_id', r.refund_id, 'created_at', r.created_at);
END $$;

CREATE FUNCTION public.record_legacy_ticket_refund(p_ticket_id text, p_refund_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.legacy_ticket_refunds
     SET refund_id = coalesce(refund_id, p_refund_id), recorded_at = coalesce(recorded_at, clock_timestamp())
   WHERE ticket_id = p_ticket_id AND (refund_id IS NULL OR refund_id = p_refund_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'refund reservation mismatch'; END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE ALL ON FUNCTION public.claim_legacy_checkout_attempt(text,text,integer),
  public.complete_legacy_checkout_attempt(text,text),
  public.begin_legacy_ticket_refund(text,text,integer,text,text),
  public.record_legacy_ticket_refund(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_legacy_checkout_attempt(text,text,integer),
  public.complete_legacy_checkout_attempt(text,text),
  public.begin_legacy_ticket_refund(text,text,integer,text,text),
  public.record_legacy_ticket_refund(text,text) TO service_role;

-- Catalog check, not a name list: every function in dvnt_settlement, every
-- public function whose body reaches dvnt_settlement, the payout readiness
-- functions and the reservations above must be closed to client roles.
DO $acl$
DECLARE leaked text;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text) INTO leaked
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE (n.nspname = 'dvnt_settlement'
     OR (n.nspname = 'public' AND (p.prosrc LIKE '%dvnt_settlement%'
       OR p.proname LIKE '%settlement%' OR p.proname LIKE '%payout_readiness%'
       OR p.proname IN ('claim_legacy_checkout_attempt','complete_legacy_checkout_attempt',
                        'begin_legacy_ticket_refund','record_legacy_ticket_refund'))))
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  IF leaked IS NOT NULL THEN RAISE EXCEPTION 'settlement functions executable by client roles: %', leaked; END IF;
  SELECT string_agg(c.oid::regclass::text, ', ') INTO leaked
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE (n.nspname = 'dvnt_settlement' OR c.oid IN ('public.legacy_checkout_attempts'::regclass,
           'public.legacy_ticket_refunds'::regclass, 'public.payout_readiness_alert_state'::regclass))
    AND c.relkind IN ('r','v','m','p')
    AND (has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE'));
  IF leaked IS NOT NULL THEN RAISE EXCEPTION 'settlement relations readable by client roles: %', leaked; END IF;
END $acl$;

NOTIFY pgrst, 'reload schema';
COMMIT;
