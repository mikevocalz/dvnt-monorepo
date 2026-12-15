-- Disposable PostgreSQL test for scripts/ticket-embed-sandbox-fixture.sql.
-- Run in a throwaway database with psql -v ON_ERROR_STOP=1. Never in a live DB.
CREATE TABLE public.event_ticket_widgets(
  id uuid PRIMARY KEY, event_id integer NOT NULL, published boolean, allowed_origin text NOT NULL);
CREATE TABLE public.events(
  id integer PRIMARY KEY, status text, start_date timestamptz, end_date timestamptz,
  publish_at timestamptz, cancelled_at timestamptz, updated_at timestamptz);
CREATE TABLE public.ticket_types(
  id uuid PRIMARY KEY, event_id integer NOT NULL, status text, sale_start timestamptz,
  sale_end timestamptz, quantity_total integer, quantity_sold integer,
  is_active boolean, tier_visibility text);
-- Stand-in for pg_cron, which the runner's PostgreSQL does not ship.
CREATE SCHEMA cron;
CREATE TABLE cron.job(jobname text PRIMARY KEY, schedule text, command text);
CREATE FUNCTION cron.schedule(p_name text, p_schedule text, p_command text) RETURNS bigint
LANGUAGE sql AS $$
  INSERT INTO cron.job VALUES (p_name, p_schedule, p_command)
  ON CONFLICT (jobname) DO UPDATE SET schedule = excluded.schedule, command = excluded.command
  RETURNING 1::bigint
$$;

-- A database without the sandbox embed (production) must reject the file and
-- keep nothing from it: no schema, no function, no cron job. Errors are
-- expected here, so stop-on-error is off until the check.
\set ON_ERROR_STOP 0
\ir ticket-embed-sandbox-fixture.sql
-- The same embed id bound to a production origin is refused the same way.
INSERT INTO public.events VALUES (2, 'active', now() - interval '3 days', now() - interval '3 days', NULL, NULL, now());
INSERT INTO public.event_ticket_widgets VALUES
  ('b6c1f0a4-5d2e-4c8b-9a3f-7e1d2c4b5a60', 2, true, 'https://dvntapp.live');
\ir ticket-embed-sandbox-fixture.sql
\set ON_ERROR_STOP 1
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'sandbox_fixture') THEN
    RAISE EXCEPTION 'a refused apply left the sandbox_fixture schema behind';
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job) THEN
    RAISE EXCEPTION 'a refused apply scheduled a cron job';
  END IF;
  IF (SELECT end_date FROM public.events WHERE id = 2) > now() THEN
    RAISE EXCEPTION 'a refused apply changed the production-bound event';
  END IF;
END;
$$;
DELETE FROM public.event_ticket_widgets;
DELETE FROM public.events;

-- The state the fixture was in when the purchase job broke: the event ended
-- and the only tier was closed and nearly sold out.
INSERT INTO public.events VALUES
  (2, 'active', now() - interval '3 days', now() - interval '3 days' + interval '4 hours', NULL, NULL, now()),
  (3, 'active', now() - interval '3 days', now() - interval '2 days', NULL, NULL, now());
INSERT INTO public.event_ticket_widgets VALUES
  ('b6c1f0a4-5d2e-4c8b-9a3f-7e1d2c4b5a60', 2, true, 'https://dvnt-blog-git-sandbox-embed-staging-mikefacesnys-projects.vercel.app'),
  ('99999999-9999-4999-8999-999999999999', 3, true, 'https://dvntapp.live');
INSERT INTO public.ticket_types VALUES
  ('2b794b28-05a5-4b66-9a7c-8a723562919c', 2, 'ended', NULL, now() - interval '1 day', 500, 470, true, 'public'),
  ('3b794b28-05a5-4b66-9a7c-8a723562919c', 2, 'paused', NULL, NULL, 50, 0, true, 'private');

\ir ticket-embed-sandbox-fixture.sql
-- Re-applying must not fail or duplicate the job.
\ir ticket-embed-sandbox-fixture.sql

DO $$
DECLARE e public.events%ROWTYPE; t public.ticket_types%ROWTYPE; p public.ticket_types%ROWTYPE;
BEGIN
  SELECT * INTO e FROM public.events WHERE id = 2;
  IF e.start_date < now() + interval '29 days' OR e.end_date <> e.start_date + interval '4 hours' THEN
    RAISE EXCEPTION 'fixture event was not moved 30 days ahead: %', e.start_date;
  END IF;
  SELECT * INTO t FROM public.ticket_types WHERE id = '2b794b28-05a5-4b66-9a7c-8a723562919c';
  IF t.status <> 'on_sale' OR t.sale_end IS NOT NULL OR t.quantity_total - t.quantity_sold < 100 THEN
    RAISE EXCEPTION 'public tier is not on sale with free seats: % % %', t.status, t.sale_end, t.quantity_total;
  END IF;
  SELECT * INTO p FROM public.ticket_types WHERE id = '3b794b28-05a5-4b66-9a7c-8a723562919c';
  IF p.status <> 'paused' THEN RAISE EXCEPTION 'a non-public tier was opened for sale'; END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'ticket-embed-sandbox-fixture'
        AND command LIKE '%b6c1f0a4-5d2e-4c8b-9a3f-7e1d2c4b5a60%') <> 1 THEN
    RAISE EXCEPTION 'daily cron job is missing or duplicated';
  END IF;
  IF has_function_privilege('public', 'sandbox_fixture.roll_ticket_embed_event(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'fixture function must not be callable by API roles';
  END IF;
  -- A widget bound to a production origin is refused and left untouched.
  BEGIN
    PERFORM sandbox_fixture.roll_ticket_embed_event('99999999-9999-4999-8999-999999999999');
    RAISE EXCEPTION 'production-bound widget was rolled';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'sandbox_fixture_refused:%' THEN RAISE; END IF;
  END;
  IF (SELECT end_date FROM public.events WHERE id = 3) > now() THEN
    RAISE EXCEPTION 'production-bound event was changed';
  END IF;
  BEGIN
    PERFORM sandbox_fixture.roll_ticket_embed_event('00000000-0000-4000-8000-000000000000');
    RAISE EXCEPTION 'missing widget did not fail';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'sandbox_fixture_missing:%' THEN RAISE; END IF;
  END;
END;
$$;
SELECT 'PASS: sandbox fixture rolls forward, stays scoped to the preview embed, and is scheduled daily' AS result;
