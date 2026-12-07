-- The "host is live" notice for a Sneaky Lynk event was sent once, from the
-- edge function that started the room, with nothing recording whom it reached.
-- A failed write or push was therefore final: it could not be retried without
-- telling the guests it had reached a second time.
--
-- These two tables are that record. A notice row exists per event from the
-- first attempt until it is sent or given up; a delivery row per ticket holder
-- says whether their in-app notification is written and what became of their
-- push. Every transition is one statement under row locks, so the start's own
-- retries and the lifecycle sweep can both work a notice and a guest is still
-- told once:
--   * the in-app row is written by the same statement that marks it written;
--   * a push is claimed (queued -> sending) before it is handed to Expo, and
--     goes back to queued only when Expo is known to have refused it. A send
--     with an unknown outcome is 'unconfirmed' and is never sent again.
--
-- Same shape as event_reminder_deliveries (20261031000336): service-role
-- functions own every write; the tables are readable by service_role only.

BEGIN;

CREATE TABLE public.event_lynk_live_notices (
  event_id integer PRIMARY KEY REFERENCES public.events(id) ON DELETE CASCADE,
  actor text NOT NULL,
  state text NOT NULL DEFAULT 'sending' CHECK (state IN ('sending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX event_lynk_live_notices_unfinished
  ON public.event_lynk_live_notices(updated_at) WHERE state = 'sending';

CREATE TABLE public.event_lynk_live_notice_deliveries (
  event_id integer NOT NULL REFERENCES public.event_lynk_live_notices(event_id) ON DELETE CASCADE,
  recipient_id integer NOT NULL,
  in_app_sent_at timestamptz,
  push_state text NOT NULL DEFAULT 'queued'
    CHECK (push_state IN ('queued', 'sending', 'sent', 'no_device', 'unconfirmed')),
  push_attempts integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, recipient_id)
);

ALTER TABLE public.event_lynk_live_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_lynk_live_notice_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_lynk_live_notices FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.event_lynk_live_notice_deliveries FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.event_lynk_live_notices TO service_role;
GRANT SELECT ON public.event_lynk_live_notice_deliveries TO service_role;

-- Open an attempt. A null p_actor resumes a notice that already exists and
-- never creates one, so only the start that opened the room can begin a notice.
-- Answers 'not_applicable' (nothing to send, nothing recorded), 'sent' or
-- 'failed' (finished, do nothing), or 'sending' with the attempt number.
CREATE FUNCTION public.begin_event_lynk_live_notice(
  p_event_id integer, p_actor text, p_max_attempts integer, p_window_seconds integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_applicable boolean;
  v_notice public.event_lynk_live_notices%ROWTYPE;
  v_reason text;
BEGIN
  SELECT e.location_type = 'virtual' AND e.lynk_room_id IS NOT NULL
         AND COALESCE(e.status, '') NOT IN ('cancelled', 'deleted')
         AND EXISTS (SELECT 1 FROM public.event_lynk_lifecycle l
                      WHERE l.event_id = e.id AND l.state = 'live')
    INTO v_applicable
    FROM public.events e
   WHERE e.id = p_event_id;
  v_applicable := COALESCE(v_applicable, false);

  IF v_applicable AND NULLIF(p_actor, '') IS NOT NULL THEN
    INSERT INTO public.event_lynk_live_notices(event_id, actor)
    VALUES (p_event_id, p_actor)
    ON CONFLICT (event_id) DO NOTHING;
  END IF;

  SELECT * INTO v_notice FROM public.event_lynk_live_notices
   WHERE event_id = p_event_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_applicable');
  END IF;
  IF v_notice.state <> 'sending' THEN
    RETURN jsonb_build_object('state', v_notice.state, 'attempts', v_notice.attempts);
  END IF;

  v_reason := CASE
    WHEN NOT v_applicable THEN 'room_no_longer_live'
    WHEN v_notice.attempts >= p_max_attempts THEN 'attempts_exhausted'
    WHEN v_notice.created_at < clock_timestamp() - make_interval(secs => p_window_seconds) THEN 'window_expired'
  END;
  IF v_reason IS NOT NULL THEN
    UPDATE public.event_lynk_live_notices
       SET state = 'failed', finished_at = clock_timestamp(), updated_at = clock_timestamp(),
           last_error = concat_ws(': ', v_reason, last_error)
     WHERE event_id = p_event_id
     RETURNING * INTO v_notice;
    RETURN jsonb_build_object('state', 'failed', 'gave_up', true,
      'attempts', v_notice.attempts, 'last_error', v_notice.last_error);
  END IF;

  UPDATE public.event_lynk_live_notices
     SET attempts = attempts + 1, updated_at = clock_timestamp()
   WHERE event_id = p_event_id
   RETURNING * INTO v_notice;
  RETURN jsonb_build_object('state', 'sending', 'attempts', v_notice.attempts, 'actor', v_notice.actor);
END $$;

-- Write the in-app notification for every listed holder who does not have it
-- yet. The row and its mark commit together, so a second call writes nothing.
CREATE FUNCTION public.deliver_event_lynk_live_in_app(
  p_event_id integer, p_recipients integer[], p_actor_id integer, p_payload jsonb
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_written integer;
BEGIN
  PERFORM 1 FROM public.event_lynk_live_notices
   WHERE event_id = p_event_id AND state = 'sending' FOR SHARE;
  IF NOT FOUND THEN RETURN 0; END IF;

  INSERT INTO public.event_lynk_live_notice_deliveries(event_id, recipient_id)
  SELECT p_event_id, r FROM (SELECT DISTINCT unnest(p_recipients) AS r) listed WHERE r IS NOT NULL
  ON CONFLICT (event_id, recipient_id) DO NOTHING;

  WITH marked AS (
    UPDATE public.event_lynk_live_notice_deliveries d
       SET in_app_sent_at = clock_timestamp(), updated_at = clock_timestamp()
     WHERE d.event_id = p_event_id AND d.recipient_id = ANY(p_recipients) AND d.in_app_sent_at IS NULL
     RETURNING d.recipient_id
  ), written AS (
    INSERT INTO public.notifications(recipient_id, actor_id, type, entity_type, entity_id, entity_payload)
    SELECT m.recipient_id, p_actor_id, 'event_broadcast', 'event', p_event_id::text, p_payload FROM marked m
    RETURNING 1
  )
  SELECT count(*) INTO v_written FROM written;
  RETURN v_written;
END $$;

-- Take the listed holders whose push is still owed. Each is returned to
-- exactly one caller, which must report what happened to it.
CREATE FUNCTION public.claim_event_lynk_live_pushes(p_event_id integer, p_recipients integer[])
RETURNS SETOF integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.event_lynk_live_notices
   WHERE event_id = p_event_id AND state = 'sending' FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO public.event_lynk_live_notice_deliveries(event_id, recipient_id)
  SELECT p_event_id, r FROM (SELECT DISTINCT unnest(p_recipients) AS r) listed WHERE r IS NOT NULL
  ON CONFLICT (event_id, recipient_id) DO NOTHING;

  RETURN QUERY
  UPDATE public.event_lynk_live_notice_deliveries d
     SET push_state = 'sending', push_attempts = d.push_attempts + 1, updated_at = clock_timestamp()
   WHERE d.event_id = p_event_id AND d.recipient_id = ANY(p_recipients) AND d.push_state = 'queued'
   RETURNING d.recipient_id;
END $$;

-- Report claimed pushes. 'retry' is only for a send Expo is known to have
-- refused; anything uncertain is 'unconfirmed' and stays that way.
CREATE FUNCTION public.complete_event_lynk_live_pushes(
  p_event_id integer, p_recipients integer[], p_outcome text
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_changed integer;
BEGIN
  IF p_outcome NOT IN ('sent', 'no_device', 'unconfirmed', 'retry') THEN
    RAISE EXCEPTION 'Unknown push outcome %', p_outcome USING ERRCODE = '22023';
  END IF;
  UPDATE public.event_lynk_live_notice_deliveries d
     SET push_state = CASE p_outcome WHEN 'retry' THEN 'queued' ELSE p_outcome END,
         updated_at = clock_timestamp()
   WHERE d.event_id = p_event_id AND d.recipient_id = ANY(p_recipients) AND d.push_state = 'sending';
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  RETURN v_changed;
END $$;

-- Close an attempt. With the holders it resolved, the notice is 'sent' once
-- each has the in-app row and no push is still owed. A null list means the
-- attempt never learned who the holders are: only the error is recorded.
CREATE FUNCTION public.settle_event_lynk_live_notice(
  p_event_id integer, p_recipients integer[], p_error text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_notice public.event_lynk_live_notices%ROWTYPE;
  v_in_app_owed integer := 0;
  v_push_owed integer := 0;
  v_push_unconfirmed integer := 0;
BEGIN
  SELECT * INTO v_notice FROM public.event_lynk_live_notices
   WHERE event_id = p_event_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_applicable');
  END IF;

  IF p_recipients IS NOT NULL THEN
    SELECT count(*) FILTER (WHERE d.in_app_sent_at IS NULL),
           count(*) FILTER (WHERE d.recipient_id IS NULL OR d.push_state = 'queued'),
           count(*) FILTER (WHERE d.push_state IN ('sending', 'unconfirmed'))
      INTO v_in_app_owed, v_push_owed, v_push_unconfirmed
      FROM (SELECT DISTINCT unnest(p_recipients) AS r) listed
      LEFT JOIN public.event_lynk_live_notice_deliveries d
        ON d.event_id = p_event_id AND d.recipient_id = listed.r
     WHERE listed.r IS NOT NULL;
  END IF;

  IF v_notice.state = 'sending' THEN
    IF p_recipients IS NOT NULL AND v_in_app_owed = 0 AND v_push_owed = 0 THEN
      UPDATE public.event_lynk_live_notices
         SET state = 'sent', finished_at = clock_timestamp(), updated_at = clock_timestamp(),
             last_error = NULLIF(p_error, '')
       WHERE event_id = p_event_id
       RETURNING * INTO v_notice;
    ELSE
      UPDATE public.event_lynk_live_notices
         SET updated_at = clock_timestamp(), last_error = COALESCE(NULLIF(p_error, ''), last_error)
       WHERE event_id = p_event_id
       RETURNING * INTO v_notice;
    END IF;
  END IF;

  RETURN jsonb_build_object('state', v_notice.state, 'attempts', v_notice.attempts,
    'in_app_owed', v_in_app_owed, 'push_owed', v_push_owed, 'push_unconfirmed', v_push_unconfirmed);
END $$;

REVOKE ALL ON FUNCTION public.begin_event_lynk_live_notice(integer, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.deliver_event_lynk_live_in_app(integer, integer[], integer, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_event_lynk_live_pushes(integer, integer[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_event_lynk_live_pushes(integer, integer[], text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_event_lynk_live_notice(integer, integer[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_event_lynk_live_notice(integer, text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.deliver_event_lynk_live_in_app(integer, integer[], integer, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_event_lynk_live_pushes(integer, integer[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_event_lynk_live_pushes(integer, integer[], text) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_event_lynk_live_notice(integer, integer[], text) TO service_role;

COMMIT;
