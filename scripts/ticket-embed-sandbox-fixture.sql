-- Keeps the ticket embed sandbox event on sale. STAGING ONLY.
-- Apply to the dvnt-embed-staging Supabase branch (ref hsedurpcxcqsgoonatth)
-- with psql -v ON_ERROR_STOP=1. Never add this file to supabase/migrations.
--
-- The "Real sandbox purchase" CI job buys one ticket for this embed on every
-- commerce-sensitive PR. The embed only sells while the event's sales cutoff is
-- in the future, so a fixed event date eventually stops every purchase. The
-- function below moves the event 30 days ahead and keeps its tier on sale; the
-- pg_cron job runs it daily, so the fixture never ages out.
--
-- It refuses to touch anything but a published widget whose allowed origin is a
-- Vercel preview host. Everything runs in one transaction, so a mistaken run
-- against production (no sandbox widget) fails and leaves no schema behind.

BEGIN;

CREATE SCHEMA IF NOT EXISTS sandbox_fixture;
REVOKE ALL ON SCHEMA sandbox_fixture FROM PUBLIC;

CREATE OR REPLACE FUNCTION sandbox_fixture.roll_ticket_embed_event(p_embed_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  w public.event_ticket_widgets%ROWTYPE;
  v_start timestamptz := date_trunc('hour', now()) + interval '30 days';
  v_tiers integer;
BEGIN
  SELECT * INTO w FROM public.event_ticket_widgets WHERE id = p_embed_id FOR UPDATE;
  IF NOT FOUND OR w.published IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'sandbox_fixture_missing: widget % is not a published sandbox embed', p_embed_id;
  END IF;
  IF w.allowed_origin !~ '^https://[a-z0-9-]+\.vercel\.app$' THEN
    RAISE EXCEPTION 'sandbox_fixture_refused: widget % is not bound to a Vercel preview origin', p_embed_id;
  END IF;

  UPDATE public.events
     SET start_date = v_start,
         end_date = v_start + interval '4 hours',
         status = 'active',
         publish_at = NULL,
         cancelled_at = NULL,
         updated_at = now()
   WHERE id = w.event_id;

  -- Refunded sandbox purchases do not always release inventory, so keep at
  -- least 100 seats free instead of letting the tier drift into sold_out.
  UPDATE public.ticket_types
     SET status = 'on_sale',
         sale_start = NULL,
         sale_end = NULL,
         quantity_total = greatest(coalesce(quantity_total, 0), coalesce(quantity_sold, 0) + 100)
   WHERE event_id = w.event_id AND is_active IS NOT FALSE
     AND coalesce(tier_visibility, 'public') = 'public';
  GET DIAGNOSTICS v_tiers = ROW_COUNT;
  IF v_tiers = 0 THEN
    RAISE EXCEPTION 'sandbox_fixture_missing: event % has no public tier', w.event_id;
  END IF;

  RETURN jsonb_build_object('event_id', w.event_id, 'start_date', v_start, 'tiers', v_tiers);
END;
$$;
REVOKE ALL ON FUNCTION sandbox_fixture.roll_ticket_embed_event(uuid) FROM PUBLIC;

-- Fail the apply on a database without the sandbox embed (production).
SELECT sandbox_fixture.roll_ticket_embed_event('b6c1f0a4-5d2e-4c8b-9a3f-7e1d2c4b5a60');

-- cron.schedule upserts by job name, so re-applying this file is safe.
SELECT cron.schedule(
  'ticket-embed-sandbox-fixture',
  '17 4 * * *',
  $cron$SELECT sandbox_fixture.roll_ticket_embed_event('b6c1f0a4-5d2e-4c8b-9a3f-7e1d2c4b5a60')$cron$
);

COMMIT;
