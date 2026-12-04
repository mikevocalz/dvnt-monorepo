BEGIN;

-- A separate channel: private feedback never enters public reviews or aggregates.
CREATE TABLE public.event_private_feedback_settings (
  event_id integer PRIMARY KEY REFERENCES public.events(id) ON DELETE CASCADE,
  enabled boolean NOT NULL
);
CREATE TABLE public.event_private_feedback (
  event_id integer NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text CHECK (char_length(comment) <= 2000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, user_id)
);
ALTER TABLE public.event_private_feedback_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_private_feedback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_private_feedback_settings, public.event_private_feedback FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.can_manage_event_feedback(p_event_id integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.events e WHERE e.id = p_event_id AND (
      e.host_id = auth.jwt()->>'sub' OR EXISTS (
        SELECT 1 FROM public.event_co_organizers c WHERE c.event_id = e.id
          AND c.user_id = auth.jwt()->>'sub' AND c.accepted IS TRUE AND c.role = 'admin'
      )
    )
  );
$$;
REVOKE ALL ON FUNCTION public.can_manage_event_feedback(integer) FROM PUBLIC;

CREATE FUNCTION public.get_event_feedback_mode(p_event_id integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN public.can_view_event(p_event_id) OR public.can_manage_event_feedback(p_event_id)
    THEN COALESCE((SELECT enabled FROM public.event_private_feedback_settings WHERE event_id = p_event_id), false)
    ELSE NULL END;
$$;
REVOKE ALL ON FUNCTION public.get_event_feedback_mode(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_event_feedback_mode(integer) TO anon, authenticated;

CREATE FUNCTION public.set_event_feedback_mode(p_event_id integer, p_enabled boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(749101, p_event_id);
  IF NOT public.can_manage_event_feedback(p_event_id) THEN
    RAISE EXCEPTION 'Not authorized to manage event feedback' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.event_private_feedback_settings(event_id, enabled)
    VALUES (p_event_id, p_enabled)
    ON CONFLICT (event_id) DO UPDATE SET enabled = excluded.enabled;
  RETURN p_enabled;
END;
$$;
REVOKE ALL ON FUNCTION public.set_event_feedback_mode(integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_event_feedback_mode(integer, boolean) TO authenticated;

CREATE FUNCTION public.guard_public_review_feedback_mode()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(749101, NEW.event_id);
  IF EXISTS (SELECT 1 FROM public.event_private_feedback_settings WHERE event_id = NEW.event_id AND enabled) THEN
    RAISE EXCEPTION 'This event now collects feedback privately. Refresh before submitting.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_public_review_feedback_mode() FROM PUBLIC;
CREATE TRIGGER event_reviews_feedback_mode BEFORE INSERT OR UPDATE ON public.event_reviews
FOR EACH ROW EXECUTE FUNCTION public.guard_public_review_feedback_mode();

CREATE FUNCTION public.submit_event_private_feedback(p_event_id integer, p_rating integer, p_comment text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_sub text := auth.jwt()->>'sub';
  v_user_id integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(749101, p_event_id);
  SELECT id INTO v_user_id FROM public.users WHERE auth_id = v_sub;
  IF v_user_id IS NULL OR public.can_view_event(p_event_id) IS NOT TRUE OR NOT EXISTS (
    SELECT 1 FROM public.events e WHERE e.id = p_event_id AND e.host_id <> v_sub
      AND COALESCE(e.end_date, e.start_date) < now()
      AND (EXISTS (SELECT 1 FROM public.tickets t WHERE t.event_id = e.id AND t.user_id = v_sub AND t.category = 'admission' AND t.status IN ('active', 'scanned'))
        OR EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = e.id AND r.user_id = v_sub AND r.status = 'going'))
  ) THEN
    RAISE EXCEPTION 'Only signed-in attendees can send feedback after the event' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.event_private_feedback_settings WHERE event_id = p_event_id AND enabled) THEN
    RAISE EXCEPTION 'This event no longer collects private feedback. Nothing was published.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.event_private_feedback(event_id, user_id, rating, comment)
    VALUES (p_event_id, v_user_id, p_rating, NULLIF(btrim(p_comment), ''))
    ON CONFLICT (event_id, user_id) DO UPDATE
      SET rating = excluded.rating, comment = excluded.comment, updated_at = now();
END;
$$;
REVOKE ALL ON FUNCTION public.submit_event_private_feedback(integer, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_event_private_feedback(integer, integer, text) TO authenticated;

CREATE FUNCTION public.get_event_private_feedback(p_event_id integer, p_offset integer DEFAULT 0)
RETURNS TABLE(rating integer, comment text, updated_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.can_manage_event_feedback(p_event_id) THEN
    RAISE EXCEPTION 'Not authorized to read private feedback' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT f.rating, f.comment, f.updated_at FROM public.event_private_feedback f
    WHERE f.event_id = p_event_id ORDER BY f.updated_at DESC, f.user_id
    LIMIT 25 OFFSET GREATEST(p_offset, 0);
END;
$$;
REVOKE ALL ON FUNCTION public.get_event_private_feedback(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_event_private_feedback(integer, integer) TO authenticated;
COMMIT;
